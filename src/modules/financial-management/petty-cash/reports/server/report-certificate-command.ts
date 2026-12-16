import "server-only";

import { z } from "zod";
import type { Certificate } from "../report-types";
import { directusId, readAllPettyCashRows, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { onboardingLookup } from "./onboarding-lookups";
import { OnboardingCompany } from "./onboarding-companies";
import { pettyCashCanonicalJson, replenishmentPreviewToken } from "./replenishment-preview";
import { reportNow, reportScope, reportVoucherFilters } from "./report-filters";
import { CertificateSnapshot, pettyCashCompanySignatory } from "./report-reference-reads";
import { formatWithholdingRows, withholdingLineTotals, withholdingQuarterRange, WithholdingLine } from "./voucher-report";

const Input = z.object({ requestId: fundRequestKey, quarter: z.string().trim().min(1), fundId: directusId.nullish(),
  companyId: directusId.nullish(), payeeId: directusId.nullish() });
const Receipt = z.object({ actor_user_id: directusId, payload_hash: z.string(), state: z.string(), result_json: z.unknown() });
const Outcome = z.object({ record: z.object({ id: directusId, quarter: z.string(), createdAt: z.string(),
  preparedBy: z.string(), snapshot: CertificateSnapshot }) });
const Text = z.union([z.string(), z.number()]).nullish().transform(value => value == null ? "" : String(value));
const PayeeSnapshot = z.object({ payee: z.object({ name: Text, details: z.object({ tin: Text, address: Text, postalCode: Text }).nullish() }).nullish() });
const Voucher = z.object({ id: directusId, doc_no: z.string(), version: z.coerce.number().int().nonnegative().safe(),
  company_snapshot: z.object({ tin: Text }).nullable(),
  current_revision_id: z.object({ id: directusId, payee_profile_id: directusId.nullable(), voucher_date: z.string(), source_snapshot: PayeeSnapshot }),
});
const tin = (value: string) => value.replace(/[\s-]/g, "");
const validTin = (value: string) => /^\d{9,12}$/.test(tin(value));
const invalid = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);

export class CertificateValidation extends FundCommandError {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(400, "VALIDATION_FAILED", "Check the highlighted fields.");
  }
}

