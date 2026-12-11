import { createHash } from "node:crypto";
import type { ReconciliationPeriod } from "../setup-types";
import { actorDepartmentId } from "./actor-department";
import { createCommand, finishCommand, findCommand, withCommandLease } from "./commands";
import { BankReconciliationDirectusError, directusCreate, directusDelete, directusItem, directusItems, directusUpdate } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { getPeriod } from "./periods";
import { dateOnly, flag, numberValue, positiveId, text } from "./state";
import { manilaNow } from "../../server/time";

interface PeriodSourceRow {
  id?: unknown;
  bank_id?: unknown;
  company_id?: unknown;
  currency?: unknown;
  period_end?: unknown;
  statement_opening?: unknown;
  statement_ending?: unknown;
  status?: unknown;
  version?: unknown;
  previous_period_id?: unknown;
  updated_by?: unknown;
  updated_at?: unknown;
  ledger_before_adjustments?: unknown;
  ledger_feed_opening?: unknown;
  ledger_feed_expected_lines?: unknown;
  ledger_as_of?: unknown;
  ledger_signature?: unknown;
}

interface BankRow {
  bank_id?: unknown;
  is_active?: unknown;
  account_status?: unknown;
  company_id?: unknown;
  currency?: unknown;
}

interface CompanyRow {
  company_id?: unknown;
}

interface JournalRow {
  id?: unknown;
  company_id?: unknown;
  currency?: unknown;
  posting_date?: unknown;
  lifecycle?: unknown;
  gl_status?: unknown;
}

export interface PeriodSaveDraft {
  version?: unknown;
  bankId?: unknown;
  companyId?: unknown;
  currency?: unknown;
  periodEnd?: unknown;
  statementOpening?: unknown;
  statementEnding?: unknown;
}

export interface PeriodCreateDraft {
  bankId?: unknown;
  companyId?: unknown;
  currency?: unknown;
  periodEnd?: unknown;
  statementOpening?: unknown;
  statementEnding?: unknown;
}

const PERIOD_SOURCE_FIELDS = [
  "id", "bank_id", "company_id", "currency", "period_end", "statement_opening", "statement_ending",
  "status", "version", "previous_period_id", "updated_by", "updated_at",
  "ledger_before_adjustments", "ledger_feed_opening", "ledger_feed_expected_lines",
  "ledger_as_of", "ledger_signature"
].join(",");

function fieldError(field: string, message: string) {
  return new BankReconciliationRequestError(400, message, { [field]: message });
}

function editable(period: PeriodSourceRow, version: unknown) {
  if (text(period.status) !== "OPEN") {
    throw new BankReconciliationRequestError(409, "This reconciliation period is closed.");
  }
  if (version === null || version === undefined || Number(version) !== numberValue(period.version)) {
    throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
  }
}

function setupAmount(value: unknown, field: "statementOpening" | "statementEnding"): string | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) {
    if (/^-?\d+\.\d{3,}$/.test(raw)) throw fieldError(field, "Use at most two decimal places.");
    throw fieldError(field, "Enter a valid amount.");
  }
  if (raw.replace(/[-.]/g, "").replace(/^0+/, "").length > 18) throw fieldError(field, "Amount is too large.");
  return raw;
}

function normalizedAmount(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().replaceAll(",", "");
  if (!raw) return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) return raw;
  const negative = raw.startsWith("-");
  const [whole, fraction = ""] = raw.replace(/^-/, "").split(".");
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  const signed = negative ? -cents : cents;
  const sign = signed < 0n ? "-" : "";
  const magnitude = signed < 0n ? -signed : signed;
  return `${sign}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, "0")}`;
}

function setupDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) throw fieldError("periodEnd", "Enter a valid date.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    throw fieldError("periodEnd", "Enter a valid date.");
  }
  return raw;
}

function nextMonthRange(previousEnd: string): { first: string; last: string } {
  const date = new Date(`${previousEnd}T00:00:00Z`);
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  return { first: first.toISOString().slice(0, 10), last: last.toISOString().slice(0, 10) };
}

function setupRequestId(periodId: number, version: unknown, draft: PeriodSaveDraft): string {
  const key = [
    periodId, version, draft.bankId, draft.companyId, draft.currency,
    draft.periodEnd, draft.statementOpening, draft.statementEnding
  ].map(value => value === null || value === undefined ? "" : String(value)).join("|");
  return createHash("sha256").update(key).digest("hex").slice(0, 36);
}

function createRequestId(draft: PeriodCreateDraft): string {
  const key = [
    "create", draft.bankId, draft.companyId, draft.currency,
    draft.periodEnd, draft.statementOpening, draft.statementEnding
  ].map(value => value === null || value === undefined ? "" : String(value)).join("|");
  return createHash("sha256").update(key).digest("hex").slice(0, 36);
}

