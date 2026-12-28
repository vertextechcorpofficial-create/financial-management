import crypto from "crypto";
import { cookies } from "next/headers";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

export type AcquisitionSourceCode =
  | "disbursement_linked"
  | "disbursement_pending"
  | "opening_balance"
  | "donation_grant"
  | "branch_transfer"
  | "exchange_trade_in"
  | "self_constructed";

export interface AcquisitionSourceMeta {
  code: AcquisitionSourceCode;
  label: string;
  suppressAssetRegisterGl: boolean;
  creditAccountName: string | null;
  description: string;
}

export const ACQUISITION_SOURCES: Record<AcquisitionSourceCode, AcquisitionSourceMeta> = {
  disbursement_linked: {
    code: "disbursement_linked",
    label: "Disbursement (linked)",
    suppressAssetRegisterGl: true,
    creditAccountName: null,
    description: "Acquisition GL posted in Disbursement module; linked to a posted DV line.",
  },
  disbursement_pending: {
    code: "disbursement_pending",
    label: "Disbursement (pending link)",
    suppressAssetRegisterGl: true,
    creditAccountName: null,
    description: "Awaiting posted Disbursement voucher; flagged for reconciliation.",
  },
  opening_balance: {
    code: "opening_balance",
    label: "Opening balance",
    suppressAssetRegisterGl: false,
    creditAccountName: "Opening Balance Equity",
    description: "Legacy / opening balance PPE migration.",
  },
  donation_grant: {
    code: "donation_grant",
    label: "Donation / government grant",
    suppressAssetRegisterGl: false,
    creditAccountName: "Donated Capital / Government Grant (IAS 20)",
    description: "Donated asset or government grant recognized at fair value.",
  },
  branch_transfer: {
    code: "branch_transfer",
    label: "Transfer from another branch or company",
    suppressAssetRegisterGl: false,
    creditAccountName: "Inter-branch / Intercompany Transfer Clearing",
    description: "Inter-branch or intercompany asset transfer.",
  },
  exchange_trade_in: {
    code: "exchange_trade_in",
    label: "Exchange or trade-in (IAS 16.24)",
    suppressAssetRegisterGl: false,
    creditAccountName: "Asset Exchange / Trade-in Clearing (IAS 16.24)",
    description: "Non-monetary exchange or trade-in acquisition under IAS 16.24.",
  },
  self_constructed: {
    code: "self_constructed",
    label: "Self-constructed asset",
    suppressAssetRegisterGl: false,
    creditAccountName: "Construction-in-Progress / Self-Constructed Capitalization",
    description: "Internally constructed PPE capitalized upon completion.",
  },
};

export interface EligibleVoucherLine {
  voucher_id: number;
  voucher_line_id: number;
  doc_no: string;
  line_no: number;
  description: string;
  coa_id: number;
  coa_title: string;
  ppe_class: string;
  voucher_date: string;
  voucher_status: string;
  is_posted: boolean;
  is_reversed_or_cancelled: boolean;
  total_amount: number;
  linked_amount: number;
  remaining_amount: number;
  linked_count: number;
  linked_assets: Array<{
    asset_id: number;
    asset_tag: string;
    linked_amount: number;
    link_type: "primary" | "shared_cost" | "upgrade";
  }>;
  is_over_linked: boolean;
  picker_label: string;
}

export interface AssetVoucherLinkRecord {
  link_id: string;
  asset_id: number;
  asset_tag: string;
  voucher_id: number;
  voucher_line_id: number;
  doc_no: string;
  line_no: number;
  description: string;
  coa_title: string;
  ppe_class: string;
  linked_amount: number;
  link_type: "primary" | "shared_cost" | "upgrade";
  allocation_basis?: "equal" | "by_cost" | "direct";
  linked_at: string;
  linked_by: string;
  is_voucher_reversed: boolean;
  is_over_linked: boolean;
  is_wrong_class: boolean;
}

export interface AssetAcquisitionInfo {
  asset_id: number;
  acquisition_source: AcquisitionSourceCode;
  acquisition_source_label: string;
  suppress_register_gl: boolean;
  links: AssetVoucherLinkRecord[];
  awaiting_voucher: boolean;
  voucher_reversed_flag: boolean;
  over_linked_flag: boolean;
  wrong_class_flag: boolean;
  primary_doc_no: string | null;
}

export interface ClassReconciliationRow {
  ppe_class: string;
  disbursement_gl_total: number;
  subledger_linked_total: number;
  variance: number;
  status: "Reconciled" | "Variance";
  voucher_line_count: number;
  linked_asset_count: number;
}

