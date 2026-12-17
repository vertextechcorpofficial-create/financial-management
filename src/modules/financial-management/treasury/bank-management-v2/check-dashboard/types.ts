/**
 * Shapes the check dashboard's two GET routes return.
 *
 * The browser only ever receives aggregates and one page of checks: the register is
 * read server-side and never shipped to the client whole.
 */

export type MonthPoint = {
  /** `YYYY-MM`, the bucket key the table filter also uses. */
  month: string;
  /** `Sep 26`. */
  label: string;
  issued: number;
  issuedValue: number;
  cleared: number;
  clearedValue: number;
};

export type StatusSlice = {
  status: string;
  label: string;
  count: number;
  value: number;
};

export type BankRow = {
  bankAccountId: number;
  label: string;
  bankName?: string | null;
  accountNumber?: string | null;
  count: number;
  clearedCount: number;
  /** Mean days from release or deposit to clearing; null when nothing cleared. */
  averageDays: number | null;
  value: number;
};

export type ScatterPoint = {
  id: number;
  checkNo: string;
  bank: string;
  payee: string | null;
  amount: number;
  /** Who wrote the check; used to split the clearing-time distribution. */
  direction: "ISSUED" | "RECEIVED";
  /** Whole days from release (issued) or deposit (received) to clearing. */
  days: number;
};

/** Values the filter band offers; the bank list is every account, not just this period's. */
export type DashboardOptions = {
  /** One entry per account: the number leads, the bank name sits under it (house rule). */
  banks: { id: number; label: string; description: string | null; searchText: string }[];
  statuses: string[];
};

export type DashboardSummary = {
  period: { from: string; to: string };
  options: DashboardOptions;
  totals: {
    checks: number;
    issued: number;
    received: number;
    cleared: number;
    returned: number;
    returnedValue: number;
    outstandingCount: number;
    outstandingValue: number;
    issuedValue: number;
    clearedValue: number;
    averageClearingDays: number | null;
    staleCount: number;
    staleValue: number;
    staleDays: number;
    /** True when the register is longer than one bounded read; aggregates may be partial. */
    truncated: boolean;
  };
  monthly: MonthPoint[];
  byStatus: StatusSlice[];
  byBank: BankRow[];
  scatter: ScatterPoint[];
};

export type CheckRow = {
  id: number;
  checkNo: string;
  checkDate: string;
  direction: string;
  payee: string | null;
  payor: string | null;
  bank: string;
  bankName?: string | null;
  accountNumber?: string | null;
  amount: number;
  /** Effective status: a received check's deposit state wins over its register row. */
  status: string;
  /** Days since the check date, for a check that has not cleared yet; null once settled. */
  daysOutstanding: number | null;
  /** Deposit slip the check arrived on; null when it was typed straight into the register. */
  depositNo: string | null;
  depositDate: string | null;
  depositStatus: string | null;
  releasedAt: string | null;
  depositedAt: string | null;
  clearedAt: string | null;
  /** Which table the row came from, so the detail dialog can name it honestly. */
  origin: "REGISTER" | "DEPOSIT" | "COLLECTION";
  /** The collection receipt a check was taken in on; only collection rows carry one. */
  receiptNo: string | null;
  sourceRef: string;
};

export type ChecksPage = {
  rows: CheckRow[];
  total: number;
  page: number;
  pageSize: number;
  /** True when the register is longer than one bounded read; the total may undercount. */
  truncated?: boolean;
};

export type CheckFilters = {
  from: string;
  to: string;
  status?: string;
  month?: string;
  bankId?: number;
  q?: string;
};
