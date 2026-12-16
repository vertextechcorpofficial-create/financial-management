import { phtStamp, phtToday } from "../pht";
import { LIABILITY_MAPPING_KEYS, RECONCILIATION_TOLERANCE } from "../constants";
import type {
  CashAccountMovementRow,
  CashMovementTotals,
  ReconciliationResult,
  ReconciliationRow,
  RollForward,
  RollForwardLine,
  RollForwardMatrixRow,
  SubLedgerLoanRow,
  SubLedgerTotals,
} from "../types";
import { asString, createItem, getItem, listItems, updateItem } from "./directus";
import { LoanConflictError, LoanNotFoundError, LoanValidationError } from "./errors";

/** DECIMAL columns arrive as strings; arithmetic on a string yields NaN, and Directus then
 *  rejects the NaN as a null on a NOT NULL column. Coerce at the boundary, once. */
function num(value: unknown): number {
  return Number(value ?? 0);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function num2(value: number): string {
  return round2(value).toFixed(2);
}

type RawEntry = {
  id: number;
  entry_date: string;
  entry_type: string;
  status: string;
  loan_id: number | null;
};

type RawLine = {
  entry_id: number;
  coa_id: number;
  debit: string | number | null;
  credit: string | number | null;
};

type RawPayment = {
  id: number;
  payment_date: string;
  amount: string | number | null;
  status: string;
  kind: string;
  journal_entry_id: number | null;
};

type RawLock = {
  locked_through: string;
  note: string | null;
  reopened_at: string | null;
};

type RawLoan = {
  id: number;
  loan_no: string;
  lender_name: string;
  lender_type: string;
  status: string;
  release_date: string | null;
  schedule_version: number;
  advance_balance: string | number | null;
};

type RawSchedule = {
  loan_id: number;
  payment_due_date: string;
  principal: string | number | null;
  paid_principal: string | number | null;
  interest: string | number | null;
  paid_interest: string | number | null;
};

type RawPaymentAccount = {
  id: number;
  name: string;
  kind: string | null;
  coa_id: number | null;
};

const APPROVED_STATUSES = ["CURRENT", "OVERDUE", "PAID_OFF", "PREPAID"] as const;

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function daysBetweenIso(from: string, to: string): number {
  const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / 86_400_000);
}

/** Entry types that move the liability accounts upward (they add to what we owe). */
const UPWARD_TYPES = new Set(["RELEASE"]);
/** Entry types that accrue interest or amortize costs onto the liability. */
const ACCRUAL_TYPES = new Set(["INTEREST_ACCRUAL", "MONTH_END_ACCRUAL", "MONTH_END_REVERSAL"]);

export type LiabilityAccount = { key: string; coaId: number; title: string | null };

/**
 * The GL accounts the ledger side is built from. `loan_gl_mapping` is the only source — a page
 * that hard-coded 9030 would keep reconciling after somebody re-pointed the mapping.
 */
export async function loadLiabilityAccounts(): Promise<LiabilityAccount[]> {
  const { rows } = await listItems<{ mapping_key: string; coa_id: number }>("loan_gl_mapping", {
    fields: ["mapping_key", "coa_id"],
    filter: { mapping_key: { _in: [...LIABILITY_MAPPING_KEYS] } },
    limit: 50,
  });
  const byKey = new Map(rows.map((row) => [row.mapping_key, Number(row.coa_id)]));
  const missing = LIABILITY_MAPPING_KEYS.filter((key) => !byKey.has(key));
  if (missing.length > 0) {
    throw new LoanConflictError(
      `${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} no GL account in Loan Settings, so the ledger balance cannot be derived. Set the mapping first.`,
    );
  }
  const coaIds = LIABILITY_MAPPING_KEYS.map((key) => byKey.get(key) as number);
  const { rows: accounts } = await listItems<{ coa_id: number; account_title: string }>("chart_of_accounts", {
    fields: ["coa_id", "account_title"],
    filter: { coa_id: { _in: coaIds } },
    limit: 50,
  });
  const titleById = new Map(accounts.map((row) => [Number(row.coa_id), asString(row.account_title)]));

  return LIABILITY_MAPPING_KEYS.map((key) => {
    const coaId = byKey.get(key) as number;
    const title = titleById.get(coaId) ?? "";
    return { key, coaId, title: title === "" ? null : title };
  });
}

/** The newest lock row that has not been reopened. A reopened row is history, not a lock. */
export async function currentLock(): Promise<RawLock | null> {
  const { rows } = await listItems<RawLock>("loan_period_lock", {
    fields: ["locked_through", "note", "reopened_at"],
    sort: "-locked_through",
    limit: 20,
  });
  return rows.find((row) => !row.reopened_at) ?? null;
}

async function loadEntriesThrough(asOf: string): Promise<RawEntry[]> {
  // Include REVERSED originals alongside their POSTED reversal entries so pairs net to zero.
  const { rows } = await listItems<RawEntry>("loan_journal_entry", {
    fields: ["id", "entry_date", "entry_type", "status", "loan_id"],
    filter: { _and: [{ entry_date: { _lte: asOf } }, { status: { _in: ["POSTED", "REVERSED"] } }] },
    sort: "entry_date,id",
    limit: 5000,
  });
  return rows;
}