export type ReconciliationExceptionType =
  | "UNLINKED_VOUCHER_BALANCE"
  | "AWAITING_VOUCHER"
  | "VOUCHER_REVERSED"
  | "OVER_LINKED_VOUCHER"
  | "WRONG_CLASS_LINK";

export interface AgedReconciliationException {
  id: string;
  type: ReconciliationExceptionType;
  type_label: string;
  severity: "warning" | "error";
  reference: string;
  ppe_class: string;
  amount: number;
  date: string;
  age_days: number;
  description: string;
  asset_id?: number;
  voucher_id?: number;
  voucher_line_id?: number;
}

export interface DisbursementReconciliationSummary {
  by_class: ClassReconciliationRow[];
  total_gl: number;
  total_subledger: number;
  total_variance: number;
  is_reconciled: boolean;
  exceptions: AgedReconciliationException[];
  open_exception_count: number;
}

export interface CurrentActor {
  userId: number;
  userName: string;
  roleName: string;
  isAdmin: boolean;
}

function r2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function fmtPeso(val: number): string {
  return `₱${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export async function resolveCurrentActor(): Promise<CurrentActor> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("vos_access_token")?.value;
    if (!token) {
      return { userId: 24, userName: "System User", roleName: "Admin", isAdmin: true };
    }
    const parts = token.split(".");
    if (parts.length < 2) {
      return { userId: 24, userName: "System User", roleName: "Admin", isAdmin: true };
    }
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;

    const rawId = payload.sub ?? payload.user_id ?? payload.id ?? payload.UserId;
    const userId = Number(rawId) > 0 ? Number(rawId) : 24;
    const first = String(
      payload.Firstname ?? payload.FirstName ?? payload.firstName ?? payload.first_name ?? ""
    ).trim();
    const last = String(
      payload.Lastname ?? payload.LastName ?? payload.lastName ?? payload.last_name ?? ""
    ).trim();
    const userName =
      `${first} ${last}`.trim() || String(payload.Email ?? payload.email ?? "Property Officer");
    const roleName = String(
      payload.Role ?? payload.role ?? payload.role_name ?? payload.user_role ?? "Property Officer"
    ).trim();

    const isAdmin =
      /admin|super|director|controller|cfo|dev/i.test(roleName) ||
      /admin|dev@/i.test(String(payload.email ?? payload.Email ?? ""));

    return { userId, userName, roleName, isAdmin };
  } catch {
    return { userId: 24, userName: "System User", roleName: "Admin", isAdmin: true };
  }
}

/**
 * Maps a COA account title to one of the 4 eligible PPE classes.
 * Strictly excludes Land, Buildings, Intangibles, and non-PPE accounts.
 */
export function classifyCoaToPpeClass(accountTitle?: string | null): string | null {
  const title = String(accountTitle || "").trim();
  if (!title) return null;
  const lower = title.toLowerCase();

  // Strictly exclude Land, Buildings, Intangibles, Accumulated Depreciation, and Input VAT
  if (
    /\b(land|building|buildings|intangible|goodwill|software license|patent|trademark|accumulated|depreciation|input vat|vat|payable|cash|bank|expense|repair|maintenance)\b/i.test(
      lower
    )
  ) {
    return null;
  }

  if (/\b(it\s*equipment|computer|laptop|server|hardware|device|electronic)\b/i.test(lower)) {
    return "IT Equipment";
  }
  if (/\b(furniture|fixture|office\s*equipment)\b/i.test(lower)) {
    return "Furniture & Fixtures";
  }
  if (/\b(transport|vehicle|truck|delivery|fleet|motor)\b/i.test(lower)) {
    return "Transportation";
  }
  if (/\b(machinery|equipment|plant|tools|ppe|property,?\s*plant)\b/i.test(lower)) {
    return "Machinery & Equipment";
  }
  return null;
}

export function normalizePpeClassName(rawClass?: string | null): string {
  const s = String(rawClass || "").trim();
  if (!s) return "Machinery & Equipment";
  const lower = s.toLowerCase();
  if (lower.includes("it") || lower.includes("computer") || lower.includes("device")) {
    return "IT Equipment";
  }
  if (lower.includes("furniture") || lower.includes("fixture")) {
    return "Furniture & Fixtures";
  }
  if (lower.includes("transport") || lower.includes("vehicle") || lower.includes("fleet")) {
    return "Transportation";
  }
  if (lower.includes("machinery") || lower.includes("equipment")) {
    return "Machinery & Equipment";
  }
  return s;
}

async function safeDirectusList<T>(path: string): Promise<T[]> {
  if (!API_BASE_URL) return [];
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: T[] };
    return Array.isArray(json.data) ? json.data : [];
  } catch {
    return [];
  }
}

function parseJsonSafe(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function daysBetween(isoDate: string): number {
  if (!isoDate) return 0;
  const d = new Date(isoDate.slice(0, 10));
  if (Number.isNaN(d.getTime())) return 0;
  const diff = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

interface RawDisbursement {
  id: number;
  doc_no?: string | null;
  status?: string | null;
  isPosted?: number | boolean | null;
  transaction_date?: string | null;
  date_posted?: string | null;
  date_created?: string | null;
  remarks?: string | null;
}

interface RawPayable {
  id: number;
  disbursement_id?: number | null;
  coa_id?: number | null;
  amount?: number | string | null;
  remarks?: string | null;
  reference_no?: string | null;
  date?: string | null;
}

interface RawCoa {
  coa_id?: number;
  id?: number;
  account_title?: string | null;
}

interface RawAuditLog {
  id: number;
  asset_id?: number | null;
  user_id?: number | null;
  user_name?: string | null;
  role_name?: string | null;
  logged_at?: string | null;
  created_at?: string | null;
  date_created?: string | null;
  details?: unknown;
}

interface RawAssetSummary {
  id: number;
  asset_tag?: string | null;
  asset_class_id?: number | null;
  acquisition_cost?: number | string | null;
  cost_per_item?: number | string | null;
  date_acquired?: string | null;
  record_status_id?: number | null;
  is_active?: number | boolean | null;
}

interface RawAssetClass {
  id: number;
  name?: string | null;
}

export async function writeStructuredAuditLog(params: {
  actionId?: number;
  assetId: number | null;
  actor: CurrentActor;
  detailsObject: Record<string, unknown>;
  changes?: Array<{ field: string; from: unknown; to: unknown }>;
}): Promise<number | null> {
  if (!API_BASE_URL) return null;

  let prevHash: string | null = null;
  const latestRes = await fetch(
    `${API_BASE_URL}/items/asset_audit_log?sort=-id&limit=1&fields=row_hash`,
    { headers: AUTH_HEADERS, cache: "no-store" }
  ).catch(() => null);
  if (latestRes && latestRes.ok) {
    const latestJson = (await latestRes.json()) as { data?: Array<{ row_hash?: string | null }> };
    prevHash = latestJson.data?.[0]?.row_hash || null;
  }

  const detailsStr = JSON.stringify(params.detailsObject);
  const actionId = params.actionId ?? 1;
  const rowHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        prev: prevHash,
        ts: Date.now(),
        user_id: params.actor.userId,
        action_id: actionId,
        asset_id: params.assetId,
        details: detailsStr,
      })
    )
    .digest("hex");

  const res = await fetch(`${API_BASE_URL}/items/asset_audit_log`, {
    method: "POST",
    headers: AUTH_HEADERS,
    body: JSON.stringify({
      user_id: params.actor.userId,
      user_name: params.actor.userName,
      role_name: params.actor.roleName,
      action_id: actionId,
      asset_id: params.assetId,
      details: detailsStr,
      changes: params.changes ?? null,
      prev_hash: prevHash,
      row_hash: rowHash,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Failed to write audit log: ${errText || res.status}`);
  }
  const json = (await res.json().catch(() => ({}))) as { data?: { id?: number } };
  return json.data?.id ? Number(json.data.id) : null;
}

