import type { AdjustingEntry, AjeAccess, AjePrintReport } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/types";
import { requireAjeAccess } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import { getEntry, reportEntries } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { centsOf, moneyString } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/gl-master";

export const AJE_RESOURCE = "/api/financial-statements/adjusting-journal-entries";
/** @deprecated Spring injection point retained only so existing callers still typecheck; print data now loads via query.ts. */
export type SpringReader = (path: string, init?: RequestInit, token?: string) => Promise<Response>;

export class AjePrintError extends Error {
  constructor(message: string, public status = 502, public cookies: string[] = []) { super(message); }
}

export function reportPrintParams(query: URLSearchParams) {
  const allowed = ["search", "status", "queue", "workspace", "startDate", "endDate", "divisionId", "departmentId", "accountTypeId", "sourceJeNo", "sort", "unbalancedOnly"];
  const result = new URLSearchParams({ format: "json" });
  for (const key of allowed) {
    const value = query.get(key);
    if (value && value !== "All") result.set(key, value);
  }
  if (!result.has("sort")) result.set("sort", "lastActivity,desc");
  return result;
}

function toPrintError(error: unknown): AjePrintError {
  if (error instanceof AjePrintError) return error;
  const status =
    error !== null && typeof error === "object" && "status" in error
      ? Number((error as { status: unknown }).status)
      : NaN;
  if (error instanceof Error && Number.isSafeInteger(status) && status >= 400 && status < 600) {
    return new AjePrintError(error.message, status, []);
  }
  return new AjePrintError("The journal service is unavailable. Please try again.", 502, []);
}

function isEntry(value: unknown): value is AdjustingEntry {
  const entry = value as AdjustingEntry | null;
  return Boolean(entry && Number.isSafeInteger(entry.id) && entry.id > 0 && typeof entry.status === "string"
    && typeof entry.transactionDate === "string" && typeof entry.totalDebit === "number" && Number.isFinite(entry.totalDebit)
    && typeof entry.totalCredit === "number" && Number.isFinite(entry.totalCredit));
}

export async function loadEntryPrint(id: string, _spring?: SpringReader) {
  void _spring;
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new AjePrintError("Invalid adjustment ID.", 400);
  let actorRaw: Awaited<ReturnType<typeof requireAjeAccess>>;
  try {
    actorRaw = await requireAjeAccess();
  } catch (error) {
    throw toPrintError(error);
  }
  let entry: AdjustingEntry;
  try {
    entry = await getEntry(Number(id));
  } catch (error) {
    throw toPrintError(error);
  }
  if (!isEntry(entry) || entry.id !== Number(id) || !Array.isArray(entry.details)) {
    throw new AjePrintError("The journal service returned invalid adjustment details.", 502, []);
  }
  const actor: AjeAccess = { userId: actorRaw.actorId, userName: actorRaw.actorName };
  return { entry, actor, cookies: [] as string[], generatedAt: new Date().toISOString() };
}

export async function loadSummaryPrint(query: URLSearchParams, _spring?: SpringReader) {
  void _spring;
  let actorRaw: Awaited<ReturnType<typeof requireAjeAccess>>;
  try {
    actorRaw = await requireAjeAccess();
  } catch (error) {
    throw toPrintError(error);
  }
  const params = reportPrintParams(query);
  let entries: AdjustingEntry[];
  try {
    entries = await reportEntries(params, actorRaw);
  } catch (error) {
    throw toPrintError(error);
  }
  if (!Array.isArray(entries) || !entries.every(isEntry)
    || new Set(entries.map(entry => entry.id)).size !== entries.length) {
    throw new AjePrintError("The journal service returned an incomplete or invalid summary. No PDF was generated.", 502, []);
  }
  const totalDebitCents = entries.reduce((sum, entry) => sum + centsOf(entry.totalDebit), 0n);
  const totalCreditCents = entries.reduce((sum, entry) => sum + centsOf(entry.totalCredit), 0n);
  const actor: AjeAccess = { userId: actorRaw.actorId, userName: actorRaw.actorName };
  const report: AjePrintReport = {
    entries,
    totalRecords: entries.length,
    totalDebit: entries.length === 0 ? "0" : moneyString(totalDebitCents),
    totalCredit: entries.length === 0 ? "0" : moneyString(totalCreditCents),
    generatedBy: actor,
    generatedAt: new Date().toISOString(),
  };
  return { report, params, cookies: [] as string[] };
}

export function printMoney(value: number | string) {
  if (typeof value === "number") return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) throw new AjePrintError("The report contains an invalid monetary value.");
  const fraction = (match[3] || "").padEnd(3, "0");
  const cents = BigInt(match[2]) * 100n + BigInt(fraction.slice(0, 2)) + (fraction[2] >= "5" ? 1n : 0n);
  return (match[1] && cents !== 0n ? "-" : "") + "\u20b1" + (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")
    + "." + (cents % 100n).toString().padStart(2, "0");
}