/** `loan_journal_line` has no date of its own; the entry carries it. Fetched in chunks because
 *  `_in` with a thousand ids is a URL the instance refuses. */
async function loadLines(entryIds: number[], coaIds: number[]): Promise<RawLine[]> {
  if (entryIds.length === 0) return [];
  const out: RawLine[] = [];
  for (let index = 0; index < entryIds.length; index += 120) {
    const chunk = entryIds.slice(index, index + 120);
    const { rows } = await listItems<RawLine>("loan_journal_line", {
      fields: ["entry_id", "coa_id", "debit", "credit"],
      filter: { _and: [{ entry_id: { _in: chunk } }, { coa_id: { _in: coaIds } }] },
      limit: 5000,
    });
    out.push(...rows);
  }
  return out;
}

/** Credit-positive: a liability grows when it is credited. */
function netCredit(lines: RawLine[]): number {
  return lines.reduce((sum, line) => sum + num(line.credit) - num(line.debit), 0);
}

async function loadPayments(periodStart: string, periodEnd: string): Promise<RawPayment[]> {
  const { rows } = await listItems<RawPayment>("loan_payment", {
    fields: ["id", "payment_date", "amount", "status", "kind", "journal_entry_id"],
    filter: {
      _and: [
        { payment_date: { _gte: periodStart } },
        { payment_date: { _lte: periodEnd } },
        { status: { _eq: "POSTED" } },
      ],
    },
    sort: "payment_date,id",
    limit: 2000,
  });
  return rows;
}

function sum(rows: { amount: number }[]): number {
  return rows.reduce((total, row) => total + row.amount, 0);
}

/**
 * Builds the period roll-forward and ties it to the ledger.
 *
 * The reduction buckets come from documents (`loan_payment` rows), the additions from journal
 * entries by type, and the ledger side from every posted line on the mapped liability accounts —
 * including entry types this module does not classify, so an unclassified posting surfaces as a
 * difference instead of being silently absorbed.
 */