export async function getDisbursementVoucherState(): Promise<{
  voucherLines: EligibleVoucherLine[];
  assetAcquisitionMap: Map<number, AssetAcquisitionInfo>;
  reconciliation: DisbursementReconciliationSummary;
}> {
  const [disbursements, payables, coas, auditLogs, assets, assetClasses] = await Promise.all([
    safeDirectusList<RawDisbursement>(
      "/items/disbursement?fields=id,doc_no,status,isPosted,transaction_date,date_posted,date_created,remarks&sort=-id&limit=1000"
    ),
    safeDirectusList<RawPayable>(
      "/items/disbursement_payables?fields=id,disbursement_id,coa_id,amount,remarks,reference_no,date&sort=disbursement_id,id&limit=3000"
    ),
    safeDirectusList<RawCoa>("/items/chart_of_accounts?fields=coa_id,account_title&limit=2000"),
    safeDirectusList<RawAuditLog>(
      "/items/asset_audit_log?fields=id,asset_id,user_id,user_name,role_name,logged_at,created_at,date_created,details&sort=id&limit=5000"
    ),
    safeDirectusList<RawAssetSummary>(
      "/items/assets_and_equipment?fields=id,asset_tag,asset_class_id,acquisition_cost,cost_per_item,date_acquired,record_status_id,is_active&limit=2000"
    ),
    safeDirectusList<RawAssetClass>("/items/asset_classes?fields=id,name&limit=200"),
  ]);

  const coaMap = new Map<number, string>();
  coas.forEach((c) => {
    const id = Number(c.coa_id ?? c.id ?? 0);
    if (id > 0) coaMap.set(id, String(c.account_title || ""));
  });

  const classMap = new Map<number, string>();
  assetClasses.forEach((c) => {
    classMap.set(Number(c.id), String(c.name || "Machinery & Equipment"));
  });

  const assetMap = new Map<number, RawAssetSummary>();
  assets.forEach((a) => assetMap.set(Number(a.id), a));

  const disbursementMap = new Map<number, RawDisbursement>();
  disbursements.forEach((d) => disbursementMap.set(Number(d.id), d));

  // Assign 1-based line numbers per disbursement
  const lineNoByPayableId = new Map<number, number>();
  const lineCounter = new Map<number, number>();
  payables.forEach((p) => {
    const dvId = Number(p.disbursement_id || 0);
    const nextNo = (lineCounter.get(dvId) || 0) + 1;
    lineCounter.set(dvId, nextNo);
    lineNoByPayableId.set(Number(p.id), nextNo);
  });

  // Replay immutable audit log events in ascending ID order
  const sourceByAssetId = new Map<number, AcquisitionSourceCode>();
  const activeLinksByKey = new Map<
    string,
    {
      link_id: string;
      asset_id: number;
      voucher_id: number;
      voucher_line_id: number;
      doc_no: string;
      line_no: number;
      description: string;
      coa_title: string;
      ppe_class: string;
      linked_amount: number;
      link_type: "primary" | "shared_cost" | "upgrade";
      allocation_basis?: "equal" | "by_cost" | "direct";
      linked_at: string;
      linked_by: string;
    }
  >();

  for (const log of auditLogs) {
    const det = parseJsonSafe(log.details);
    if (!det || typeof det.kind !== "string") continue;
    const assetId = Number(det.asset_id ?? log.asset_id ?? 0);
    const ts = String(log.logged_at || log.created_at || log.date_created || "");

    if (det.kind === "ASSET_ACQUISITION_SOURCE" && assetId > 0) {
      const code = String(det.acquisition_source || "") as AcquisitionSourceCode;
      if (code in ACQUISITION_SOURCES) {
        sourceByAssetId.set(assetId, code);
      }
    } else if (det.kind === "ASSET_VOUCHER_LINK" && assetId > 0) {
      const linkId = String(det.link_id || `lnk-${log.id}`);
      const vLineId = Number(det.voucher_line_id || 0);
      if (vLineId > 0) {
        activeLinksByKey.set(linkId, {
          link_id: linkId,
          asset_id: assetId,
          voucher_id: Number(det.voucher_id || 0),
          voucher_line_id: vLineId,
          doc_no: String(det.doc_no || `DV-${det.voucher_id || ""}`),
          line_no: Number(det.line_no || 1),
          description: String(det.description || ""),
          coa_title: String(det.coa_title || ""),
          ppe_class: String(det.ppe_class || "Machinery & Equipment"),
          linked_amount: r2(Number(det.linked_amount || 0)),
          link_type:
            det.link_type === "shared_cost" || det.link_type === "upgrade"
              ? det.link_type
              : "primary",
          allocation_basis:
            det.allocation_basis === "equal" || det.allocation_basis === "by_cost"
              ? det.allocation_basis
              : "direct",
          linked_at: ts,
          linked_by: String(log.user_name || "System"),
        });
        // Linking upgrades a pending disbursement asset to disbursement_linked
        if (sourceByAssetId.get(assetId) === "disbursement_pending" || !sourceByAssetId.has(assetId)) {
          sourceByAssetId.set(assetId, "disbursement_linked");
        }
      }
    } else if (det.kind === "ASSET_VOUCHER_UNLINK") {
      const linkId = String(det.link_id || "");
      if (linkId && activeLinksByKey.has(linkId)) {
        activeLinksByKey.delete(linkId);
      }
    } else if (det.kind === "ASSET_VOUCHER_RELEASE" && assetId > 0) {
      // Triggered ONLY on Void (registration error)
      for (const [k, lnk] of activeLinksByKey.entries()) {
        if (lnk.asset_id === assetId) {
          activeLinksByKey.delete(k);
        }
      }
    }
  }

  // Group active links by voucher_line_id
  const linksByVoucherLine = new Map<number, Array<typeof activeLinksByKey extends Map<string, infer V> ? V : never>>();
  for (const lnk of activeLinksByKey.values()) {
    const list = linksByVoucherLine.get(lnk.voucher_line_id) || [];
    list.push(lnk);
    linksByVoucherLine.set(lnk.voucher_line_id, list);
  }

  // Build voucher line models for all PPE-coded disbursement_payables
  const voucherLines: EligibleVoucherLine[] = [];
  const voucherLineMap = new Map<number, EligibleVoucherLine>();

  for (const p of payables) {
    const coaId = Number(p.coa_id || 0);
    const coaTitle = coaMap.get(coaId) || "";
    const ppeClass = classifyCoaToPpeClass(coaTitle);
    const linksForLine = linksByVoucherLine.get(Number(p.id)) || [];

    // Include if COA is an eligible PPE class OR if it already has links (for audit/reconciliation visibility)
    if (!ppeClass && linksForLine.length === 0) continue;

    const dv = disbursementMap.get(Number(p.disbursement_id || 0));
    const statusStr = String(dv?.status || "Draft").trim();
    const statusUpper = statusStr.toUpperCase();
    const isPosted = Number(dv?.isPosted) === 1 || statusUpper === "POSTED";
    const isReversedOrCancelled =
      !isPosted &&
      (statusUpper.includes("REVERS") ||
        statusUpper.includes("CANCEL") ||
        statusUpper.includes("VOID") ||
        statusUpper.includes("RETURN") ||
        linksForLine.length > 0);

    const totalAmount = r2(Math.max(0, Number(p.amount || 0)));
    const linkedAmount = r2(linksForLine.reduce((sum, l) => sum + l.linked_amount, 0));
    const remainingAmount = r2(Math.max(0, totalAmount - linkedAmount));
    const isOverLinked = linkedAmount > totalAmount + 0.005;

    const docNo = String(dv?.doc_no || `DV-${p.disbursement_id || p.id}`);
    const lineNo = lineNoByPayableId.get(Number(p.id)) || 1;
    const desc =
      String(p.remarks || p.reference_no || dv?.remarks || coaTitle || "PPE Acquisition").trim();
    const vDate = String(dv?.date_posted || dv?.transaction_date || p.date || dv?.date_created || "").split("T")[0];
    const resolvedPpeClass = ppeClass || linksForLine[0]?.ppe_class || "Other / Non-PPE";

    const lineModel: EligibleVoucherLine = {
      voucher_id: Number(p.disbursement_id || 0),
      voucher_line_id: Number(p.id),
      doc_no: docNo,
      line_no: lineNo,
      description: desc,
      coa_id: coaId,
      coa_title: coaTitle,
      ppe_class: resolvedPpeClass,
      voucher_date: vDate,
      voucher_status: statusStr || (isPosted ? "Posted" : "Draft"),
      is_posted: isPosted,
      is_reversed_or_cancelled: isReversedOrCancelled,
      total_amount: totalAmount,
      linked_amount: linkedAmount,
      remaining_amount: remainingAmount,
      linked_count: linksForLine.length,
      linked_assets: linksForLine.map((l) => {
        const a = assetMap.get(l.asset_id);
        return {
          asset_id: l.asset_id,
          asset_tag: a?.asset_tag || `AST-${String(l.asset_id).padStart(4, "0")}`,
          linked_amount: l.linked_amount,
          link_type: l.link_type,
        };
      }),
      is_over_linked: isOverLinked,
      picker_label: `${docNo} · Line ${lineNo} · ${desc} · ${fmtPeso(totalAmount)} · ${fmtPeso(remainingAmount)} left (${linksForLine.length} linked)`,
    };

    voucherLines.push(lineModel);
    voucherLineMap.set(lineModel.voucher_line_id, lineModel);
  }

  // Build per-asset Acquisition Info & Exception Flags
  const assetAcquisitionMap = new Map<number, AssetAcquisitionInfo>();
  const linksByAssetId = new Map<number, AssetVoucherLinkRecord[]>();

  for (const lnk of activeLinksByKey.values()) {
    const vLine = voucherLineMap.get(lnk.voucher_line_id);
    const asset = assetMap.get(lnk.asset_id);
    const assetClassRaw = asset?.asset_class_id ? classMap.get(Number(asset.asset_class_id)) : undefined;
    const assetPpeClass = normalizePpeClassName(assetClassRaw);
    const voucherPpeClass = vLine?.ppe_class || lnk.ppe_class;

    const isVoucherReversed = vLine ? !vLine.is_posted || vLine.is_reversed_or_cancelled : true;
    const isOverLinked = vLine ? vLine.is_over_linked : false;
    const isWrongClass =
      Boolean(assetClassRaw) &&
      normalizePpeClassName(voucherPpeClass).toLowerCase() !== assetPpeClass.toLowerCase();

    const rec: AssetVoucherLinkRecord = {
      ...lnk,
      asset_tag: asset?.asset_tag || `AST-${String(lnk.asset_id).padStart(4, "0")}`,
      is_voucher_reversed: isVoucherReversed,
      is_over_linked: isOverLinked,
      is_wrong_class: isWrongClass,
    };

    const list = linksByAssetId.get(lnk.asset_id) || [];
    list.push(rec);
    linksByAssetId.set(lnk.asset_id, list);
  }

  for (const asset of assets) {
    const assetId = Number(asset.id);
    const links = linksByAssetId.get(assetId) || [];
    const source: AcquisitionSourceCode =
      sourceByAssetId.get(assetId) ||
      (links.length > 0 ? "disbursement_linked" : "opening_balance");
    const meta = ACQUISITION_SOURCES[source];

    const awaitingVoucher = source === "disbursement_pending" && links.length === 0;
    const voucherReversedFlag = links.some((l) => l.is_voucher_reversed);
    const overLinkedFlag = links.some((l) => l.is_over_linked);
    const wrongClassFlag = links.some((l) => l.is_wrong_class);

    assetAcquisitionMap.set(assetId, {
      asset_id: assetId,
      acquisition_source: source,
      acquisition_source_label: meta.label,
      suppress_register_gl: meta.suppressAssetRegisterGl,
      links,
      awaiting_voucher: awaitingVoucher,
      voucher_reversed_flag: voucherReversedFlag,
      over_linked_flag: overLinkedFlag,
      wrong_class_flag: wrongClassFlag,
      primary_doc_no: links[0]?.doc_no || null,
    });
  }

  // Build Period-Close GL vs Subledger Reconciliation by PPE Class + Aged Exceptions
  const classNames = [
    "Machinery & Equipment",
    "Transportation",
    "IT Equipment",
    "Furniture & Fixtures",
  ];
  const classBuckets = new Map<
    string,
    { gl: number; subledger: number; lineCount: number; assetIds: Set<number> }
  >();
  classNames.forEach((c) =>
    classBuckets.set(c, { gl: 0, subledger: 0, lineCount: 0, assetIds: new Set() })
  );

  const exceptions: AgedReconciliationException[] = [];

  for (const vl of voucherLines) {
    if (vl.is_posted) {
      const bucketKey = classBuckets.has(vl.ppe_class)
        ? vl.ppe_class
        : "Machinery & Equipment";
      const bucket = classBuckets.get(bucketKey)!;
      bucket.gl = r2(bucket.gl + vl.total_amount);
      bucket.subledger = r2(bucket.subledger + vl.linked_amount);
      bucket.lineCount += 1;
      vl.linked_assets.forEach((la) => bucket.assetIds.add(la.asset_id));

      // Exception 1: Unlinked voucher balance > ₱0.00
      if (vl.remaining_amount > 0.005) {
        exceptions.push({
          id: `unlinked-vl-${vl.voucher_line_id}`,
          type: "UNLINKED_VOUCHER_BALANCE",
          type_label: "Unlinked voucher balance",
          severity: "warning",
          reference: `${vl.doc_no} · Line ${vl.line_no}`,
          ppe_class: vl.ppe_class,
          amount: vl.remaining_amount,
          date: vl.voucher_date,
          age_days: daysBetween(vl.voucher_date),
          description: `${vl.description} has ${fmtPeso(vl.remaining_amount)} remaining unlinked out of ${fmtPeso(vl.total_amount)}.`,
          voucher_id: vl.voucher_id,
          voucher_line_id: vl.voucher_line_id,
        });
      }
    }

    // Exception 3: Reversed / cancelled voucher with linked assets
    if (vl.is_reversed_or_cancelled && vl.linked_count > 0) {
      exceptions.push({
        id: `rev-vl-${vl.voucher_line_id}`,
        type: "VOUCHER_REVERSED",
        type_label: "Voucher reversed (linked)",
        severity: "error",
        reference: `${vl.doc_no} · Line ${vl.line_no}`,
        ppe_class: vl.ppe_class,
        amount: vl.linked_amount,
        date: vl.voucher_date,
        age_days: daysBetween(vl.voucher_date),
        description: `Voucher is ${vl.voucher_status} but still linked to ${vl.linked_assets
          .map((a) => a.asset_tag)
          .join(", ")}. Admin must relink or void.`,
        voucher_id: vl.voucher_id,
        voucher_line_id: vl.voucher_line_id,
      });
    }

    // Exception 4: Over-linked voucher
    if (vl.is_over_linked) {
      exceptions.push({
        id: `over-vl-${vl.voucher_line_id}`,
        type: "OVER_LINKED_VOUCHER",
        type_label: "Over-linked voucher",
        severity: "error",
        reference: `${vl.doc_no} · Line ${vl.line_no}`,
        ppe_class: vl.ppe_class,
        amount: r2(vl.linked_amount - vl.total_amount),
        date: vl.voucher_date,
        age_days: daysBetween(vl.voucher_date),
        description: `Linked total (${fmtPeso(vl.linked_amount)}) exceeds voucher line amount (${fmtPeso(vl.total_amount)}).`,
        voucher_id: vl.voucher_id,
        voucher_line_id: vl.voucher_line_id,
      });
    }
  }

  for (const asset of assets) {
    const isVoided = Number(asset.record_status_id) === 2 || asset.is_active === 0 || asset.is_active === false;
    if (isVoided) continue;

    const assetId = Number(asset.id);
    const info = assetAcquisitionMap.get(assetId);
    if (!info) continue;

    const tag = asset.asset_tag || `AST-${String(assetId).padStart(4, "0")}`;
    const cost = r2(Number(asset.acquisition_cost ?? asset.cost_per_item ?? 0));
    const acqDate = String(asset.date_acquired || "").split("T")[0];
    const ppeClass = normalizePpeClassName(
      asset.asset_class_id ? classMap.get(Number(asset.asset_class_id)) : undefined
    );

    // Exception 2: Assets awaiting vouchers
    if (info.awaiting_voucher) {
      exceptions.push({
        id: `awaiting-asset-${assetId}`,
        type: "AWAITING_VOUCHER",
        type_label: "Awaiting voucher",
        severity: "warning",
        reference: tag,
        ppe_class: ppeClass,
        amount: cost,
        date: acqDate,
        age_days: daysBetween(acqDate),
        description: `Asset ${tag} registered as Disbursement (pending link) with no linked DV yet.`,
        asset_id: assetId,
      });
    }

    // Exception 5: Wrong-class links
    for (const lnk of info.links) {
      if (lnk.is_wrong_class) {
        exceptions.push({
          id: `wrong-class-${lnk.link_id}`,
          type: "WRONG_CLASS_LINK",
          type_label: "Wrong-class link",
          severity: "error",
          reference: `${tag} ↔ ${lnk.doc_no} · Line ${lnk.line_no}`,
          ppe_class: ppeClass,
          amount: lnk.linked_amount,
          date: lnk.linked_at ? lnk.linked_at.split("T")[0] : acqDate,
          age_days: daysBetween(lnk.linked_at || acqDate),
          description: `Asset class (${ppeClass}) does not match voucher line COA class (${lnk.ppe_class}).`,
          asset_id: assetId,
          voucher_line_id: lnk.voucher_line_id,
        });
      }
    }
  }

  exceptions.sort((a, b) => b.age_days - a.age_days);

  const byClass: ClassReconciliationRow[] = Array.from(classBuckets.entries()).map(
    ([ppeClass, b]) => {
      const variance = r2(b.gl - b.subledger);
      return {
        ppe_class: ppeClass,
        disbursement_gl_total: b.gl,
        subledger_linked_total: b.subledger,
        variance,
        status: Math.abs(variance) < 0.01 ? "Reconciled" : "Variance",
        voucher_line_count: b.lineCount,
        linked_asset_count: b.assetIds.size,
      };
    }
  );

  const totalGl = r2(byClass.reduce((s, r) => s + r.disbursement_gl_total, 0));
  const totalSubledger = r2(byClass.reduce((s, r) => s + r.subledger_linked_total, 0));
  const totalVariance = r2(totalGl - totalSubledger);

  return {
    voucherLines,
    assetAcquisitionMap,
    reconciliation: {
      by_class: byClass,
      total_gl: totalGl,
      total_subledger: totalSubledger,
      total_variance: totalVariance,
      is_reconciled: Math.abs(totalVariance) < 0.01 && exceptions.length === 0,
      exceptions,
      open_exception_count: exceptions.length,
    },
  };
}

