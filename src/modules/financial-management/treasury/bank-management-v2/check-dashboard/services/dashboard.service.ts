import { toPhtDateString } from "../../check-clearing-management/pht";
import { OUTSTANDING_STATUSES, REGISTER_CAP, STALE_DAYS, statusLabel } from "../constants";
import { monthBounds, monthKey, monthKeys, monthLabel, phtToday } from "../period";
import type {
  BankRow,
  CheckFilters,
  CheckRow,
  ChecksPage,
  DashboardSummary,
  MonthPoint,
  ScatterPoint,
  StatusSlice,
} from "../types";
import { DirectusError, asNumber, asString, listItems, roundMoney } from "./directus";
import { repairLegacyText } from "../_lib/text";
/** * Read model for the check dashboard. * * Every number the screen shows is computed here, on the server. The browser receives * aggregates plus one page of the register, so a register of a few thousand checks never * crosses the wire. The register read is bounded (`REGISTER_CAP`) and says so when it * truncates, because a silently short aggregate is a lie. */ type RawCheck =
  {
    id: number;
    check_no: string | null;
    check_date: string | null;
    amount: string | number | null;
    status: string | null;
    direction: string | null;
    bank_account_id: number | null;
    payee: string | null;
    payor: string | null;
    released_at: string | null;
    deposited_at: string | null;
    cleared_at: string | null;
    collection_detail_id?: number | null;
    /** Union extras: the deposit slip a received check arrived on, if any. */ deposit_no?: string | null;
    deposit_date?: string | null;
    deposit_status?: string | null;
    deposit_line_id?: number | null;
    target_bank_id?: number | null;
    origin?: "REGISTER" | "DEPOSIT" | "COLLECTION";
    register_status?: string | null;
    /** Collection rows only: the receipt number the check was taken in on. */ receipt_no?: string | null;
    /** Collection rows only: the drawee bank typed against the receipt. */ bank_name?: string | null;
    source_ref?: string | null;
  };