async function periodSource(id: number, signal?: AbortSignal): Promise<PeriodSourceRow> {
  const period = await directusItem<PeriodSourceRow>("bank_reconciliation_periods", id, {
    fields: PERIOD_SOURCE_FIELDS,
    signal
  });
  if (!period) throw new BankReconciliationRequestError(404, "Period not found.");
  return period;
}

export async function createPeriod(
  draft: PeriodCreateDraft,
  actorId: number,
  signal?: AbortSignal
): Promise<ReconciliationPeriod> {
  if (!draft || typeof draft !== "object") {
    throw new BankReconciliationRequestError(400, "Enter the period setup.");
  }
  const bankId = draft.bankId === null || draft.bankId === undefined || draft.bankId === ""
    ? null
    : Number(draft.bankId);
  if (bankId === null || !Number.isSafeInteger(bankId) || bankId <= 0) {
    throw fieldError("bankId", "Select a bank account.");
  }

  const requestId = createRequestId(draft);
  const existing = await findCommand(requestId);
  if (existing) {
    if (existing.status === "SUCCEEDED") return existing.response as ReconciliationPeriod;
    if (existing.status === "RUNNING") {
      throw new BankReconciliationRequestError(409, "A Bank Reconciliation period creation is already running for this request.");
    }
    throw new BankReconciliationRequestError(
      409,
      existing.error || "The previous Bank Reconciliation period creation failed. Retry with a new request."
    );
  }

  const bank = await directusItem<BankRow>("bank_accounts", bankId, {
    fields: "bank_id,is_active,account_status,company_id,currency",
    signal
  });
  if (!bank) throw new BankReconciliationRequestError(404, "Bank account not found.");
  if (!flag(bank.is_active) || text(bank.account_status) !== "ACTIVE") {
    throw fieldError("bankId", "Select an active bank account.");
  }

  const companyId = draft.companyId === null || draft.companyId === undefined || draft.companyId === ""
    ? null
    : Number(draft.companyId);
  if (companyId !== null && (!Number.isSafeInteger(companyId) || companyId <= 0)) {
    throw fieldError("companyId", "Choose an existing company.");
  }
  if (companyId !== null) {
    const companies = await directusItems<CompanyRow>("company_list", {
      "filter[company_id][_eq]": String(companyId),
      fields: "company_id",
      limit: "1"
    }, { signal });
    if (!companies[0]) throw fieldError("companyId", "Choose an existing company.");
  }
  if (bank.company_id !== null && bank.company_id !== undefined && Number(bank.company_id) !== companyId) {
    throw fieldError("companyId", "The selected bank belongs to a different company.");
  }

  const currency = text(bank.currency);
  if (!currency) throw fieldError("currency", "Configure the bank currency first.");
  if (currency !== text(draft.currency)) throw fieldError("currency", "Currency must match the selected bank.");

  const statementOpening = setupAmount(draft.statementOpening, "statementOpening");
  const statementEnding = setupAmount(draft.statementEnding, "statementEnding");
  const periodEnd = setupDate(draft.periodEnd);
  const departmentId = await actorDepartmentId(actorId, signal);

  const [openPeriods, closedPeriods] = await Promise.all([
    directusItems<{ id?: unknown }>("bank_reconciliation_periods", {
      "filter[bank_id][_eq]": String(bankId),
      "filter[status][_eq]": "OPEN",
      fields: "id",
      limit: "1"
    }, { signal }),
    directusItems<{ id?: unknown }>("bank_reconciliation_periods", {
      "filter[bank_id][_eq]": String(bankId),
      "filter[status][_eq]": "CLOSED",
      fields: "id",
      limit: "1"
    }, { signal })
  ]);
  if (openPeriods.length > 0) {
    throw new BankReconciliationRequestError(409, "This bank already has an open period. Open the existing period.");
  }
  if (closedPeriods.length > 0) {
    throw new BankReconciliationRequestError(409, "Start the next period from the latest closed reconciliation.");
  }

  const command = await createCommand({
    periodId: 0,
    requestId,
    action: "PERIOD_CREATE",
    payload: draft
  });
  const now = manilaNow();
  let periodId: number | null = null;
  let audited = false;
  try {
    let created: Record<string, unknown>;
    try {
      created = await directusCreate<Record<string, unknown>>("bank_reconciliation_periods", {
        bank_id: bankId,
        company_id: companyId,
        department_id: departmentId,
        currency,
        period_end: periodEnd,
        statement_opening: statementOpening,
        statement_ending: statementEnding,
        status: "OPEN",
        created_by: actorId,
        created_at: now,
        updated_by: actorId,
        updated_at: now,
        active_command_id: command.id,
        active_command_at: now
      }, { signal });
    } catch (error) {
      if (error instanceof BankReconciliationDirectusError && /duplicate|uq_bank_rec_/i.test(error.message)) {
        if (/uq_bank_rec_open/i.test(error.message)) {
          throw new BankReconciliationRequestError(409, "This bank already has an open period. Open the existing period.");
        }
        if (/uq_bank_rec_month/i.test(error.message)) {
          throw new BankReconciliationRequestError(409, "A reconciliation period already exists for this month.");
        }
        throw new BankReconciliationRequestError(409, "A reconciliation period already exists for this bank.");
      }
      throw error;
    }

    periodId = positiveId(created.id);
    if (!periodId) {
      throw new BankReconciliationDirectusError("Directus did not return the created period.", 503, "bank_reconciliation_periods");
    }
    await directusUpdate(
      "bank_reconciliation_commands",
      { id: { _eq: command.id } },
      { period_id: periodId },
      { signal }
    );
    await directusCreate("bank_reconciliation_audit_events", {
      period_id: periodId,
      bank_id: bankId,
      actor_id: actorId,
      action: "PERIOD_CREATED",
      occurred_at: now,
      before_data: null,
      after_data: {
        bank: bankId,
        company: companyId,
        departmentId,
        currency,
        end: periodEnd,
        opening: statementOpening,
        ending: statementEnding,
        actor: actorId,
        at: now
      }
    }, { signal });
    audited = true;

    const result = await getPeriod(periodId, null, signal);
    await finishCommand({ ...command, period_id: periodId }, "SUCCEEDED", result);
    return result;
  } catch (error) {
    if (periodId !== null && !audited) {
      await directusDelete("bank_reconciliation_periods", periodId, { signal }).catch(() => undefined);
    }
    await finishCommand(
      { ...command, period_id: periodId ?? 0 },
      "FAILED",
      null,
      error instanceof Error ? error.message : "Period creation failed."
    ).catch(() => undefined);
    throw error;
  }
}