export async function buildRollForward(input: {
  periodStart: string;
  periodEnd: string;
}): Promise<RollForward> {
  const { periodStart, periodEnd } = input;
  const today = phtToday();
  if (periodEnd > today) {
    throw new LoanValidationError("Period end cannot be in the future.", {
      periodEnd: [`Select a date on or before ${today}.`],
    });
  }
  if (periodStart > periodEnd) {
    throw new LoanValidationError("Period end must be on or after period start.", {
      periodEnd: ["End date must be on or after start date."],
    });
  }
  const { lockedPeriodStart } = await nextReconciliationBounds();
  if (lockedPeriodStart && periodStart !== lockedPeriodStart) {
    throw new LoanValidationError(
      `Period must start on ${lockedPeriodStart} (day after last reconciliation).`,
      { periodStart: [`Must start on ${lockedPeriodStart}.`] },
    );
  }

  const accounts = await loadLiabilityAccounts();
  const coaIds = accounts.map((account) => account.coaId);
  const [entries, lock] = await Promise.all([loadEntriesThrough(periodEnd), currentLock()]);
  const lines = await loadLines(
    entries.map((entry) => entry.id),
    coaIds,
  );

  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const openingLines: RawLine[] = [];
  const periodLines: RawLine[] = [];
  const linesByType = new Map<string, RawLine[]>();

  for (const line of lines) {
    const entry = entryById.get(line.entry_id);
    if (!entry) continue;
    if (entry.entry_date < periodStart) {
      openingLines.push(line);
      continue;
    }
    periodLines.push(line);
    const bucket = linesByType.get(entry.entry_type) ?? [];
    bucket.push(line);
    linesByType.set(entry.entry_type, bucket);
  }

  const openingBalance = round2(netCredit(openingLines));
  const ledgerClosing = round2(openingBalance + netCredit(periodLines));

  const payments = await loadPayments(periodStart, periodEnd);
  const paymentRows = payments.filter((payment) => {
    const entry = payment.journal_entry_id ? entryById.get(payment.journal_entry_id) : null;
    // A prepayment, payoff or restructure is counted in its own bucket from the entry side, so the
    // cash that settled it must not be counted again as an ordinary payment.
    if (!entry) return true;
    return entry.entry_type === "PAYMENT" || entry.entry_type === "CHECK_ENCASHMENT";
  });
  const paymentTotal = round2(sum(paymentRows.map((row) => ({ amount: num(row.amount) }))));

  const newLoansLines = [...UPWARD_TYPES].flatMap((type) => linesByType.get(type) ?? []);
  const accrualLines = [...ACCRUAL_TYPES].flatMap((type) => linesByType.get(type) ?? []);
  const prepaymentLines = linesByType.get("PREPAYMENT") ?? [];
  const restructureLines = linesByType.get("RESTRUCTURE") ?? [];
  const payoffLines = linesByType.get("PAYOFF") ?? [];

  const newLoans = round2(netCredit(newLoansLines));
  const interestAmortization = round2(netCredit(accrualLines));
  const partialPrepayments = round2(-netCredit(prepaymentLines));
  const restructures = round2(-netCredit(restructureLines));
  const payoffs = round2(-netCredit(payoffLines));

  const closingBalance = round2(
    openingBalance + newLoans + interestAmortization - paymentTotal - partialPrepayments - restructures - payoffs,
  );
  const difference = round2(closingBalance - ledgerClosing);
  const result: ReconciliationResult =
    Math.abs(difference) < RECONCILIATION_TOLERANCE ? "RECONCILED" : "DIFFERENCE";

  const peso = (value: number) =>
    new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);

  const sentence =
    result === "RECONCILED"
      ? `Closing balance (${peso(closingBalance)}) matches the general ledger.`
      : `Closing balance (${peso(closingBalance)}) differs from the general ledger (${peso(ledgerClosing)}) by ${peso(difference)}.`;

  const notes: string[] = [];
  const hasRelease = entries.some(
    (entry) => entry.entry_type === "RELEASE" && entry.entry_date <= periodEnd,
  );
  if (!hasRelease) {
    notes.push("No loan release entries posted yet.");
  }
  const unclassified = periodLines.filter((line) => {
    const entry = entryById.get(line.entry_id);
    if (!entry) return false;
    return !(
      UPWARD_TYPES.has(entry.entry_type) ||
      ACCRUAL_TYPES.has(entry.entry_type) ||
      ["PREPAYMENT", "RESTRUCTURE", "PAYOFF", "PAYMENT", "CHECK_ENCASHMENT"].includes(entry.entry_type)
    );
  });
  if (unclassified.length > 0) {
    const types = new Set(
      unclassified.map((line) => entryById.get(line.entry_id)?.entry_type).filter(Boolean) as string[],
    );
    notes.push(
      `Unclassified entry types (${[...types].join(", ")}) posted to liability accounts are included in the variance.`,
    );
  }
  const unjournalised = paymentRows.filter((payment) => !payment.journal_entry_id);
  if (unjournalised.length > 0) {
    notes.push(
      `${unjournalised.length} payment${unjournalised.length === 1 ? " has" : "s have"} no journal entry (${peso(sum(unjournalised.map((row) => ({ amount: num(row.amount) }))))}).`,
    );
  }

  const linesOut: RollForwardLine[] = [
    { key: "opening", label: "Opening balance", amount: openingBalance, count: openingLines.length },
    { key: "newLoans", label: "New loans released", amount: newLoans, count: newLoansLines.length },
    {
      key: "interest",
      label: "Interest and amortization",
      amount: interestAmortization,
      count: accrualLines.length,
    },
    { key: "payments", label: "Payments", amount: -paymentTotal, count: paymentRows.length },
    {
      key: "prepayments",
      label: "Partial prepayments",
      amount: -partialPrepayments,
      count: prepaymentLines.length,
    },
    { key: "restructures", label: "Restructures", amount: -restructures, count: restructureLines.length },
    { key: "payoffs", label: "Payoffs", amount: -payoffs, count: payoffLines.length },
    { key: "closing", label: "Closing balance", amount: closingBalance, count: periodLines.length },
  ];

  const lockedThrough = lock?.locked_through ?? null;

  // --- Pre-reconciliation datasets: Sub-ledger, 5-column Roll-Forward Matrix, and Cash Movements ---
  const [advanceMapRows, approvedLoanRes, paymentAccountRes] = await Promise.all([
    listItems<{ mapping_key: string; coa_id: number }>("loan_gl_mapping", {
      fields: ["mapping_key", "coa_id"],
      filter: { mapping_key: { _eq: "ADVANCE_TO_LENDER" } },
      limit: 5,
    }).catch(() => ({ rows: [] as { mapping_key: string; coa_id: number }[] })),
    listItems<RawLoan>("loan", {
      fields: ["id", "loan_no", "lender_name", "lender_type", "status", "release_date", "schedule_version", "advance_balance"],
      filter: { status: { _in: [...APPROVED_STATUSES] } },
      sort: "loan_no",
      limit: 500,
    }),
    listItems<RawPaymentAccount>("loan_payment_account", {
      fields: ["id", "name", "kind", "coa_id"],
      sort: "sort,name",
      limit: 200,
    }).catch(() => ({ rows: [] as RawPaymentAccount[] })),
  ]);

  const advanceCoaId = advanceMapRows.rows[0] ? Number(advanceMapRows.rows[0].coa_id) : null;
  const principalCoaId = accounts.find((a) => a.key === "LOAN_PRINCIPAL")?.coaId ?? -1;
  const accruedCoaId = accounts.find((a) => a.key === "ACCRUED_INTEREST")?.coaId ?? -1;
  const unamortizedCoaId = accounts.find((a) => a.key === "UNAMORTIZED_COSTS")?.coaId ?? -1;

  const paymentAccounts = paymentAccountRes.rows.filter((a) => a.coa_id != null && Number(a.coa_id) > 0);
  const extraCoaIds = [
    ...new Set([
      ...(advanceCoaId ? [advanceCoaId] : []),
      ...paymentAccounts.map((a) => Number(a.coa_id)),
    ]),
  ].filter((id) => !coaIds.includes(id));

  const extraLines = extraCoaIds.length > 0 ? await loadLines(entries.map((e) => e.id), extraCoaIds) : [];
  const allLines = [...lines, ...extraLines];

  // Approved loans active on or before periodEnd
  const approvedLoans = approvedLoanRes.rows.filter(
    (loan) => !loan.release_date || loan.release_date.slice(0, 10) <= periodEnd,
  );

  // Load schedules for approved loans to compute current portion (due <= periodEnd + 12m) & days overdue
  const byVersion = new Map<number, number[]>();
  for (const loan of approvedLoans) {
    const v = Number(loan.schedule_version) || 1;
    byVersion.set(v, [...(byVersion.get(v) ?? []), loan.id]);
  }
  const schedulesByLoan = new Map<number, RawSchedule[]>();
  for (const [version, ids] of byVersion) {
    const { rows: schedRows } = await listItems<RawSchedule>("loan_schedule", {
      fields: ["loan_id", "payment_due_date", "principal", "paid_principal", "interest", "paid_interest"],
      filter: { _and: [{ loan_id: { _in: ids } }, { version: { _eq: version } }] },
      sort: "period_no",
      limit: Math.min(5000, Math.max(400, ids.length * 400)),
    });
    for (const s of schedRows) {
      const lid = Number(s.loan_id);
      schedulesByLoan.set(lid, [...(schedulesByLoan.get(lid) ?? []), s]);
    }
  }

  // Group all posted lines through periodEnd by loan_id for sub-ledger balances
  const linesByLoan = new Map<number, RawLine[]>();
  for (const line of allLines) {
    const entry = entryById.get(line.entry_id);
    if (!entry || entry.loan_id == null) continue;
    const lid = Number(entry.loan_id);
    linesByLoan.set(lid, [...(linesByLoan.get(lid) ?? []), line]);
  }

  const netCreditForCoa = (list: RawLine[], coaId: number) =>
    round2(list.filter((l) => Number(l.coa_id) === coaId).reduce((acc, l) => acc + num(l.credit) - num(l.debit), 0));
  const netDebitForCoa = (list: RawLine[], coaId: number) =>
    round2(list.filter((l) => Number(l.coa_id) === coaId).reduce((acc, l) => acc + num(l.debit) - num(l.credit), 0));

  const cutoff12m = addMonthsIso(periodEnd, 12);
  const subLedger: SubLedgerLoanRow[] = approvedLoans.map((loan) => {
    const loanLines = linesByLoan.get(loan.id) ?? [];
    const principalPayable = netCreditForCoa(loanLines, principalCoaId);
    const accruedInterest = netCreditForCoa(loanLines, accruedCoaId);
    const unamortizedCosts = netCreditForCoa(loanLines, unamortizedCoaId);
    const carryingAmount = round2(principalPayable + accruedInterest + unamortizedCosts);
    const advanceWithLender = advanceCoaId ? netDebitForCoa(loanLines, advanceCoaId) : round2(num(loan.advance_balance));

    const sched = schedulesByLoan.get(loan.id) ?? [];
    let daysOverdue = 0;
    let dueWithin12m = 0;
    for (const row of sched) {
      const prinOut = round2(num(row.principal) - num(row.paid_principal));
      const intOut = round2(num(row.interest) - num(row.paid_interest));
      const dueDate = row.payment_due_date.slice(0, 10);
      if (prinOut + intOut > 0.005 && dueDate < periodEnd) {
        daysOverdue = Math.max(daysOverdue, daysBetweenIso(dueDate, periodEnd));
      }
      if (prinOut > 0.005 && dueDate <= cutoff12m) {
        dueWithin12m = round2(dueWithin12m + prinOut);
      }
    }
    const currentPortion = principalPayable > 0 ? round2(Math.min(principalPayable, dueWithin12m)) : 0;
    const nonCurrentPortion = principalPayable > 0 ? round2(Math.max(0, principalPayable - currentPortion)) : 0;

    return {
      loanId: loan.id,
      loanNo: loan.loan_no,
      lenderName: loan.lender_name,
      lenderType: loan.lender_type,
      status: loan.status,
      daysOverdue,
      principalPayable,
      accruedInterest,
      unamortizedCosts,
      carryingAmount,
      currentPortion,
      nonCurrentPortion,
      advanceWithLender,
    };
  });

  const subLedgerTotals: SubLedgerTotals = {
    principalPayable: round2(subLedger.reduce((s, r) => s + r.principalPayable, 0)),
    accruedInterest: round2(subLedger.reduce((s, r) => s + r.accruedInterest, 0)),
    unamortizedCosts: round2(subLedger.reduce((s, r) => s + r.unamortizedCosts, 0)),
    carryingAmount: round2(subLedger.reduce((s, r) => s + r.carryingAmount, 0)),
    currentPortion: round2(subLedger.reduce((s, r) => s + r.currentPortion, 0)),
    nonCurrentPortion: round2(subLedger.reduce((s, r) => s + r.nonCurrentPortion, 0)),
    advanceWithLender: round2(subLedger.reduce((s, r) => s + r.advanceWithLender, 0)),
  };

  // Multi-column Roll-Forward Matrix (5 columns)
  const makeMatrixRow = (
    key: string,
    label: string,
    kind: RollForwardMatrixRow["kind"],
    rowLines: RawLine[],
  ): RollForwardMatrixRow => {
    const principalPayable = netCreditForCoa(rowLines, principalCoaId);
    const accruedInterest = netCreditForCoa(rowLines, accruedCoaId);
    const unamortizedCosts = netCreditForCoa(rowLines, unamortizedCoaId);
    const carryingAmount = round2(principalPayable + accruedInterest + unamortizedCosts);
    const advanceWithLender = advanceCoaId ? netDebitForCoa(rowLines, advanceCoaId) : 0;
    const entrySet = new Set(rowLines.map((l) => l.entry_id));
    return {
      key,
      label,
      kind,
      count: entrySet.size,
      principalPayable,
      accruedInterest,
      unamortizedCosts,
      carryingAmount,
      advanceWithLender,
    };
  };

  const trackedCoaSet = new Set([...coaIds, ...(advanceCoaId ? [advanceCoaId] : [])]);
  const trackedLines = allLines.filter((l) => trackedCoaSet.has(Number(l.coa_id)));
  const openingTracked = trackedLines.filter((l) => {
    const e = entryById.get(l.entry_id);
    return e && e.entry_date < periodStart;
  });
  const periodTracked = trackedLines.filter((l) => {
    const e = entryById.get(l.entry_id);
    return e && e.entry_date >= periodStart;
  });
  const periodByTypes = (types: Set<string>) =>
    periodTracked.filter((l) => {
      const e = entryById.get(l.entry_id);
      return e && types.has(e.entry_type);
    });

  const knownMatrixTypes = new Set([
    ...UPWARD_TYPES,
    ...ACCRUAL_TYPES,
    "PAYMENT",
    "CHECK_ENCASHMENT",
    "PREPAYMENT",
    "RESTRUCTURE",
    "PAYOFF",
  ]);
  const otherMatrixLines = periodTracked.filter((l) => {
    const e = entryById.get(l.entry_id);
    return e && !knownMatrixTypes.has(e.entry_type);
  });

  const matrixOpening = makeMatrixRow("opening", "Opening balances", "opening", openingTracked);
  const matrixMovements: RollForwardMatrixRow[] = [
    makeMatrixRow("newLoans", "New loans released", "movement", periodByTypes(UPWARD_TYPES)),
    makeMatrixRow("interest", "Interest expense & cost amortization", "movement", periodByTypes(ACCRUAL_TYPES)),
    makeMatrixRow("payments", "Payments to lenders", "movement", periodByTypes(new Set(["PAYMENT", "CHECK_ENCASHMENT"]))),
    makeMatrixRow("prepayments", "Partial prepayments", "movement", periodByTypes(new Set(["PREPAYMENT"]))),
    makeMatrixRow("restructures", "Restructurings", "movement", periodByTypes(new Set(["RESTRUCTURE"]))),
    makeMatrixRow("payoffs", "Early payoffs", "movement", periodByTypes(new Set(["PAYOFF"]))),
  ];
  if (otherMatrixLines.length > 0) {
    matrixMovements.push(makeMatrixRow("other", "Other postings", "movement", otherMatrixLines));
  }

  const matrixClosing = makeMatrixRow("closing", "Closing balances", "closing", trackedLines);
  const matrixSubLedger: RollForwardMatrixRow = {
    key: "subledger",
    label: "Sub-ledger ending balances",
    kind: "subledger",
    count: subLedger.length,
    principalPayable: subLedgerTotals.principalPayable,
    accruedInterest: subLedgerTotals.accruedInterest,
    unamortizedCosts: subLedgerTotals.unamortizedCosts,
    carryingAmount: subLedgerTotals.carryingAmount,
    advanceWithLender: subLedgerTotals.advanceWithLender,
  };
  const matrixVariance: RollForwardMatrixRow = {
    key: "variance",
    label: "Difference",
    kind: "variance",
    count: 0,
    principalPayable: round2(matrixClosing.principalPayable - matrixSubLedger.principalPayable),
    accruedInterest: round2(matrixClosing.accruedInterest - matrixSubLedger.accruedInterest),
    unamortizedCosts: round2(matrixClosing.unamortizedCosts - matrixSubLedger.unamortizedCosts),
    carryingAmount: round2(matrixClosing.carryingAmount - matrixSubLedger.carryingAmount),
    advanceWithLender: round2(matrixClosing.advanceWithLender - matrixSubLedger.advanceWithLender),
  };

  const matrix: RollForwardMatrixRow[] = [
    matrixOpening,
    ...matrixMovements,
    matrixClosing,
    matrixSubLedger,
    matrixVariance,
  ];

  // Cash, Bank & E-Wallet Account Movements (debit-positive inflows/outflows per account)
  const COST_TYPES = new Set(["COST_PAYMENT", "ORIGINATION_COST", "DST"]);
  const INCOME_TYPES = new Set(["PAS23_INCOME", "INVESTMENT_INCOME"]);

  const cashMovements: CashAccountMovementRow[] = paymentAccounts.map((acc) => {
    const accCoa = Number(acc.coa_id);
    const accLines = allLines.filter((l) => Number(l.coa_id) === accCoa);
    let opening = 0;
    let loanProceeds = 0;
    let costsAndDst = 0;
    let paymentsToLenders = 0;
    let partialPrepayments = 0;
    let earlyPayoffs = 0;
    let checksEncashed = 0;
    let investmentIncome = 0;
    let otherMovements = 0;

    for (const line of accLines) {
      const entry = entryById.get(line.entry_id);
      if (!entry) continue;
      const net = num(line.debit) - num(line.credit);
      if (entry.entry_date < periodStart) {
        opening += net;
        continue;
      }
      if (entry.entry_type === "RELEASE") {
        if (net >= 0) loanProceeds += net;
        else costsAndDst += net;
      } else if (COST_TYPES.has(entry.entry_type)) {
        costsAndDst += net;
      } else if (entry.entry_type === "PAYMENT") {
        paymentsToLenders += net;
      } else if (entry.entry_type === "PREPAYMENT") {
        partialPrepayments += net;
      } else if (entry.entry_type === "PAYOFF") {
        earlyPayoffs += net;
      } else if (entry.entry_type === "CHECK_ENCASHMENT") {
        checksEncashed += net;
      } else if (INCOME_TYPES.has(entry.entry_type)) {
        investmentIncome += net;
      } else {
        otherMovements += net;
      }
    }

    const closing = round2(
      opening +
        loanProceeds +
        costsAndDst +
        paymentsToLenders +
        partialPrepayments +
        earlyPayoffs +
        checksEncashed +
        investmentIncome +
        otherMovements,
    );

    return {
      accountId: acc.id,
      accountName: acc.name,
      accountType: acc.kind ?? "BANK",
      coaId: accCoa,
      opening: round2(opening),
      loanProceeds: round2(loanProceeds),
      costsAndDst: round2(costsAndDst),
      paymentsToLenders: round2(paymentsToLenders),
      partialPrepayments: round2(partialPrepayments),
      earlyPayoffs: round2(earlyPayoffs),
      checksEncashed: round2(checksEncashed),
      investmentIncome: round2(investmentIncome),
      otherMovements: round2(otherMovements),
      closing,
    };
  });

  const cashMovementTotals: CashMovementTotals = {
    opening: round2(cashMovements.reduce((s, r) => s + r.opening, 0)),
    loanProceeds: round2(cashMovements.reduce((s, r) => s + r.loanProceeds, 0)),
    costsAndDst: round2(cashMovements.reduce((s, r) => s + r.costsAndDst, 0)),
    paymentsToLenders: round2(cashMovements.reduce((s, r) => s + r.paymentsToLenders, 0)),
    partialPrepayments: round2(cashMovements.reduce((s, r) => s + r.partialPrepayments, 0)),
    earlyPayoffs: round2(cashMovements.reduce((s, r) => s + r.earlyPayoffs, 0)),
    checksEncashed: round2(cashMovements.reduce((s, r) => s + r.checksEncashed, 0)),
    investmentIncome: round2(cashMovements.reduce((s, r) => s + r.investmentIncome, 0)),
    otherMovements: round2(cashMovements.reduce((s, r) => s + r.otherMovements, 0)),
    closing: round2(cashMovements.reduce((s, r) => s + r.closing, 0)),
  };

  return {
    periodStart,
    periodEnd,
    openingBalance,
    newLoans,
    interestAmortization,
    payments: paymentTotal,
    partialPrepayments,
    restructures,
    payoffs,
    closingBalance,
    ledgerClosing,
    difference,
    result,
    sentence,
    notes,
    lines: linesOut,
    matrix,
    subLedger,
    subLedgerTotals,
    cashMovements,
    cashMovementTotals,
    lockedThrough,
    readOnly: Boolean(lockedThrough && periodEnd <= lockedThrough),
    accounts,
  };
}