type RawDepositLine = {
  id: number;
  bank_deposit_id: number | null;
  collection_invoice_id?: number | null;
  collection_detail_id?: number | null;
  payment_method: number | string | null;
  deposit_status: string | null;
  check_no: string | null;
  bank_id: number | null;
  cheque_date: string | null;
  amount: string | number | null;
  created_at: string | null;
};
type RawSlip = {
  id: number;
  deposit_no: string | null;
  deposit_date: string | null;
  status: string | null;
  target_bank_id: number | null;
  cleared_at: string | null;
};
type RawAccount = {
  bank_id: number;
  bank_name: string | null;
  account_number: string | null;
};
type RawCollection = {
  id: number;
  collection_date: string | null;
  collection_receipt_no: string | null;
  docNo: string | null;
  isCancelled: unknown;
};
/** MySQL tinyint(1) arrives as a Buffer object through Directus, not as a boolean. */ function isTruthyFlag(
  value: unknown,
): boolean {
  if (value == null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "1" || value.toLowerCase() === "true";
  if (typeof value === "object" && "data" in (value as Record<string, unknown>)) {
    const bytes = (value as { data?: unknown }).data;
    return Array.isArray(bytes) && bytes.some((byte) => Number(byte) !== 0);
  }
  return false;
}
async function loadCustomerNames(codes: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(codes.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const { rows } = await listItems<{
    customer_code: string;
    customer_name: string | null;
  }>("customer", {
    fields: ["customer_code", "customer_name"],
    filter: { customer_code: { _in: unique } },
    limit: 800,
  });
  return new Map(rows.map((row) => [asString(row.customer_code), asString(row.customer_name)]));
}
const CHECK_FIELDS = [
  "id",
  "check_no",
  "check_date",
  "amount",
  "status",
  "direction",
  "bank_account_id",
  "payee",
  "payor",
  "released_at",
  "deposited_at",
  "cleared_at",
  "collection_detail_id",
  "source_ref",
];
const DAY_MS = 86_400_000;
function dayIndex(value: string | null | undefined): number | null {
  const date = toPhtDateString(value);
  if (!date) return null;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(parsed) ? null : Math.round(parsed / DAY_MS);
}
/** Whole days between two stored stamps, floored at zero: a pre-dated release is not negative. */ function daysBetween(
  from: string | null | undefined,
  to: string | null | undefined,
): number | null {
  const start = dayIndex(from);
  const end = dayIndex(to);
  if (start === null || end === null) return null;
  return Math.max(0, end - start);
}
function bankLabel(account: RawAccount | undefined, bankAccountId: number | null): string {
  if (!account) return bankAccountId ? `Account ${bankAccountId}` : "No account";
  const number = account.account_number ? `\u2026${account.account_number.slice(-4)}` : "";
  return [repairLegacyText(account.bank_name), number].filter(Boolean).join(" ");
}
async function loadRegister(from: string, to: string): Promise<{ rows: RawCheck[]; truncated: boolean }> {
  const { rows, total } = await listItems<RawCheck>("bank_checks", {
    fields: CHECK_FIELDS,
    filter: { check_date: { _between: [from, to] } },
    sort: "check_date",
    limit: REGISTER_CAP,
    page: 1,
  });
  return { rows, truncated: total > rows.length };
}
const DEPOSIT_LINE_CAP = 4000;
/** * A received check can reach us two ways: typed straight into `bank_checks`, or as a line * on a bank deposit slip. The slip line carries the slip's own status, so the screen's * status for a received check is the deposit state where one exists. * * Derivation, applied only to received checks (an issued check keeps its own status): *   line or slip CLEARED                          -> CLEARED *   line BOUNCED, or slip BOUNCED/PARTIALLY_BOUNCED -> RETURNED *   slip CANCELLED                                -> ON_HAND (it came back to us) *   line FOR_CLEARING, or slip DEPOSITED          -> DEPOSITED *   line IN_TRANSIT, or slip PREPARED             -> ON_HAND *   no deposit line                               -> the register status, unchanged */ export function effectiveStatus(
  direction: string,
  registerStatus: string,
  lineStatus: string | null,
  slipStatus: string | null,
): string {
  if (direction.toUpperCase() !== "RECEIVED" || (!lineStatus && !slipStatus)) return registerStatus;
  const line = (lineStatus ?? "").toUpperCase();
  const slip = (slipStatus ?? "").toUpperCase();
  if (line === "CLEARED" || slip === "CLEARED") return "CLEARED";
  if (line === "BOUNCED" || slip === "BOUNCED" || slip === "PARTIALLY_BOUNCED") return "RETURNED";
  if (slip === "CANCELLED") return "ON_HAND";
  if (line === "FOR_CLEARING" || slip === "DEPOSITED") return "DEPOSITED";
  if (line === "IN_TRANSIT" || slip === "PREPARED") return "ON_HAND";
  return registerStatus;
}
/** Dedupe key: a register row and a slip line describe the same check when these agree. */ function unionKey(
  checkNo: string,
  amount: number,
  bankId: number,
): string {
  return `${checkNo.trim().toUpperCase()}|${amount.toFixed(2)}|${bankId}`;
}
async function loadSlips(ids: number[]): Promise<Map<number, RawSlip>> {
  if (ids.length === 0) return new Map();
  const { rows } = await listItems<RawSlip>("bank_deposit", {
    fields: ["id", "deposit_no", "deposit_date", "status", "target_bank_id", "cleared_at"],
    filter: { id: { _in: ids } },
    limit: ids.length,
    page: 1,
  });
  return new Map(rows.map((row) => [Number(row.id), row]));
}
/** * Check collections waiting to be deposited. * * The deposit module's queue is `collection_invoices` rows of a check-ish payment type that * no `bank_deposit_details` row points at yet. They are real checks in hand, so the dashboard * shows them; once a slip claims them they arrive through the deposit lines instead. * * Bounded reads, like the register: a longer queue is not silently cut, it is reported. */ async function loadUndepositedCollections(
  from: string,
  to: string,
  alreadyCounted: Set<string>,
): Promise<{ rows: RawCheck[]; truncated: boolean }> {
  const { rows: linkRows } = await listItems<{
    collection_invoice_id: number | null;
  }>("bank_deposit_details", {
    fields: ["collection_invoice_id"],
    filter: { collection_invoice_id: { _nnull: true } },
    sort: "id",
    limit: DEPOSIT_LINE_CAP,
    page: 1,
  });
  const deposited = new Set(linkRows.map((row) => asNumber(row.collection_invoice_id)).filter((id) => id > 0));
  const { rows: settlements } = await listItems<{
    id: number;
    collection_id: number | null;
    invoice_id: number | null;
    amount: number | string | null;
    type: string | null;
    source_temp_id?: string | null;
  }>("collection_invoices", {
    fields: ["id", "collection_id", "invoice_id", "amount", "type", "source_temp_id"],
    filter: {
      _or: [{ type: { _icontains: "check" } }, { type: { _icontains: "cheque" } }],
    },
    sort: "id",
    limit: DEPOSIT_LINE_CAP,
    page: 1,
  });
  const pending = settlements.filter((row) => !deposited.has(asNumber(row.id)));
  const capped = settlements.length >= DEPOSIT_LINE_CAP;
  if (pending.length === 0) return { rows: [], truncated: capped };
  // One physical check can settle several invoices, so rows are grouped per receipt:
  // counting settlement lines would show five "checks" whenever one check paid five bills.
  const groups = new Map<string, { collectionId: number; amount: number; invoiceIds: number[]; sourceTempIds: string[] }>();
  for (const row of pending) {
    const collectionId = asNumber(row.collection_id);
    const key = collectionId > 0 ? `c:${collectionId}` : `s:${asNumber(row.id)}`;
    const group = groups.get(key) ?? {
      collectionId,
      amount: 0,
      invoiceIds: [],
      sourceTempIds: [],
    };
    group.amount += asNumber(row.amount);
    if (row.invoice_id != null) group.invoiceIds.push(asNumber(row.invoice_id));
    const tempId = asString(row.source_temp_id).trim();
    if (tempId && tempId !== "CASH_SUMMARY") group.sourceTempIds.push(tempId);
    groups.set(key, group);
  }
  const collectionIds = [...new Set([...groups.values()].map((group) => group.collectionId).filter((id) => id > 0))];
  const sourceBankIds = new Map<string, number>();
  for (let start = 0; start < collectionIds.length; start += 100) {
    const batch = collectionIds.slice(start, start + 100);
    const limit = 100;
    for (let page = 1; ; page++) {
      const { rows: detailRows, total } = await listItems<{
        id: number;
        collection_id: number;
        remarks: string | null;
        bank: number | string | null;
      }>("collection_details", {
        fields: ["id", "collection_id", "remarks", "bank"],
        filter: { collection_id: { _in: batch }, bank: { _nnull: true } },
        sort: "id",
        limit,
        page,
      }).catch(() => ({ rows: [] as { id: number; collection_id: number; remarks: string | null; bank: number | string | null }[], total: 0 }));
      for (const row of detailRows) {
        const bankId = row.bank != null ? Number(row.bank) : 0;
        if (bankId <= 0) continue;
        if (row.remarks) sourceBankIds.set(`${row.collection_id}:${row.remarks}`, bankId);
        sourceBankIds.set(`${row.collection_id}:collection-detail-${row.id}`, bankId);
        sourceBankIds.set(`${row.collection_id}:chk-db-${row.id}`, bankId);
      }
      if (page * limit >= total || detailRows.length === 0) break;
    }
  }
  const draweeBankNameById = new Map<number, string>();
  const draweeBankIds = [...new Set(sourceBankIds.values())];
  for (let start = 0; start < draweeBankIds.length; start += 200) {
    const { rows: bankRows } = await listItems<{ id: number; bank_name: string | null }>("bank_names", {
      fields: ["id", "bank_name"],
      filter: { id: { _in: draweeBankIds.slice(start, start + 200) } },
      limit: 200,
    }).catch(() => ({ rows: [] as { id: number; bank_name: string | null }[] }));
    for (const bank of bankRows) {
      const name = asString(bank.bank_name).trim();
      if (name) draweeBankNameById.set(Number(bank.id), name);
    }
  }
  const parents = new Map<number, RawCollection>();
  for (let start = 0; start < collectionIds.length; start += 100) {
    const { rows } = await listItems<RawCollection>("collection", {
      fields: ["id", "collection_date", "collection_receipt_no", "docNo", "isCancelled"],
      filter: { id: { _in: collectionIds.slice(start, start + 100) } },
      limit: 100,
    });
    for (const row of rows) parents.set(Number(row.id), row);
  }
  const invoiceIds = [...new Set([...groups.values()].flatMap((group) => group.invoiceIds))];
  const customerCodes = new Map<number, string>();
  for (let start = 0; start < invoiceIds.length; start += 100) {
    const { rows } = await listItems<{
      invoice_id: number;
      customer_code: string | null;
    }>("sales_invoice", {
      fields: ["invoice_id", "customer_code"],
      filter: { invoice_id: { _in: invoiceIds.slice(start, start + 100) } },
      limit: 100,
    });
    for (const row of rows) {
      const code = asString(row.customer_code).trim();
      if (code && code !== "0") customerCodes.set(Number(row.invoice_id), code);
    }
  }
  const customerNames = await loadCustomerNames([...new Set(customerCodes.values())]);
  const receiptOf = (group: { collectionId: number }) => {
    const parent = parents.get(group.collectionId);
    return asString(parent?.collection_receipt_no) || asString(parent?.docNo);
  };
  const receipts = [...new Set([...groups.values()].map(receiptOf).filter(Boolean))];
  const byReceipt = new Map<string, { checkNo: string | null; draweeBank: string | null }>();
  for (let start = 0; start < receipts.length; start += 100) {
    const { rows } = await listItems<{
      check_no: string | null;
      source_ref: string | null;
      drawee_bank: string | null;
    }>("bank_checks", {
      fields: ["check_no", "source_ref", "drawee_bank"],
      filter: { source_ref: { _in: receipts.slice(start, start + 100) } },
      limit: 100,
    });
    for (const row of rows) {
      const ref = asString(row.source_ref);
      if (ref && !byReceipt.has(ref))
        byReceipt.set(ref, {
          checkNo: row.check_no,
          draweeBank: row.drawee_bank,
        });
    }
  }
  const rows: RawCheck[] = [];
  let index = 0;
  for (const group of groups.values()) {
    const parent = parents.get(group.collectionId);
    if (!parent || isTruthyFlag(parent.isCancelled)) continue;
    const receipt = receiptOf(group);
    if (receipt && alreadyCounted.has(receipt)) continue;
    const date = toPhtDateString(parent.collection_date);
    if (!date || date < from || date > to) continue;
    const check = receipt ? byReceipt.get(receipt) : undefined;
    const code = group.invoiceIds.map((id) => customerCodes.get(id)).find(Boolean);
    const detailBankId = group.sourceTempIds
      .map((tempId) => sourceBankIds.get(`${group.collectionId}:${tempId}`))
      .find((id): id is number => id != null && id > 0);
    const resolvedDraweeBank = detailBankId ? (draweeBankNameById.get(detailBankId) ?? null) : null;
    rows.push({
      id: -(5001 + index),
      check_no: check?.checkNo ?? null,
      check_date: date,
      amount: group.amount,
      status: "AWAITING_DEPOSIT",
      direction: "RECEIVED",
      bank_account_id: null,
      payee: null,
      payor: (code ? customerNames.get(code) : undefined) ?? code ?? (receipt ? `Receipt ${receipt}` : null),
      released_at: null,
      deposited_at: null,
      cleared_at: null,
      target_bank_id: null,
      origin: "COLLECTION",
      receipt_no: receipt || null,
      bank_name: resolvedDraweeBank ?? check?.draweeBank ?? null,
      register_status: null,
    });
    index += 1;
  }
  return { rows, truncated: capped };
}
/** * Register rows plus deposit-slip check lines with no register counterpart. * * There is no join key between the two tables today, so a slip line is treated as the same * check only when its number, amount (2 dp) and bank all match a register row; the register * row survives and inherits the slip's deposit state. Everything else from a slip is added. */ async function loadUnified(
  from: string,
  to: string,
): Promise<{ rows: RawCheck[]; truncated: boolean }> {
  const register = await loadRegister(from, to);
  const { rows: lineRows } = await listItems<RawDepositLine>("bank_deposit_details", {
    fields: [
      "id",
      "bank_deposit_id",
      "collection_invoice_id",
      "collection_detail_id",
      "payment_method",
      "deposit_status",
      "check_no",
      "bank_id",
      "cheque_date",
      "amount",
      "created_at",
    ],
    filter: {
      _or: [{ payment_method: { _eq: 4 } }, { check_no: { _nnull: true } }],
    },
    sort: "id",
    limit: DEPOSIT_LINE_CAP,
    page: 1,
  });
  const lines = lineRows.filter(
    (line) => String(line.payment_method) === "4" || (asString(line.check_no) && asString(line.check_no) !== "null"),
  );
  const slips = await loadSlips([
    ...new Set(lines.map((line) => asNumber(line.bank_deposit_id)).filter((id) => id > 0)),
  ]);
  const lineSettlementIds = [...new Set(lines.map((line) => asNumber(line.collection_invoice_id)).filter((id) => id > 0))];
  const lineDetailIds = [...new Set(lines.map((line) => asNumber(line.collection_detail_id)).filter((id) => id > 0))];
  const lineSettlementById = new Map<number, { invoice_id: number | null }>();
  for (let start = 0; start < lineSettlementIds.length; start += 100) {
    const { rows } = await listItems<{ id: number; invoice_id: number | null }>("collection_invoices", {
      fields: ["id", "invoice_id"],
      filter: { id: { _in: lineSettlementIds.slice(start, start + 100) } },
      limit: 100,
    }).catch(() => ({ rows: [] as { id: number; invoice_id: number | null }[] }));
    for (const r of rows) lineSettlementById.set(Number(r.id), { invoice_id: r.invoice_id });
  }
  const lineDetailById = new Map<number, { invoice_id: number | null; customer_code: string | null }>();
  for (let start = 0; start < lineDetailIds.length; start += 100) {
    const { rows } = await listItems<{ id: number; invoice_id: number | null; customer_code: string | null }>("collection_details", {
      fields: ["id", "invoice_id", "customer_code"],
      filter: { id: { _in: lineDetailIds.slice(start, start + 100) } },
      limit: 100,
    }).catch(() => ({ rows: [] as { id: number; invoice_id: number | null; customer_code: string | null }[] }));
    for (const r of rows) lineDetailById.set(Number(r.id), { invoice_id: r.invoice_id, customer_code: r.customer_code });
  }
  const lineInvoiceIds = [
    ...new Set([
      ...[...lineSettlementById.values()].map((r) => asNumber(r.invoice_id)).filter((id) => id > 0),
      ...[...lineDetailById.values()].map((r) => asNumber(r.invoice_id)).filter((id) => id > 0),
    ]),
  ];
  const lineCustomerCodeByInvoice = new Map<number, string>();
  for (let start = 0; start < lineInvoiceIds.length; start += 100) {
    const { rows } = await listItems<{ invoice_id: number; customer_code: string | null }>("sales_invoice", {
      fields: ["invoice_id", "customer_code"],
      filter: { invoice_id: { _in: lineInvoiceIds.slice(start, start + 100) } },
      limit: 100,
    }).catch(() => ({ rows: [] as { invoice_id: number; customer_code: string | null }[] }));
    for (const r of rows) {
      const code = asString(r.customer_code).trim();
      if (code && code !== "0") lineCustomerCodeByInvoice.set(Number(r.invoice_id), code);
    }
  }
  const lineCustomerNames = await loadCustomerNames([
    ...new Set([
      ...lineCustomerCodeByInvoice.values(),
      ...[...lineDetailById.values()]
        .map((r) => asString(r.customer_code).trim())
        .filter((c) => c && c !== "0"),
    ]),
  ]);
  const resolveLinePayor = (line: RawDepositLine): string | null => {
    const detail = line.collection_detail_id ? lineDetailById.get(asNumber(line.collection_detail_id)) : undefined;
    const settlement = line.collection_invoice_id
      ? lineSettlementById.get(asNumber(line.collection_invoice_id))
      : undefined;
    const invId = asNumber(detail?.invoice_id ?? settlement?.invoice_id);
    const rawDetailCode = asString(detail?.customer_code).trim();
    const code = (invId > 0 ? lineCustomerCodeByInvoice.get(invId) : undefined)
      ?? (rawDetailCode && rawDetailCode !== "0" ? rawDetailCode : null);
    return (code ? lineCustomerNames.get(code) : undefined) ?? code ?? null;
  };
  const survivors = new Map<string, RawCheck>();
  for (const row of register.rows) {
    const key = unionKey(asString(row.check_no), asNumber(row.amount), asNumber(row.bank_account_id));
    survivors.set(key, {
      ...row,
      origin: "REGISTER",
      register_status: asString(row.status).toUpperCase(),
    });
  }
  const extra: RawCheck[] = [];
  for (const line of lines) {
    const checkDate = toPhtDateString(line.cheque_date) || toPhtDateString(line.created_at);
    if (!checkDate || checkDate < from || checkDate > to) continue;
    const amount = asNumber(line.amount);
    const checkNo = asString(line.check_no);
    const slip = slips.get(asNumber(line.bank_deposit_id));
    // Slip lines carry no account of their own; the slip's target bank is the same id space.
    const bankId = asNumber(line.bank_id) || asNumber(slip?.target_bank_id);
    const key = unionKey(checkNo, amount, bankId);
    const lineStatus = asString(line.deposit_status).toUpperCase();
    const slipStatus = asString(slip?.status).toUpperCase();
    const survivor = survivors.get(key);
    const linePayor = resolveLinePayor(line);
    if (survivor) {
      survivor.deposit_no = asString(slip?.deposit_no) || null;
      survivor.deposit_date = toPhtDateString(slip?.deposit_date) || null;
      survivor.deposit_status = lineStatus || slipStatus || null;
      survivor.deposit_line_id = Number(line.id);
      survivor.target_bank_id = asNumber(slip?.target_bank_id) || null;
      if (!survivor.payor && linePayor) survivor.payor = linePayor;
      survivor.status = effectiveStatus(
        asString(survivor.direction),
        asString(survivor.status).toUpperCase(),
        lineStatus,
        slipStatus,
      );
      continue;
    }
    const direction = "RECEIVED";
    extra.push({
      // Negative ids keep slip-only rows from colliding with register ids in React keys.
      id: -(extra.length + 1),
      check_no: checkNo || null,
      check_date: checkDate,
      amount,
      status: effectiveStatus(direction, "RECEIVED", lineStatus, slipStatus),
      register_status: null,
      direction,
      bank_account_id: bankId || null,
      payee: null,
      payor: linePayor,
      released_at: null,
      deposited_at: toPhtDateString(slip?.deposit_date) || null,
      cleared_at: toPhtDateString(slip?.cleared_at) || null,
      deposit_no: asString(slip?.deposit_no) || null,
      deposit_date: toPhtDateString(slip?.deposit_date) || null,
      deposit_status: lineStatus || slipStatus || null,
      deposit_line_id: Number(line.id),
      target_bank_id: asNumber(slip?.target_bank_id) || null,
      origin: "DEPOSIT",
    });
  }
  const countedReceipts = new Set(register.rows.map((row) => asString(row.source_ref)).filter(Boolean));
  const collections = await loadUndepositedCollections(from, to, countedReceipts);
  return {
    rows: [...survivors.values(), ...extra, ...collections.rows],
    truncated: register.truncated || collections.truncated,
  };
}
async function loadAccounts(ids: number[]): Promise<Map<number, RawAccount>> {
  if (ids.length === 0) return new Map();
  const { rows } = await listItems<RawAccount>("bank_accounts", {
    fields: ["bank_id", "bank_name", "account_number"],
    filter: { bank_id: { _in: ids } },
    limit: ids.length,
    page: 1,
  });
  return new Map(rows.map((row) => [Number(row.bank_id), row]));
}
function isOutstanding(status: string): boolean {
  return (OUTSTANDING_STATUSES as readonly string[]).includes(status.toUpperCase());
}
/** Days from release (issued) or deposit (received) to clearing; the check date is the fallback. */ function clearingDays(
  row: RawCheck,
): number | null {
  const anchor = row.released_at ?? row.deposited_at ?? row.check_date;
  return daysBetween(anchor, row.cleared_at);
}
export type SummaryFilters = {
  from: string;
  to: string;
  /** `bank_accounts.bank_id`; the charts and the table read the same value. */ bankId?: number | null;
  status?: string | null;
};
/** Every account, so the bank filter can reach one with nothing in the period. */ async function loadBankOptions(): Promise<
  { id: number; label: string; description: string | null; searchText: string }[]
> {
  const { rows } = await listItems<RawAccount>("bank_accounts", {
    fields: ["bank_id", "bank_name", "account_number"],
    limit: 200,
    page: 1,
  });
  const seen = new Map<number, { label: string; description: string | null; searchText: string }>();
  for (const row of rows) {
    const id = Number(row.bank_id);
    if (Number.isFinite(id) && id > 0 && !seen.has(id)) {
      const number = asString(row.account_number) || null;
      const name = asString(row.bank_name) || null;
      // QA3: two accounts at one bank differ only by number, so the number leads.
      seen.set(id, { label: number ?? name ?? `Account ${id}`, description: name, searchText: [number, name].filter(Boolean).join(" ") });
    }
  }
  // Group one bank's accounts together, then order by number inside the group.
  return [...seen.entries()]
    .map(([id, option]) => ({ id, ...option }))
    .sort((a, b) => (a.description ?? "").localeCompare(b.description ?? "") || a.label.localeCompare(b.label));
}
export async function buildSummary(filters: SummaryFilters): Promise<DashboardSummary> {
  const { from, to } = filters;
  const statusFilter = (filters.status ?? "").trim().toUpperCase();
  const bankFilter = typeof filters.bankId === "number" && filters.bankId > 0 ? filters.bankId : null;
  const register = await loadUnified(from, to);
  const statuses = [...new Set(register.rows.map((row) => asString(row.status).toUpperCase() || "UNKNOWN"))].sort();
  const rows = register.rows.filter(
    (row) =>
      (!statusFilter || asString(row.status).toUpperCase() === statusFilter) &&
      (!bankFilter || asNumber(row.bank_account_id) === bankFilter || asNumber(row.target_bank_id) === bankFilter),
  );
  const truncated = register.truncated;
  const accounts = await loadAccounts([
    ...new Set(rows.map((row) => asNumber(row.bank_account_id)).filter((id) => Number.isFinite(id) && id > 0)),
  ]);
  const totals = {
    checks: rows.length,
    issued: 0,
    received: 0,
    cleared: 0,
    returned: 0,
    returnedValue: 0,
    outstandingCount: 0,
    outstandingValue: 0,
    issuedValue: 0,
    clearedValue: 0,
    averageClearingDays: null as number | null,
    staleCount: 0,
    staleValue: 0,
    staleDays: STALE_DAYS,
    truncated,
  };
  const monthly = new Map<string, MonthPoint>(
    monthKeys(from, to).map((month) => [
      month,
      {
        month,
        label: monthLabel(month),
        issued: 0,
        issuedValue: 0,
        cleared: 0,
        clearedValue: 0,
      },
    ]),
  );
  const byStatus = new Map<string, StatusSlice>();
  const byBank = new Map<string, BankRow>();
  const scatter: ScatterPoint[] = [];
  const clearingSamples: number[] = [];
  const today = dayIndex(phtToday());
  for (const row of rows) {
    const status = asString(row.status).toUpperCase();
    const amount = asNumber(row.amount);
    const direction = asString(row.direction).toUpperCase();
    const accountId = asNumber(row.bank_account_id);
    const account = accounts.get(accountId);
    const draweeName = row.bank_name ? repairLegacyText(row.bank_name) : null;
    const bankName = draweeName ?? bankLabel(account, accountId || null);
    const bankPrimary = draweeName ?? (account ? repairLegacyText(account.bank_name) : null) ?? bankName;
    const bankAccountNumber = account?.account_number ? asString(account.account_number).trim() : null;
    const bankKey = accountId > 0
      ? `acct:${accountId}`
      : draweeName
        ? `drawee:${draweeName.toLowerCase()}`
        : "acct:0";
    if (direction === "ISSUED") {
      totals.issued += 1;
      totals.issuedValue += amount;
    } else if (direction === "RECEIVED") {
      totals.received += 1;
    }
    if (status === "CLEARED") {
      totals.cleared += 1;
      totals.clearedValue += amount;
      const days = clearingDays(row);
      if (days !== null) {
        clearingSamples.push(days);
        scatter.push({
          id: Number(row.id),
          checkNo: asString(row.check_no),
          bank: bankName,
          payee: repairLegacyText(asString(row.payee)) ?? repairLegacyText(asString(row.payor)),
          amount,
          direction: direction === "ISSUED" ? "ISSUED" : "RECEIVED",
          days,
        });
      }
    }
    if (status === "RETURNED" || status === "BOUNCED") {
      totals.returned += 1;
      totals.returnedValue += amount;
    }
    if (isOutstanding(status)) {
      totals.outstandingCount += 1;
      totals.outstandingValue += amount;
      const age = today !== null ? today - (dayIndex(row.check_date) ?? today) : 0;
      if (age > STALE_DAYS) {
        totals.staleCount += 1;
        totals.staleValue += amount;
      }
    }
    const month = monthKey(toPhtDateString(row.check_date) || row.check_date || from);
    const point = monthly.get(month);
    if (point) {
      if (direction === "ISSUED") {
        point.issued += 1;
        point.issuedValue += amount;
      }
      if (status === "CLEARED") {
        point.cleared += 1;
        point.clearedValue += amount;
      }
    }
    const slice = byStatus.get(status || "UNKNOWN") ?? {
      status: status || "UNKNOWN",
      label: statusLabel(status || "UNKNOWN"),
      count: 0,
      value: 0,
    };
    slice.count += 1;
    slice.value += amount;
    byStatus.set(slice.status, slice);
    const bank = byBank.get(bankKey) ?? {
      bankAccountId: accountId,
      label: bankName,
      bankName: bankPrimary,
      accountNumber: bankAccountNumber,
      count: 0,
      clearedCount: 0,
      averageDays: null,
      value: 0,
    };
    bank.count += 1;
    bank.value += amount;
    if (status === "CLEARED") {
      bank.clearedCount += 1;
      const days = clearingDays(row);
      if (days !== null) {
        bank.averageDays =
          bank.averageDays === null ? days : (bank.averageDays * (bank.clearedCount - 1) + days) / bank.clearedCount;
      }
    }
    byBank.set(bankKey, bank);
  }
  if (clearingSamples.length > 0) {
    totals.averageClearingDays = clearingSamples.reduce((sum, days) => sum + days, 0) / clearingSamples.length;
  }
  const roundTotals = {
    ...totals,
    outstandingValue: roundMoney(totals.outstandingValue),
    issuedValue: roundMoney(totals.issuedValue),
    clearedValue: roundMoney(totals.clearedValue),
    returnedValue: roundMoney(totals.returnedValue),
    staleValue: roundMoney(totals.staleValue),
    averageClearingDays: totals.averageClearingDays === null ? null : Math.round(totals.averageClearingDays * 10) / 10,
  };
  return {
    period: { from, to },
    options: { banks: await loadBankOptions(), statuses },
    totals: roundTotals,
    monthly: [...monthly.values()].map((point) => ({
      ...point,
      issuedValue: roundMoney(point.issuedValue),
      clearedValue: roundMoney(point.clearedValue),
    })),
    byStatus: [...byStatus.values()].sort((a, b) => b.count - a.count),
    byBank: [...byBank.values()]
      .map((bank) => ({
        ...bank,
        value: roundMoney(bank.value),
        averageDays: bank.averageDays === null ? null : Math.round(bank.averageDays * 10) / 10,
      }))
      .sort((a, b) => b.count - a.count),
    scatter,
  };
}
export async function listChecks(filters: CheckFilters & { page: number; pageSize: number }): Promise<ChecksPage> {
  const bounds = filters.month ? monthBounds(filters.month) : null;
  const from = bounds ? bounds.first : filters.from;
  const to = bounds ? bounds.last : filters.to;
  const { rows, truncated } = await loadUnified(from, to);
  const statusFilter = (filters.status ?? "").trim().toUpperCase();
  const bankFilter = filters.bankId && filters.bankId > 0 ? filters.bankId : null;
  const q = (filters.q ?? "").trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (statusFilter && asString(row.status).toUpperCase() !== statusFilter) return false;
    if (bankFilter && asNumber(row.bank_account_id) !== bankFilter && asNumber(row.target_bank_id) !== bankFilter)
      return false;
    if (q) {
      const haystack = [row.check_no, row.payee, row.payor, row.deposit_no, row.receipt_no]
        .map((value) => asString(value))
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
  filtered.sort((a, b) => asString(b.check_date).localeCompare(asString(a.check_date)));
  const pageSize = Math.min(Math.max(1, filters.pageSize), 200);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(Math.max(1, filters.page), pageCount);
  const slice = filtered.slice((page - 1) * pageSize, page * pageSize);
  const accounts = await loadAccounts([
    ...new Set(slice.map((row) => asNumber(row.bank_account_id)).filter((id) => id > 0)),
  ]);
  const today = dayIndex(phtToday());
  const mapped: CheckRow[] = slice.map((row) => {
    const status = asString(row.status).toUpperCase() || "UNKNOWN";
    const accountId = asNumber(row.bank_account_id);
    const age = today !== null ? today - (dayIndex(row.check_date) ?? today) : null;
    const origin = row.origin ?? "REGISTER";
    const account = accounts.get(accountId);
    const draweeName = row.bank_name ? repairLegacyText(row.bank_name) : null;
    const bankDisplay = draweeName
      ?? (origin === "COLLECTION"
        ? "Drawee bank not recorded"
        : bankLabel(account, accountId || null));
    const bankPrimary = draweeName ?? (account ? repairLegacyText(account.bank_name) : null) ?? bankDisplay;
    const bankAccountNumber = account?.account_number ? asString(account.account_number).trim() : null;
    return {
      id: Number(row.id),
      checkNo: asString(row.check_no) || "-",
      checkDate: asString(row.check_date),
      direction: asString(row.direction).toUpperCase() || "RECEIVED",
      payee: repairLegacyText(asString(row.payee)),
      payor: repairLegacyText(asString(row.payor)),
      bank: bankDisplay,
      bankName: bankPrimary,
      accountNumber: bankAccountNumber,
      amount: roundMoney(asNumber(row.amount)),
      status,
      daysOutstanding: isOutstanding(status) && age !== null ? Math.max(0, age) : null,
      depositNo: row.deposit_no ?? null,
      depositDate: row.deposit_date ?? null,
      depositStatus: row.deposit_status ?? null,
      releasedAt: row.released_at ?? null,
      depositedAt: row.deposited_at ?? null,
      clearedAt: row.cleared_at ?? null,
      origin,
      receiptNo: row.receipt_no ?? null,
      sourceRef:
        origin === "COLLECTION"
          ? `Collection receipt ${row.receipt_no ?? "-"}`
          : origin === "DEPOSIT"
            ? `Deposit line ${row.deposit_line_id ?? "-"}`
            : row.collection_detail_id
              ? `Collection receipt ${row.collection_detail_id}`
              : `Register row ${row.id}`,
    };
  });
  return { rows: mapped, total: filtered.length, page, pageSize, truncated };
}
export function describeDashboardError(
  error: unknown,
  context: string,
): { status: number; body: { success: false; error: string } } {
  if (error instanceof DirectusError) {
    console.error(context, error.status, error.body.slice(0, 500));
    return {
      status: 502,
      body: {
        success: false,
        error: "The check register could not be read. Try again.",
      },
    };
  }
  console.error(context, error);
  return {
    status: 500,
    body: {
      success: false,
      error: "The check dashboard could not be built. Try again.",
    },
  };
}
