import "server-only";

import { z } from "zod";
import { pettyCashCompany } from "../../server/company-identity";
import { directusId, readAllPettyCashRows, readPettyCashRows, submitPettyCashCommand } from "../../server/directus";
import { FundCommandError, fundRequestKey } from "./fund-commands";
import { onboardingLookup } from "./onboarding-lookups";
import { replenishmentPreviewToken } from "./replenishment-preview";

const Signatory = z.object({ requestId: z.string().pipe(fundRequestKey), userId: z.number().int().positive().max(2147483647),
  title: z.string().trim().min(1).max(255), tin: z.string().trim().max(30).refine(value => /^\d{9,12}$/.test(normalizeTin(value))) });
const Assignment = z.object({ requestId: z.string().pipe(fundRequestKey), companyId: z.number().int().positive().max(2147483647),
  reason: z.string().trim().min(1).max(500) });
const Outcome = z.object({ record: z.object({ saved: z.literal(true) }) });
const Receipt = z.object({ actor_user_id: directusId, operation: z.string(), workspace: z.string(), payload_hash: z.string(),
  state: z.string(), result_json: z.unknown() });
const CompanySnapshot = z.object({ tin: z.union([z.string(), z.number()]).nullish() });
const Snapshot = z.union([CompanySnapshot, z.string().transform(value => JSON.parse(value) as unknown).pipe(CompanySnapshot)]).nullable();

function normalizeTin(tin: string) { return tin.replace(/[\s-]/g, ""); }
const invalid = (message: string) => new FundCommandError(400, "INVALID_REQUEST", message);
const conflict = (message: string) => new FundCommandError(409, "CONFLICT", message);

export async function saveReportCompany(
  target: { companyId: number } | { fundId: number }, body: unknown, actor: number, signal: AbortSignal,
) {
  const signatory = "companyId" in target;
  const operation = signatory ? "COMPANY_SIGNATORY_SAVED" : "FUND_COMPANY_ASSIGNED";
  const parsed = (signatory ? Signatory : Assignment).safeParse(body);
  if (!parsed.success) throw invalid(signatory ? "Select an active signatory and enter a title and a valid signatory TIN."
    : "Select an active company and enter an assignment reason.");
  const input = parsed.data;
  const raw = body as { requestId: string; title?: string; tin?: string; reason?: string };
  const companyId = "companyId" in target ? target.companyId : (input as z.output<typeof Assignment>).companyId;
  if (companyId > 2147483647) throw invalid("Select an active company from the company directory.");
  const workspace = "reports";
  const payload = { ...target, input: "userId" in input
    ? { requestId: raw.requestId, userId: input.userId, title: raw.title, tin: raw.tin }
    : { requestId: raw.requestId, companyId, reason: raw.reason } };
  const hash = replenishmentPreviewToken({ actor, operation, workspace, payload });

  async function replay() {
    const [saved] = await readPettyCashRows("petty_cash_requests", Receipt, {
      fields: Object.keys(Receipt.shape).join(","), filter: JSON.stringify({ request_key: { _eq: input.requestId } }), limit: "1",
    }, signal);
    if (!saved) return null;
    if (saved.actor_user_id !== actor || saved.operation !== operation || saved.workspace !== workspace || saved.payload_hash !== hash)
      throw conflict("This request key was already used for different content or another actor.");
    if (saved.state !== "COMPLETED") throw conflict("This request is still in progress. Check its status before retrying.");
    return Outcome.parse(saved.result_json).record;
  }

  async function validate() {
    const { company } = await pettyCashCompany({ companyId }, signal);
    if (!company) throw invalid(signatory ? "Select an active company from the company directory."
      : "Select an active company and enter an assignment reason.");
    if ("userId" in input) {
      const signer = await onboardingLookup("personnel", new URLSearchParams({ id: String(input.userId) }), signal);
      if (!signer.items[0]?.eligible) throw invalid("Select an active signatory.");
    } else if ("fundId" in target) {
      const filter = JSON.stringify({ id: { _eq: target.fundId }, status: { _in: ["ACTIVE", "CLOSED"] } });
      const [fund] = await readPettyCashRows("petty_cash_funds", z.object({ company_id: directusId.nullable() }), {
        fields: "company_id", filter, limit: "1",
      }, signal);
      if (!fund || fund.company_id !== null) throw conflict("Only an unassigned established fund can be assigned here.");
      const snapshots = await readAllPettyCashRows("petty_cash_vouchers", z.object({ company_snapshot: Snapshot }), {
        fields: "company_snapshot", sort: "id", filter: JSON.stringify({
          fund_id: { _eq: target.fundId }, company_snapshot: { _nnull: true },
        }),
      }, signal);
      const tin = normalizeTin(company.tin ?? "");
      if (snapshots.some(({ company_snapshot }) => {
        const prior = String(company_snapshot?.tin ?? "");
        return prior.trim() && normalizeTin(prior) !== tin;
      })) throw conflict("The selected company does not match the fund's historical voucher TIN.");
    }
  }

  const prior = await replay();
  if (prior) return prior;
  try {
    await validate();
    const command = "userId" in input ? { signatory_user_id: input.userId, signatory_title: input.title, signatory_tin: input.tin }
      : { fund_id: "fundId" in target ? target.fundId : null, reason: input.reason };
    const row = await submitPettyCashCommand("petty_cash_report_company_commands", z.object({ result_json: Outcome }), {
      request_key: input.requestId, actor_user_id: actor, operation, input_hash: hash, company_id: companyId, ...command,
    }, signal);
    return row.result_json.record;
  } catch (failure) {
    const completed = await replay();
    if (completed) return completed;
    if (!(failure instanceof FundCommandError)) await validate();
    throw failure;
  }
}