type RawReconciliation = {
  id: number;
  period_start: string;
  period_end: string;
  opening_balance: string | number;
  new_loans: string | number;
  interest_amortization: string | number;
  payments: string | number;
  partial_prepayments: string | number;
  restructures: string | number;
  payoffs: string | number;
  closing_balance: string | number;
  difference: string | number;
  result: string;
  remarks: string | null;
  signed_by: number | null;
  signed_at: string | null;
  created_at: string | null;
};

type EntryStamp = { entry_date: string; created_at: string | null };

/**
 * Which saved periods the ledger has outrun.
 *
 * A saved roll-forward is a snapshot of postings that existed when it was recorded. Posting a
 * backdated entry afterwards leaves the stored close describing a ledger that no longer exists,
 * so a stale row is flagged rather than trusted: the figures still read ₱0.00 difference against
 * the ledger balance of the day they were taken.
 */
async function stalePeriods(rows: RawReconciliation[]): Promise<Set<number>> {
  const stale = new Set<number>();
  if (rows.length === 0) return stale;
  const { rows: entries } = await listItems<EntryStamp>("loan_journal_entry", {
    fields: ["id", "entry_date", "created_at"],
    sort: "-created_at",
    limit: 2000,
  });
  for (const row of rows) {
    if (!row.created_at) continue;
    const recordedAt = Date.parse(row.created_at);
    if (Number.isNaN(recordedAt)) continue;
    const moved = entries.some((entry) => {
      if (!entry.created_at) return false;
      const postedAt = Date.parse(entry.created_at);
      if (Number.isNaN(postedAt) || postedAt <= recordedAt) return false;
      return entry.entry_date <= row.period_end;
    });
    if (moved) stale.add(row.id);
  }
  return stale;
}