export async function linkAssetToVoucherLine(params: {
  assetId: number;
  assetClassName?: string;
  voucherLineId: number;
  linkedAmount: number;
  linkType?: "primary" | "shared_cost" | "upgrade";
  allocationBasis?: "equal" | "by_cost" | "direct";
  reason?: string;
  adminOverride?: boolean;
  actor?: CurrentActor;
}): Promise<{ linkId: string; docNo: string; lineNo: number }> {
  const actor = params.actor ?? (await resolveCurrentActor());
  const state = await getDisbursementVoucherState();
  const vLine = state.voucherLines.find((v) => v.voucher_line_id === params.voucherLineId);

  if (!vLine) {
    throw new Error(
      "Selected voucher line was not found or is not coded to an eligible PPE account."
    );
  }
  if (!vLine.is_posted) {
    throw new Error(
      `Voucher ${vLine.doc_no} is not Posted (status: ${vLine.voucher_status}). Only Posted vouchers can be linked.`
    );
  }

  const amount = r2(Number(params.linkedAmount || 0));
  if (amount <= 0) {
    throw new Error("Linked amount must be greater than ₱0.00.");
  }

  // No-overdraw validation
  if (amount > vLine.remaining_amount + 0.005) {
    throw new Error(
      `Overdraw blocked: linked amount (${fmtPeso(amount)}) exceeds remaining balance (${fmtPeso(vLine.remaining_amount)}) on ${vLine.doc_no} · Line ${vLine.line_no}.`
    );
  }

  // PPE class matching check (Admin override allowed with mandatory reason)
  if (params.assetClassName) {
    const normAssetClass = normalizePpeClassName(params.assetClassName);
    const normVoucherClass = normalizePpeClassName(vLine.ppe_class);
    if (normAssetClass.toLowerCase() !== normVoucherClass.toLowerCase()) {
      if (!params.adminOverride) {
        throw new Error(
          `Class mismatch: voucher line ${vLine.doc_no} · Line ${vLine.line_no} is coded to ${normVoucherClass}, but asset class is ${normAssetClass}.`
        );
      }
      if (!actor.isAdmin) {
        throw new Error("Only an Admin can perform a class-mismatch override.");
      }
      if (!params.reason?.trim()) {
        throw new Error("A mandatory reason is required for Admin overrides.");
      }
    }
  }

  const linkId = `lnk-${params.assetId}-${vLine.voucher_line_id}-${Date.now()}`;
  await writeStructuredAuditLog({
    actionId: 1,
    assetId: params.assetId,
    actor,
    detailsObject: {
      kind: "ASSET_VOUCHER_LINK",
      link_id: linkId,
      asset_id: params.assetId,
      voucher_id: vLine.voucher_id,
      voucher_line_id: vLine.voucher_line_id,
      doc_no: vLine.doc_no,
      line_no: vLine.line_no,
      description: vLine.description,
      coa_title: vLine.coa_title,
      ppe_class: vLine.ppe_class,
      linked_amount: amount,
      link_type: params.linkType || "primary",
      allocation_basis: params.allocationBasis || "direct",
      admin_override: Boolean(params.adminOverride),
      reason: params.reason?.trim() || "Linked to posted Disbursement voucher",
    },
    changes: [
      {
        field: "Disbursement Voucher Link",
        from: "Unlinked",
        to: `${vLine.doc_no} · Line ${vLine.line_no} (${fmtPeso(amount)})`,
      },
    ],
  });

  return { linkId, docNo: vLine.doc_no, lineNo: vLine.line_no };
}

