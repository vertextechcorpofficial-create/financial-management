import { postingHash } from "../../../investment-donations/server/directus-postings.mjs";

export type ProjectionLine = { acct: string; dr: number; cr: number; tag: string };
export type ProjectionEntry = { id: string; no: number; date: string; type: string; memo: string; lines: ProjectionLine[]; data: Record<string, unknown> };
export type ProjectionSnapshot = {
  journal: ProjectionEntry[];
  periods?: Array<{ month_start: string; closed_at?: string | null }>;
  registers: { periods?: Record<string, Record<string, unknown>> };
};

export function assertBalancedIntegerCentavoLines(lines: readonly ProjectionLine[]) {
  let balance = 0n;
  for (const line of lines) {
    if (!line.acct || !Number.isFinite(line.dr) || !Number.isFinite(line.cr) || line.dr < 0 || line.cr < 0 || (line.dr > 0 && line.cr > 0)) {
      throw new Error("Each AR journal line must contain one non-negative debit or credit.");
    }
    if (!Number.isSafeInteger(Math.round(line.dr * 100)) || !Number.isSafeInteger(Math.round(line.cr * 100)) || Math.abs(line.dr * 100 - Math.round(line.dr * 100)) > 1e-7 || Math.abs(line.cr * 100 - Math.round(line.cr * 100)) > 1e-7) {
      throw new Error("AR journal lines must use whole centavos.");
    }
    balance += BigInt(Math.round(line.dr * 100)) - BigInt(Math.round(line.cr * 100));
  }
  if (balance !== 0n) throw new Error("AR journal debits and credits must balance to the centavo.");
}

export function buildArCloseEntry({ commandId, date, journal, mappings, totalEclCents, totalPenaltyCents, assessment }: {
  commandId: string;
  date: string;
  journal: ProjectionEntry[];
  mappings: Record<string, { code: string }>;
  totalEclCents: number;
  totalPenaltyCents: number;
  assessment: Record<string, unknown>;
}): ProjectionEntry | null {
  const lines: ProjectionLine[] = [];
  const account = (key: string) => {
    const code = mappings[key]?.code;
    if (!code) throw new Error(`The approved AR mapping ${key} has no chart account code.`);
    return code;
  };
  if (totalPenaltyCents) {
    lines.push({ acct: account("AR_RECEIVABLE"), dr: totalPenaltyCents / 100, cr: 0, tag: "AR_PENALTY" });
    lines.push({ acct: account("AR_PENALTY_INCOME"), dr: 0, cr: totalPenaltyCents / 100, tag: "AR_PENALTY" });
  }
  if (totalEclCents) {
    lines.push({ acct: account("AR_ECL_EXPENSE"), dr: Math.max(totalEclCents, 0) / 100, cr: Math.max(-totalEclCents, 0) / 100, tag: "AR_ECL" });
    lines.push({ acct: account("AR_ECL_ALLOWANCE"), dr: Math.max(-totalEclCents, 0) / 100, cr: Math.max(totalEclCents, 0) / 100, tag: "AR_ECL" });
  }
  if (!lines.length) return null;
  assertBalancedIntegerCentavoLines(lines);
  return {
    id: `${commandId}:entry`,
    no: journal.reduce((max, entry) => Math.max(max, Number(entry.no) || 0), 0) + 1,
    date,
    type: "ar-period-close",
    memo: "Accounts receivable period close and ECL",
    lines,
    data: { commandId, periodClose: date.slice(0, 7), totalEclCents, totalPenaltyCents, assessment },
  };
}

export function periodBlockers(snapshot: ProjectionSnapshot, period: string, forReopen = false): string[] {
  const closed = new Set((snapshot.periods ?? [])
    .filter(row => row.closed_at)
    .map(row => row.month_start.slice(0, 7)));
  for (const [month, row] of Object.entries(snapshot.registers.periods ?? {})) {
    if (row.closedAt || row.closed_at) closed.add(month.slice(0, 7));
  }
  if (forReopen) {
    if (!closed.has(period)) return ["The AR period is not closed."];
    if ([...closed].some(month => month > period)) return ["Reopen later closed periods first."];
    return [];
  }
  const currentMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit" }).format(new Date());
  if (period >= currentMonth) return ["The month has not ended."];
  if (closed.has(period)) return ["This period is already closed."];
  if ([...closed].some(month => month > period)) return ["Reopen later closed periods before backdating an earlier period."];
  return [];
}

export function validateReplay(existing: { actor?: unknown; payload_hash?: unknown; id?: unknown; state_revision?: unknown; operation?: unknown; status?: unknown }, actor: number, operation: string, input: unknown) {
  if (Number(existing.actor) !== actor || existing.operation !== operation || existing.status !== "posted" || existing.payload_hash !== postingHash(operation, input)) {
    throw new Error("This command ID was already used for different input or another user.");
  }
  return { ok: true as const, replayed: true, id: String(existing.id), revision: Number(existing.state_revision) };
}

export function buildArReversal(source: ProjectionEntry, commandId: string, reason: string): ProjectionEntry {
  const lines = source.lines.map(line => ({ ...line, dr: line.cr, cr: line.dr }));
  assertBalancedIntegerCentavoLines(lines);
  return { id: `${commandId}:entry`, no: source.no + 1, date: source.date, type: "reversal", memo: `Reverse AR period close`, lines, data: { commandId, reverses: source.id, reason } };
}