function toRow(raw: RawReconciliation, names: Map<number, string>, stale: Set<number>): ReconciliationRow {
  return {
    id: raw.id,
    periodStart: raw.period_start,
    periodEnd: raw.period_end,
    openingBalance: num(raw.opening_balance),
    newLoans: num(raw.new_loans),
    interestAmortization: num(raw.interest_amortization),
    payments: num(raw.payments),
    partialPrepayments: num(raw.partial_prepayments),
    restructures: num(raw.restructures),
    payoffs: num(raw.payoffs),
    closingBalance: num(raw.closing_balance),
    difference: num(raw.difference),
    result: raw.result === "RECONCILED" ? "RECONCILED" : "DIFFERENCE",
    remarks: raw.remarks,
    signedBy: raw.signed_by,
    signedByName: raw.signed_by ? (names.get(raw.signed_by) ?? null) : null,
    signedAt: raw.signed_at,
    createdAt: raw.created_at,
    stale: stale.has(raw.id),
  };
}

const RECONCILIATION_FIELDS = [
  "id",
  "period_start",
  "period_end",
  "opening_balance",
  "new_loans",
  "interest_amortization",
  "payments",
  "partial_prepayments",
  "restructures",
  "payoffs",
  "closing_balance",
  "difference",
  "result",
  "remarks",
  "signed_by",
  "signed_at",
  "created_at",
];

