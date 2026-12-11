import type { ReconciliationPeriod } from "../setup-types";
import { directusItem, directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { dateOnly, positiveId, text, timestamp, type PeriodLifecycle, type PeriodRow } from "./state";

interface PeriodRefRow {
  id?: unknown;
}

interface ClosureRow {
  id?: unknown;
  period_id?: unknown;
  revision?: unknown;
  schema_version?: unknown;
  closed_by?: unknown;
  closed_by_name?: unknown;
  closed_at?: unknown;
  snapshot?: unknown;
}

function periodId(row: PeriodRefRow | null | undefined): number | null {
  return positiveId(row?.id);
}

export async function getLifecycle(
  period: PeriodRow,
  historical: boolean,
  signal?: AbortSignal
): Promise<PeriodLifecycle> {
  const id = positiveId(period.id);
  const bankId = positiveId(period.bank_id);
  if (!id || !bankId) throw new Error("The reconciliation period has an invalid ID.");

  const [childRows, latestRows, openRows, previous] = await Promise.all([
    directusItems<PeriodRefRow>("bank_reconciliation_periods", {
      "filter[previous_period_id][_eq]": String(id),
      fields: "id",
      limit: "1"
    }, { signal }),
    directusItems<PeriodRefRow>("bank_reconciliation_periods", {
      "filter[bank_id][_eq]": String(bankId),
      "filter[status][_eq]": "CLOSED",
      fields: "id",
      sort: "-period_end,-id",
      limit: "1"
    }, { signal }),
    directusItems<PeriodRefRow>("bank_reconciliation_periods", {
      "filter[bank_id][_eq]": String(bankId),
      "filter[status][_eq]": "OPEN",
      fields: "id",
      limit: "1"
    }, { signal }),
    period.previous_period_id === null || period.previous_period_id === undefined
      ? null
      : directusItem<PeriodRow>("bank_reconciliation_periods", String(period.previous_period_id), {
        fields: "id,period_end",
        signal
      })
  ]);

  const child = periodId(childRows[0]);
  const latest = periodId(latestRows[0]);
  const open = periodId(openRows[0]);
  const eligible = !historical
    && text(period.status) === "CLOSED"
    && child === null
    && open === null
    && latest === id;

  const lifecycle: PeriodLifecycle = {
    previousPeriodId: positiveId(period.previous_period_id),
    successorId: child,
    currentOpenPeriodId: open,
    canReopen: eligible,
    canStartNext: eligible,
    historical
  };

  if (previous) {
    const previousEnd = dateOnly(previous.period_end);
    if (previousEnd) {
      const next = new Date(`${previousEnd}T00:00:00Z`);
      next.setUTCMonth(next.getUTCMonth() + 1, 1);
      lifecycle.nextAllowedMonth = next.toISOString().slice(0, 7);
    }
  }
  return lifecycle;
}

function snapshotObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export async function loadClosedPeriod(
  period: PeriodRow,
  closureId: number | null,
  signal?: AbortSignal
): Promise<ReconciliationPeriod | null> {
  const id = positiveId(period.id);
  if (!id) throw new Error("The reconciliation period has an invalid ID.");
  if (closureId === null && text(period.status) !== "CLOSED") return null;

  const chosen = closureId ?? (period.current_closure_id == null ? null : Number(period.current_closure_id));
  if (!chosen) {
    throw new BankReconciliationRequestError(
      409,
      "This closed period has no preserved snapshot. Its history cannot be reconstructed from current GL data."
    );
  }

  const closure = await directusItem<ClosureRow>("bank_reconciliation_closures", chosen, {
    fields: "id,period_id,revision,schema_version,closed_by,closed_by_name,closed_at,snapshot",
    signal
  });
  if (!closure || positiveId(closure.period_id) !== id) {
    throw new BankReconciliationRequestError(404, "Closure revision not found.");
  }
  if (Number(closure.schema_version) !== 1) {
    throw new BankReconciliationRequestError(409, "This closure snapshot version is not supported.");
  }

  const snapshot = snapshotObject(closure.snapshot);
  const saved = snapshot?.period;
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
    throw new Error("This closure snapshot is invalid.");
  }

  const closedPeriod = { ...(saved as Record<string, unknown>) };
  closedPeriod.version = Number(period.version ?? closedPeriod.version ?? 0);
  closedPeriod.status = "CLOSED";
  const savedBank = closedPeriod.bank;
  if (savedBank && typeof savedBank === "object" && !Array.isArray(savedBank)) {
    const bankCopy = { ...(savedBank as Record<string, unknown>) };
    const legacyNumber = bankCopy.maskedAccountNumber;
    if ((typeof bankCopy.accountNumber !== "string" || !bankCopy.accountNumber) && typeof legacyNumber === "string" && legacyNumber) {
      bankCopy.accountNumber = legacyNumber;
    }
    delete bankCopy.maskedAccountNumber;
    closedPeriod.bank = bankCopy;
  }

  const historical = closureId !== null
    && (text(period.status) !== "CLOSED" || chosen !== positiveId(period.current_closure_id));
  const lifecycle = await getLifecycle(period, historical, signal);
  lifecycle.closureId = chosen;
  lifecycle.revision = Number(closure.revision ?? 0);
  lifecycle.closedAt = timestamp(closure.closed_at) || undefined;
  const closedById = positiveId(closure.closed_by);
  if (closedById) {
    lifecycle.closedBy = {
      id: closedById,
      name: text(closure.closed_by_name, `User #${closedById}`)
    };
  }
  closedPeriod.lifecycle = lifecycle;
  return closedPeriod as unknown as ReconciliationPeriod;
}

export async function getPostingPeriodId(bankId: number, signal?: AbortSignal): Promise<{ periodId: number | null }> {
  const bank = await directusItem<{ bank_id?: unknown }>("bank_accounts", bankId, {
    fields: "bank_id",
    signal
  });
  if (!bank) throw new BankReconciliationRequestError(404, "Bank account not found.");
  const rows = await directusItems<PeriodRefRow>("bank_reconciliation_periods", {
    "filter[bank_id][_eq]": String(bankId),
    "filter[status][_eq]": "OPEN",
    fields: "id",
    limit: "1"
  }, { signal });
  return { periodId: periodId(rows[0]) };
}
