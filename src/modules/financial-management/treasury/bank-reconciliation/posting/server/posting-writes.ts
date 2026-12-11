import { directusCreate, directusItem, directusItems, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { getPosting } from "./posting";
import { dateOnly, positiveId, text } from "./state";
import { manilaNow } from "../../server/time";

type RawRow = Record<string, unknown>;

export interface PostingDateDraft {
  version?: unknown;
  postingDate?: unknown;
}

export interface PostingDepartmentDraft {
  version?: unknown;
  departmentId?: unknown;
}

function fieldError(field: string, message: string) {
  return new BankReconciliationRequestError(400, message, { [field]: message });
}

function editable(period: { status: string; version: number }, version: unknown) {
  if (period.status !== "OPEN") throw new BankReconciliationRequestError(409, "This reconciliation period is closed.");
  if (version === null || version === undefined || Number(version) !== period.version) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
  }
}

function postingDate(value: unknown, periodEnd: string | null): string | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) throw fieldError("postingDate", "Enter a valid posting date in yyyy-mm-dd format.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || year > 9999
    || parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day) {
    throw fieldError("postingDate", "Enter a valid posting date in yyyy-mm-dd format.");
  }
  if (!periodEnd) throw fieldError("postingDate", "Set the period end date in Reconcile first.");
  const min = `${periodEnd.slice(0, 7)}-01`;
  if (raw < min || raw > periodEnd) {
    throw fieldError("postingDate", `Posting date must be between ${min} and ${periodEnd}.`);
  }
  return raw;
}

export async function savePostingDate(
  periodId: number,
  draft: PostingDateDraft,
  actorId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  if (!draft || typeof draft !== "object") throw new BankReconciliationRequestError(400, "Choose a posting date.");
  const period = await getPeriod(periodId, null, signal);
  editable(period, draft.version);
  const raw = await directusItem<RawRow>("bank_reconciliation_periods", periodId, {
    fields: "id,version,status,period_end,posting_date",
    signal
  });
  if (!raw) throw new BankReconciliationRequestError(404, "Reconciliation period not found.");
  const before = dateOnly(raw.posting_date);
  const after = postingDate(draft.postingDate, period.periodEnd);
  if (before !== after) {
    const updated = await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: periodId }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
      {
        posting_date: after,
        version: period.version + 1,
        updated_by: actorId,
        updated_at: manilaNow()
      },
      { signal }
    );
    if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    try {
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "POSTING_DATE_CHANGED",
        occurred_at: manilaNow(),
        before_data: { postingDate: before },
        after_data: { postingDate: after }
      }, { signal });
    } catch (error) {
      await directusUpdate(
        "bank_reconciliation_periods",
        { id: { _eq: periodId } },
        { posting_date: before, version: period.version },
        { signal }
      ).catch(() => undefined);
      throw error;
    }
  }
  return getPosting(periodId, null, signal, false, actorId);
}

export async function savePostingDepartment(
  periodId: number,
  draft: PostingDepartmentDraft,
  actorId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  if (!draft || typeof draft !== "object") throw new BankReconciliationRequestError(400, "Choose a posting department.");
  const period = await getPeriod(periodId, null, signal);
  editable(period, draft.version);
  const raw = await directusItem<RawRow>("bank_reconciliation_periods", periodId, {
    fields: "id,version,status,department_id",
    signal
  });
  if (!raw) throw new BankReconciliationRequestError(404, "Reconciliation period not found.");
  const before = positiveId(raw.department_id);
  const after = draft.departmentId === null || draft.departmentId === undefined || draft.departmentId === ""
    ? null
    : Number(draft.departmentId);
  if (after !== null) {
    if (!Number.isSafeInteger(after) || after <= 0) throw fieldError("departmentId", "Choose an existing department.");
    const departments = await directusItems<RawRow>("department", {
      "filter[department_id][_eq]": String(after),
      "filter[is_delete][_eq]": "0",
      fields: "department_id",
      limit: "1"
    }, { signal });
    if (!departments[0]) throw fieldError("departmentId", "Choose an existing department.");
  }
  if (before !== after) {
    const updated = await directusUpdate(
      "bank_reconciliation_periods",
      { id: { _eq: periodId }, version: { _eq: period.version }, status: { _eq: "OPEN" } },
      {
        department_id: after,
        version: period.version + 1,
        updated_by: actorId,
        updated_at: manilaNow()
      },
      { signal }
    );
    if (updated.length === 0) throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    try {
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: periodId,
        bank_id: period.bankId,
        actor_id: actorId,
        action: "POSTING_DEPARTMENT_CHANGED",
        occurred_at: manilaNow(),
        before_data: { departmentId: before },
        after_data: { departmentId: after }
      }, { signal });
    } catch (error) {
      await directusUpdate(
        "bank_reconciliation_periods",
        { id: { _eq: periodId } },
        { department_id: before, version: period.version },
        { signal }
      ).catch(() => undefined);
      throw error;
    }
  }
  return getPosting(periodId, null, signal, false, actorId);
}

export async function getPostingRequest(
  periodId: number,
  requestIdInput: unknown,
  signal?: AbortSignal
): Promise<RawRow> {
  const requestId = text(requestIdInput);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId)) {
    throw new BankReconciliationRequestError(400, "Send a valid request UUID.", { requestId: "Send a valid request UUID." });
  }
  const row = (await directusItems<RawRow>("bank_reconciliation_posting_requests", {
    "filter[period_id][_eq]": String(periodId),
    "filter[request_id][_eq]": requestId,
    fields: "request_id,state,journal_ids,last_error",
    limit: "1"
  }, { signal }))[0];
  if (!row) throw new BankReconciliationRequestError(404, "Posting request not found.");
  let journalIds: unknown[] = [];
  const rawIds = row.journal_ids;
  if (Array.isArray(rawIds)) journalIds = rawIds;
  else if (typeof rawIds === "string") {
    try {
      const parsed = JSON.parse(rawIds);
      if (Array.isArray(parsed)) journalIds = parsed;
    } catch {
      journalIds = [];
    }
  }
  return {
    requestId,
    state: row.state,
    journalIds,
    error: row.last_error ?? null,
    data: await getPosting(periodId, null, signal)
  };
}