/**
 * Names behind the numeric ids the tables store.
 *
 * The platform's user directory is the `user` table (`user_id`, `user_fname`, …); `/items/directus_users`
 * answers 403 on this instance, so reading it here would fail the whole sign-off. An unreadable
 * directory leaves the ids alone: a cell prints a dash with the id in its tooltip rather than a
 * number pretending to be a person.
 */
async function namesFor(ids: number[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
  if (unique.length === 0) return new Map();

  try {
    const { rows } = await listItems<Record<string, unknown>>("user", {
      fields: ["user_id", "user_fname", "user_mname", "user_lname", "user_email"],
      filter: { user_id: { _in: unique } },
      limit: unique.length,
    });
    const names = new Map<number, string>();
    for (const row of rows) {
      const id = Number(row.user_id);
      const full = [row.user_fname, row.user_mname, row.user_lname]
        .map((part) => asString(part).trim())
        .filter(Boolean)
        .join(" ");
      const label = full || asString(row.user_email).trim();
      if (Number.isInteger(id) && id > 0 && label) names.set(id, label);
    }
    return names;
  } catch {
    return new Map();
  }
}

export async function listReconciliations(input: {
  result?: "ALL" | "RECONCILED" | "DIFFERENCE";
  page?: number;
  pageSize?: number;
}): Promise<{ rows: ReconciliationRow[]; total: number; page: number; pageSize: number }> {
  const page = input.page ?? 1;
  const pageSize = input.pageSize && input.pageSize > 0 ? input.pageSize : 10;
  const filter =
    input.result && input.result !== "ALL" ? { result: { _eq: input.result } } : undefined;

  const { rows, total } = await listItems<RawReconciliation>("loan_reconciliation", {
    fields: RECONCILIATION_FIELDS,
    filter,
    sort: "-period_end,-id",
    limit: pageSize,
    page,
  });
  const names = await namesFor(rows.map((row) => Number(row.signed_by ?? 0)));
  const stale = await stalePeriods(rows);
  return { rows: rows.map((row) => toRow(row, names, stale)), total, page, pageSize };
}

export async function listAllReconciliations(): Promise<ReconciliationRow[]> {
  const { rows } = await listItems<RawReconciliation>("loan_reconciliation", {
    fields: RECONCILIATION_FIELDS,
    sort: "-period_end,-id",
    limit: 2000,
  });
  const names = await namesFor(rows.map((row) => Number(row.signed_by ?? 0)));
  const stale = await stalePeriods(rows);
  return rows.map((row) => toRow(row, names, stale));
}

/**
 * Saves the roll-forward for its period. One row per period: saving again replaces the figures,
 * so a period cannot accumulate three slightly different versions of the same month.
 */
export async function saveReconciliation(
  input: { periodStart: string; periodEnd: string; remarks?: string; closeBooks?: boolean },
  actorId: number | null,
): Promise<ReconciliationRow> {
  const rollForward = await buildRollForward(input);
  if (rollForward.readOnly) {
    throw new LoanConflictError(`Books are closed through ${rollForward.lockedThrough}.`);
  }

  const reconciled =
    rollForward.result === "RECONCILED" && Math.abs(rollForward.difference) < RECONCILIATION_TOLERANCE;
  if (input.closeBooks) {
    if (!actorId) {
      throw new LoanConflictError("Sign-in required to close books.");
    }
    if (!reconciled) {
      throw new LoanConflictError(
        `Period ending ${input.periodEnd} has a variance of ₱${rollForward.difference.toFixed(2)}. Resolve it before closing books.`,
      );
    }
  }

  const existing = await listItems<{ id: number; signed_at: string | null }>("loan_reconciliation", {
    fields: ["id", "signed_at"],
    filter: { _and: [{ period_start: { _eq: input.periodStart } }, { period_end: { _eq: input.periodEnd } }] },
    limit: 1,
  });
  const previous = existing.rows[0];
  if (previous?.signed_at) {
    throw new LoanConflictError(`Period ending ${input.periodEnd} is already finalized.`);
  }

  const now = phtStamp();
  const note = input.remarks?.trim() ? input.remarks.trim() : null;
  const payload = {
    period_start: input.periodStart,
    period_end: input.periodEnd,
    opening_balance: num2(rollForward.openingBalance),
    new_loans: num2(rollForward.newLoans),
    interest_amortization: num2(rollForward.interestAmortization),
    payments: num2(rollForward.payments),
    partial_prepayments: num2(rollForward.partialPrepayments),
    restructures: num2(rollForward.restructures),
    payoffs: num2(rollForward.payoffs),
    closing_balance: num2(rollForward.closingBalance),
    difference: num2(rollForward.difference),
    result: rollForward.result,
    remarks: note,
    ...(reconciled && actorId ? { signed_by: actorId, signed_at: now } : {}),
    updated_at: now,
    updated_by: actorId,
  };

  const saved = previous
    ? await updateItem<RawReconciliation>("loan_reconciliation", previous.id, payload)
    : await createItem<RawReconciliation>("loan_reconciliation", {
        ...payload,
        created_at: now,
        created_by: actorId,
      });

  if (input.closeBooks && actorId) {
    const lock = await currentLock();
    if (!lock || input.periodEnd > lock.locked_through) {
      await createItem("loan_period_lock", {
        locked_through: input.periodEnd,
        note: note ?? `Closed via Loan Reconciliation (${input.periodStart} to ${input.periodEnd})`,
        locked_by: actorId,
        locked_at: now,
        created_by: actorId,
      });
    }
  }

  const names = await namesFor([Number(saved.signed_by ?? 0)]);
  return toRow(saved, names, await stalePeriods([saved]));
}

/** Sign-off: the actor and the PHT wall clock, written once. Optionally closes the books through period_end. */
export async function signOffReconciliation(
  id: number,
  actorId: number | null,
  remarks?: string,
  closeBooks = false,
): Promise<ReconciliationRow> {
  if (!actorId) {
    throw new LoanConflictError("Sign-in required to sign off.");
  }
  const row = await getItem<RawReconciliation>("loan_reconciliation", id, RECONCILIATION_FIELDS).catch(
    () => null,
  );
  if (!row) throw new LoanNotFoundError("Reconciliation record not found.");

  if (row.period_end && row.signed_at) {
    throw new LoanConflictError(`Period ending ${row.period_end} is already signed off.`);
  }
  if ((await stalePeriods([row])).has(row.id)) {
    throw new LoanConflictError(
      `New entries were posted for the period ending ${row.period_end} after it was saved. Rebuild before signing off.`,
    );
  }
  const difference = num(row.difference);
  if (row.result !== "RECONCILED" || Math.abs(difference) >= 0.005) {
    throw new LoanConflictError(
      `Period ending ${row.period_end} has a variance of ₱${difference.toFixed(2)}. Resolve it before signing off.`,
    );
  }
  const lock = await currentLock();
  if (lock && row.period_end && row.period_end <= lock.locked_through) {
    throw new LoanConflictError(`Books are closed through ${lock.locked_through}.`);
  }

  const now = phtStamp();
  const note = remarks?.trim() ? remarks.trim() : row.remarks;
  const saved = await updateItem<RawReconciliation>("loan_reconciliation", id, {
    remarks: note ?? null,
    signed_by: actorId,
    signed_at: now,
    updated_at: now,
    updated_by: actorId,
  });

  if (closeBooks && row.period_end && (!lock || row.period_end > lock.locked_through)) {
    await createItem("loan_period_lock", {
      locked_through: row.period_end,
      note: note ?? `Closed via Loan Reconciliation sign-off (${row.period_start} to ${row.period_end})`,
      locked_by: actorId,
      locked_at: now,
      created_by: actorId,
    });
  }

  const names = await namesFor([actorId]);
  return toRow(saved, names, await stalePeriods([saved]));
}

/** Latest saved reconciliation's end date, plus the mandatory next-day start so periods stay linear without gaps. */
export async function nextReconciliationBounds(): Promise<{
  lastReconciliationEnd: string | null;
  lockedPeriodStart: string | null;
}> {
  const { rows } = await listItems<{ period_end: string }>("loan_reconciliation", {
    fields: ["period_end"],
    sort: "-period_end,-id",
    limit: 1,
  });
  const lastEnd = rows[0]?.period_end ? rows[0].period_end.slice(0, 10) : null;
  return {
    lastReconciliationEnd: lastEnd,
    lockedPeriodStart: lastEnd ? addDaysIso(lastEnd, 1) : null,
  };
}

/** Default period: locked next-day start (or 1st of current month if none saved) through today (PHT). */
export async function defaultPeriod(): Promise<{
  periodStart: string;
  periodEnd: string;
  lockedPeriodStart: string | null;
  lastReconciliationEnd: string | null;
}> {
  const today = phtToday();
  const [year, month] = today.split("-").map(Number);
  const firstOfMonth = `${year}-${String(month).padStart(2, "0")}-01`;
  const { lockedPeriodStart, lastReconciliationEnd } = await nextReconciliationBounds();
  return {
    periodStart: lockedPeriodStart ?? firstOfMonth,
    periodEnd: today,
    lockedPeriodStart,
    lastReconciliationEnd,
  };
}