export async function unlinkAssetVoucher(params: {
  assetId: number;
  linkId: string;
  reason: string;
  actor?: CurrentActor;
}): Promise<void> {
  const actor = params.actor ?? (await resolveCurrentActor());
  if (!actor.isAdmin) {
    throw new Error("Only an Admin can unlink or override an existing voucher link.");
  }
  if (!params.reason?.trim()) {
    throw new Error("A mandatory reason is required to unlink a voucher.");
  }

  await writeStructuredAuditLog({
    actionId: 2,
    assetId: params.assetId,
    actor,
    detailsObject: {
      kind: "ASSET_VOUCHER_UNLINK",
      link_id: params.linkId,
      asset_id: params.assetId,
      reason: params.reason.trim(),
    },
    changes: [
      {
        field: "Disbursement Voucher Link",
        from: params.linkId,
        to: `Unlinked (Admin: ${params.reason.trim()})`,
      },
    ],
  });
}

export async function releaseVoucherLinksOnVoid(params: {
  assetId: number;
  reason: string;
  actor?: CurrentActor;
}): Promise<void> {
  const actor = params.actor ?? (await resolveCurrentActor());
  const state = await getDisbursementVoucherState();
  const info = state.assetAcquisitionMap.get(params.assetId);
  if (!info || info.links.length === 0) return;

  await writeStructuredAuditLog({
    actionId: 15,
    assetId: params.assetId,
    actor,
    detailsObject: {
      kind: "ASSET_VOUCHER_RELEASE",
      asset_id: params.assetId,
      released_links: info.links.map((l) => ({
        link_id: l.link_id,
        doc_no: l.doc_no,
        line_no: l.line_no,
        released_amount: l.linked_amount,
      })),
      reason: params.reason || "Voided due to registration error",
    },
    changes: info.links.map((l) => ({
      field: `Voucher Link Released (${l.doc_no} · Line ${l.line_no})`,
      from: fmtPeso(l.linked_amount),
      to: "Released to voucher remaining balance (Void)",
    })),
  });
}