export async function generatePettyCashCertificate(body: unknown, actor: { actorId: number; actorName: string }, signal: AbortSignal) {
  const parsed = Input.safeParse(body);
  if (!parsed.success) throw invalid("Select the certificate quarter and provide a valid request UUID and scope.");
  const { requestId, quarter, fundId = null, companyId = null, payeeId = null } = parsed.data;
  const range = withholdingQuarterRange(quarter), operation = "CERTIFICATES_GENERATED", workspace = "reports";
  const payload = { requestId: (body as { requestId: string }).requestId, quarter, fundId, companyId, payeeId };
  const hash = replenishmentPreviewToken({ actor: actor.actorId, operation, workspace, payload });
  async function replay() {
    const [receipt] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), filter: JSON.stringify({ request_key: { _eq: requestId } }), limit: "1",
    }, signal);
    if (!receipt) return null;
    if (receipt.actor_user_id !== actor.actorId || receipt.payload_hash !== hash)
      throw conflict("This request key was already used for different content or another actor.");
    if (receipt.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Outcome.parse(receipt.result_json).record;
  }
  const prior = await replay();
  if (prior) return prior;
  const params = new URLSearchParams({ ...(fundId ? { fundId: String(fundId) } : {}), ...(companyId ? { companyId: String(companyId) } : {}),
    ...(payeeId ? { payeeId: String(payeeId) } : {}) });
  const scope = await reportScope(params, true, signal);
  await reportVoucherFilters(params, signal);
  if (scope.companyId === null) throw invalid("Choose a company or a fund with a verified company assignment.");

  const [vouchers, [directory], signatory] = await Promise.all([
    readAllPettyCashRows("petty_cash_vouchers", Voucher, {
      fields: "id,doc_no,version,company_snapshot,current_revision_id.id,current_revision_id.payee_profile_id,current_revision_id.voucher_date,current_revision_id.source_snapshot",
      sort: "current_revision_id.payee_profile_id,id",
      filter: JSON.stringify({
        state: { _in: ["UNREPLENISHED", "SUBMITTED", "REPLENISHED"] },
        fund_id: fundId ? { _eq: fundId } : { company_id: { _eq: scope.companyId } },
        current_revision_id: { voucher_date: { _gte: range.start, _lt: range.end }, ewt: { _gt: 0 },
          ...(payeeId ? { payee_profile_id: { _eq: payeeId } } : {}) },
      }),
    }, signal),
    readPettyCashRows("company_list", OnboardingCompany, {
      fields: Object.keys(OnboardingCompany.shape).join(","), limit: "1", filter: JSON.stringify({
        company_id: { _eq: scope.companyId }, status: { _eq: "ACTIVE" }, is_deleted: { _eq: 0 },
      }),
    }, signal),
    pettyCashCompanySignatory(String(scope.companyId), signal),
  ]);
  if (!vouchers.length) throw invalid("No paid withholding vouchers match this quarter and fund/payee scope.");
  const signer = signatory.userId ? await onboardingLookup("personnel", new URLSearchParams({ id: String(signatory.userId) }), signal) : null;
  const company = {
    registeredName: directory?.company_name ?? "", tin: String(directory?.company_tin ?? ""),
    address: [directory?.company_address, directory?.company_brgy, directory?.company_city, directory?.company_province]
      .filter(value => value != null && value !== "").join(", "),
    postalCode: String(directory?.company_zipCode ?? ""),
    signatory: signatory.name ?? "", signatoryTitle: signatory.title ?? "", signatoryTin: signatory.tin ?? "",
    signatoryActive: Boolean(signer?.items[0]?.eligible),
  };
  const errors: Record<string, string> = {};
  for (const key of ["registeredName", "address", "postalCode"] as const)
    if (!company[key].trim()) errors["company." + key] = "Complete the selected company record in shared Company management.";
  if (!validTin(company.tin)) errors["company.tin"] = "Configure a valid TIN in shared Company management for the selected company.";
  if (!company.signatory.trim() || !company.signatoryTitle.trim() || !validTin(company.signatoryTin) || !company.signatoryActive)
    errors["company.signatory"] = "Configure an active authorized signatory, title and valid TIN in Reports → Form 2307 signatory setup.";
  const certificates = new Map<number, Certificate>();
  const revisions = new Map<number, { payeeId: number; payee: string; tin: string; date: string }>();
  for (const voucher of vouchers) {
    const revision = voucher.current_revision_id, saved = revision.source_snapshot.payee;
    const payee = { name: saved?.name ?? "", tin: saved?.details?.tin ?? "", address: saved?.details?.address ?? "", postalCode: saved?.details?.postalCode ?? "" };
    const id = revision.payee_profile_id;
    if (id === null || !validTin(payee.tin) || [payee.name, payee.address, payee.postalCode].some(value => !value.trim()))
      errors["payee." + (id ?? voucher.id)] = `Saved tax identity for ${payee.name} is incomplete. Review the supporting vouchers; report viewing remains available.`;
    if (voucher.company_snapshot?.tin.trim() && validTin(company.tin) && tin(voucher.company_snapshot.tin) !== tin(company.tin))
      errors["company.taxIdentity"] = "The paid vouchers belong to a different saved company TIN. Review company identity before generating this batch.";
    if (id === null) continue;
    const certificate = certificates.get(id) ?? { payeeId: id, payee, vouchers: [], rows: [] };
    if (pettyCashCanonicalJson(certificate.payee) !== pettyCashCanonicalJson(payee))
      errors["payee." + id] = "Saved tax identity differs between this payee's vouchers. Review the quarter before issuing a certificate.";
    certificate.vouchers.push(voucher.doc_no);
    certificates.set(id, certificate);
    revisions.set(revision.id, { payeeId: id, payee: payee.name, tin: payee.tin, date: revision.voucher_date });
  }
  if (Object.keys(errors).length) throw new CertificateValidation(errors);
  const lines: z.output<typeof WithholdingLine>[] = [], ids = [...revisions.keys()];
  for (let offset = 0; offset < ids.length; offset += 50) {
    const batch = ids.slice(offset, offset + 50);
    lines.push(...await readAllPettyCashRows("petty_cash_voucher_lines", WithholdingLine, {
      fields: Object.keys(WithholdingLine.shape).join(","), sort: "id",
      filter: JSON.stringify({ revision_id: { _in: batch }, active: { _eq: true }, ewt: { _gt: 0 } }),
    }, signal));
  }
  for (const line of formatWithholdingRows(withholdingLineTotals(revisions, lines))) {
    if (line.payeeId === null) continue;
    if (!line.atc?.trim()) errors["payee." + line.payeeId] = "A paid withholding line is missing its saved ATC. Review the supporting voucher.";
    certificates.get(line.payeeId)?.rows.push(line);
  }
  if (Object.keys(errors).length) throw new CertificateValidation(errors);

  const snapshot = { quarter, fundId, fundLabel: scope.fundLabel ?? "All funds", from: range.start, to: range.lastDay,
    companyId: scope.companyId, company, certificates: [...certificates.values()], createdAt: reportNow(), preparedBy: actor.actorName,
    note: "Prototype output: issue on the official BIR Form 2307 or a BIR-accepted facsimile." };
  const evidence = vouchers.map(row => ({ id: row.id, version: row.version, revisionId: row.current_revision_id.id }));
  try {
    const result = await submitPettyCashCommand("petty_cash_certificate_commands", z.object({ result_json: Outcome }), {
      request_key: requestId, actor_user_id: actor.actorId, input_hash: hash, company_id: scope.companyId, fund_id: fundId, payee_id: payeeId,
      signatory_user_id: signatory.userId, quarter_key: quarter, snapshot_json: pettyCashCanonicalJson(snapshot), voucher_evidence: evidence,
    }, signal);
    return result.result_json.record;
  } catch (error) {
    const saved = await replay();
    if (saved) return saved;
    if (error instanceof Error && error.message === "PCF:CERTIFICATE_SOURCE_CHANGED")
      throw conflict("Certificate source data changed. Refresh the report before generating again.");
    throw error;
  }
}