export async function savePeriod(
  id: number,
  draft: PeriodSaveDraft,
  actorId: number,
  signal?: AbortSignal
): Promise<ReconciliationPeriod> {
  if (!draft || typeof draft !== "object") {
    throw new BankReconciliationRequestError(400, "Enter the period setup.");
  }
  const requestId = setupRequestId(id, draft.version, draft);
  return withCommandLease({
    periodId: id,
    requestId,
    action: "SETUP_SAVE",
    payload: draft
  }, async () => {
    const current = await periodSource(id, signal);
    editable(current, draft.version);
    if (Number(draft.bankId) !== Number(current.bank_id)) {
      throw fieldError("bankId", "Switch bank accounts to open a separate period.");
    }

    const bank = await directusItem<BankRow>("bank_accounts", Number(draft.bankId), {
      fields: "bank_id,is_active,account_status,company_id,currency",
      signal
    });
    if (!bank) throw new BankReconciliationRequestError(404, "Bank account not found.");
    if (!flag(bank.is_active) || text(bank.account_status) !== "ACTIVE") {
      throw fieldError("bankId", "Select an active bank account.");
    }

    const companyId = draft.companyId === null || draft.companyId === undefined || draft.companyId === ""
      ? null
      : Number(draft.companyId);
    if (companyId !== null && (!Number.isSafeInteger(companyId) || companyId <= 0)) {
      throw fieldError("companyId", "Choose an existing company.");
    }
    if (companyId !== null) {
      const companies = await directusItems<CompanyRow>("company_list", {
        "filter[company_id][_eq]": String(companyId),
        fields: "company_id",
        limit: "1"
      }, { signal });
      if (!companies[0]) throw fieldError("companyId", "Choose an existing company.");
    }
    if (bank.company_id !== null && bank.company_id !== undefined && Number(bank.company_id) !== companyId) {
      throw fieldError("companyId", "The selected bank belongs to a different company.");
    }

    const currency = text(bank.currency);
    if (!currency) throw fieldError("currency", "Configure the bank currency first.");
    if (currency !== text(draft.currency)) throw fieldError("currency", "Currency must match the selected bank.");

    const statementOpening = setupAmount(draft.statementOpening, "statementOpening");
    const statementEnding = setupAmount(draft.statementEnding, "statementEnding");
    const periodEnd = setupDate(draft.periodEnd);
    const previousId = positiveId(current.previous_period_id);
    if (previousId !== null) {
      const previous = await directusItem<{ period_end?: unknown; statement_ending?: unknown }>("bank_reconciliation_periods", previousId, {
        fields: "id,period_end,statement_ending",
        signal
      });
      if (periodEnd !== null) {
        const previousEnd = dateOnly(previous?.period_end);
        if (previousEnd) {
          const range = nextMonthRange(previousEnd);
          if (periodEnd < range.first || periodEnd > range.last) {
            throw fieldError("periodEnd", `Choose a date in the following month: ${range.first.slice(0, 7)}.`);
          }
        }
      }
      const previousEnding = normalizedAmount(previous?.statement_ending);
      if (normalizedAmount(statementOpening) !== previousEnding) {
        throw fieldError("statementOpening", previousEnding === null
          ? "Statement opening balance must be empty because the previous period has no ending balance."
          : `Statement opening balance must equal the previous period ending balance (${previousEnding}).`);
      }
    }

    const journals = await directusItems<JournalRow>("bank_reconciliation_journals", {
      "filter[period_id][_eq]": String(id),
      fields: "id,company_id,currency,posting_date,lifecycle,gl_status",
      limit: "-1"
    }, { signal });
    const companyChanged = (current.company_id === null ? null : Number(current.company_id)) !== companyId;
    const currencyChanged = text(current.currency) !== currency;
    const periodEndChanged = dateOnly(current.period_end) !== periodEnd;
    if (journals.length > 0) {
      if (companyChanged || currencyChanged) {
        throw new BankReconciliationRequestError(409, "Numbered journals retain their company and currency.");
      }
      if (periodEndChanged) {
        const pending = journals.some(journal =>
          text(journal.lifecycle) === "ACTIVE" && ["PENDING", "EXPORTED"].includes(text(journal.gl_status))
        );
        if (pending) {
          throw new BankReconciliationRequestError(409, "Resolve the pending or exported journals before changing the period end.");
        }
        const postedDates = journals
          .filter(journal => text(journal.gl_status) === "POSTED")
          .map(journal => dateOnly(journal.posting_date))
          .filter((value): value is string => value !== null);
        if (postedDates.length > 0) {
          const first = postedDates.reduce((left, right) => left < right ? left : right);
          const last = postedDates.reduce((left, right) => left > right ? left : right);
          if (periodEnd === null || first < `${periodEnd.slice(0, 7)}-01` || last > periodEnd) {
            throw new BankReconciliationRequestError(409, "The period must include every confirmed journal date.");
          }
        }
      }
    }

    const cutoff = companyChanged || periodEndChanged;
    const now = manilaNow();
    const payload: Record<string, unknown> = {
      company_id: companyId,
      currency,
      period_end: periodEnd,
      statement_opening: statementOpening,
      statement_ending: statementEnding,
      version: numberValue(current.version) + 1,
      updated_by: actorId,
      updated_at: now
    };
    if (cutoff) {
      payload.ledger_before_adjustments = null;
      payload.ledger_feed_opening = null;
      payload.ledger_feed_expected_lines = null;
      payload.ledger_as_of = null;
      payload.ledger_signature = null;
    }

    const updated = await directusUpdate(
      "bank_reconciliation_periods",
      {
        id: { _eq: id },
        version: { _eq: numberValue(current.version) },
        status: { _eq: "OPEN" }
      },
      payload,
      { signal }
    );
    if (updated.length === 0) {
      throw new BankReconciliationRequestError(409, "The period changed. Reload it before saving.");
    }

    try {
      await directusCreate("bank_reconciliation_audit_events", {
        period_id: id,
        bank_id: Number(current.bank_id),
        actor_id: actorId,
        action: "SETUP_CHANGED",
        occurred_at: now,
        before_data: {
          company_id: current.company_id ?? null,
          period_end: dateOnly(current.period_end),
          currency: text(current.currency),
          statement_opening: current.statement_opening ?? null,
          statement_ending: current.statement_ending ?? null
        },
        after_data: {
          id,
          bank: Number(current.bank_id),
          company: companyId,
          currency,
          end: periodEnd,
          opening: statementOpening,
          ending: statementEnding,
          actor: actorId,
          at: now
        }
      }, { signal });
    } catch (error) {
      const restore: Record<string, unknown> = {
        company_id: current.company_id ?? null,
        currency: current.currency ?? null,
        period_end: current.period_end ?? null,
        statement_opening: current.statement_opening ?? null,
        statement_ending: current.statement_ending ?? null,
        version: numberValue(current.version),
        updated_by: current.updated_by ?? null,
        updated_at: current.updated_at ?? null
      };
      if (cutoff) {
        restore.ledger_before_adjustments = current.ledger_before_adjustments ?? null;
        restore.ledger_feed_opening = current.ledger_feed_opening ?? null;
        restore.ledger_feed_expected_lines = current.ledger_feed_expected_lines ?? null;
        restore.ledger_as_of = current.ledger_as_of ?? null;
        restore.ledger_signature = current.ledger_signature ?? null;
      }
      await directusUpdate(
        "bank_reconciliation_periods",
        { id: { _eq: id } },
        restore,
        { signal }
      ).catch(() => undefined);
      throw error;
    }

    return getPeriod(id, null, signal);
  });
}
