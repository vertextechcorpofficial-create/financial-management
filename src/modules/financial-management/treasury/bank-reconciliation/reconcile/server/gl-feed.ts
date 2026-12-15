import type { LedgerJournalDetails, LedgerJournalReference } from "../setup-types";
import { directusItem, directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { amount, dateOnly, flag, money, numberValue, positiveId, text, type PeriodRow } from "./state";

type RawRow = Record<string, unknown>;

export interface GlFeed {
  start: string;
  end: string;
  coaId: number;
  rows: RawRow[];
}

interface BankRow {
  bank_id?: unknown;
  gl_coa_id?: unknown;
}

interface LinkRow {
  adjusting_entry_id?: unknown;
}

interface AccountRow {
  coa_id?: unknown;
  gl_code?: unknown;
  account_title?: unknown;
}

interface ClosureRow {
  id?: unknown;
  period_id?: unknown;
  schema_version?: unknown;
  snapshot?: unknown;
}

// Directus-only replication of the ERP_SERVER
// BankReconciliationGlFeedService (ledgerFeed + ledgerSource). The SQL
// views bank_reconciliation_posted_ledger and bank_reconciliation_gl_feed
// cannot be exposed via the Directus items API in this deployment (403
// even for admins), so both views are rebuilt here from their base
// collections: postedLedgerRows mirrors the posted_ledger UNION ALL
// branches and enrichPostedRows mirrors the gl_feed LEFT JOINs, CASE
// expressions, and WHERE filters.

const LEDGER_SOURCE_FIELDS = [
  "id", "source_key", "source_type", "source_id", "source_line_id", "source_leg",
  "source_journal_no", "carried_from_period_id"
].join(",");

function objectValue(value: unknown): Record<string, unknown> | null {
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

async function loadPeriod(id: number, fields: string, signal?: AbortSignal): Promise<PeriodRow> {
  const period = await directusItem<PeriodRow>("bank_reconciliation_periods", id, { fields, signal });
  if (!period) throw new BankReconciliationRequestError(404, "Period not found.");
  return period;
}

function plusOneDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

// MySQL ORDER BY transaction_date, source_key puts NULL dates first;
// re-applying the order in memory keeps the feed deterministic even if
// the Directus sort treats nulls differently.
function compareFeedRows(left: RawRow, right: RawRow): number {
  const leftDate = left.transaction_date == null ? "" : String(left.transaction_date).slice(0, 10);
  const rightDate = right.transaction_date == null ? "" : String(right.transaction_date).slice(0, 10);
  if (leftDate !== rightDate) return leftDate < rightDate ? -1 : 1;
  const leftKey = left.source_key == null ? "" : String(left.source_key);
  const rightKey = right.source_key == null ? "" : String(right.source_key);
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
}

const CHUNK = 200;

// --- MySQL-semantics helpers -------------------------------------------------
// Directus may return a relational field (the fields list names the FK
// column only) as a scalar id or, if the field is relational, as the
// expanded row; fk() normalizes both to the scalar key.
function fk(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return value.reduce((result, byte) => result * 256 + byte, 0);
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    // BIT(1) columns (e.g. collection.isPosted / isCancelled) arrive as
    // the JSON serialization of a Node Buffer: { type: "Buffer", data: [1] }.
    if (row.type === "Buffer" && Array.isArray(row.data)) {
      let result = 0;
      for (const byte of row.data) {
        if (typeof byte !== "number") return null;
        result = result * 256 + byte;
      }
      return result;
    }
    for (const key of [
      "id", "invoice_id", "product_id", "coa_id", "collection_id", "disbursement_id",
      "aje_id", "journal_entry_id", "check_id", "customer_code", "bank_id", "deposit_no"
    ]) {
      if (key in row) return row[key];
    }
    return null;
  }
  return value;
}

function idOut(value: unknown): unknown {
  const resolved = fk(value);
  if (resolved == null) return null;
  if (typeof resolved === "number") return resolved;
  if (typeof resolved === "string" && /^-?\d+$/.test(resolved)) return Number(resolved);
  return resolved;
}

function idKey(value: unknown): string {
  const resolved = fk(value);
  return resolved == null ? "" : String(resolved);
}

// MySQL ci equality (pad-space): trailing spaces are insignificant and
// case is folded. Used only for the customer_code / deposit_no joins.
function ciKey(value: unknown): string {
  const resolved = fk(value);
  return resolved == null ? "" : String(resolved).replace(/ +$/, "").toLowerCase();
}

// MySQL TRIM removes spaces (not all whitespace) from both ends.
function mysqlTrim(value: unknown): string | null {
  const resolved = fk(value);
  if (resolved == null) return null;
  return String(resolved).replace(/^ +/, "").replace(/ +$/, "");
}

function trimOrNull(value: unknown): string | null {
  const trimmed = mysqlTrim(value);
  return trimmed == null || trimmed === "" ? null : trimmed;
}

function textOrNull(value: unknown): string | null {
  const resolved = fk(value);
  return resolved == null ? null : String(resolved);
}

function coalesceText(...values: unknown[]): string | null {
  for (const value of values) {
    const resolved = fk(value);
    if (resolved != null) return String(resolved);
  }
  return null;
}

// nullif(value, ''): '' (exactly, untrimmed) becomes NULL.
function nullifEmpty(value: unknown): string | null {
  const resolved = fk(value);
  if (resolved == null) return null;
  const rendered = String(resolved);
  return rendered === "" ? null : rendered;
}

// Round half-up to 2dp as a "0.00" string (MySQL ROUND / CAST decimal(18,2)
// for the non-negative amounts in these branches), using the state.ts
// amount() convention: Math.round(x * 100) cents. NULL propagates.
function money2(value: unknown): string | null {
  const resolved = fk(value);
  if (resolved == null || resolved === "") return null;
  return (Math.round(amount(resolved) * 100) / 100).toFixed(2);
}

function addMoney(left: unknown, right: unknown): string | null {
  const a = fk(left);
  const b = fk(right);
  if (a == null || b == null || a === "" || b === "") return null;
  return money2(amount(a) + amount(b));
}

function subMoney(left: unknown, right: unknown): string | null {
  const a = fk(left);
  const b = fk(right);
  if (a == null || b == null || a === "" || b === "") return null;
  return money2(amount(a) - amount(b));
}

function centsOf(value: unknown): number | null {
  const resolved = fk(value);
  if (resolved == null || resolved === "") return null;
  return Math.round(amount(resolved) * 100);
}

function isOne(value: unknown): boolean {
  const resolved = fk(value);
  return resolved === true || Number(resolved) === 1;
}

// coalesce(value, 0) = 0
function isZeroCoalesced(value: unknown): boolean {
  const resolved = fk(value);
  if (resolved == null) return true;
  const parsed = Number(resolved);
  return Number.isFinite(parsed) ? parsed === 0 : false;
}

// upper(value) with pad-space comparison semantics (trailing spaces off).
function upperText(value: unknown): string | null {
  const resolved = fk(value);
  if (resolved == null) return null;
  return String(resolved).replace(/ +$/, "").toUpperCase();
}

function ciEquals(value: unknown, target: string): boolean {
  return upperText(value) === target.toUpperCase();
}

async function fetchIn(
  collection: string,
  field: string,
  values: unknown[],
  fields: string,
  signal?: AbortSignal,
  extra: Record<string, string> = {}
): Promise<RawRow[]> {
  const unique: unknown[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const resolved = fk(value);
    if (resolved == null || resolved === "") continue;
    const key = String(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(resolved);
  }
  const rows: RawRow[] = [];
  for (let offset = 0; offset < unique.length; offset += CHUNK) {
    const chunk = unique.slice(offset, offset + CHUNK);
    rows.push(...await directusItems<RawRow>(collection, {
      ...extra,
      [`filter[${field}][_in]`]: chunk.map(part => String(part)).join(","),
      fields,
      limit: "-1"
    }, { signal }));
  }
  return rows;
}

async function fetchEq(
  collection: string,
  field: string,
  value: unknown,
  fields: string,
  signal?: AbortSignal
): Promise<RawRow[]> {
  const resolved = fk(value);
  if (resolved == null || resolved === "") return [];
  return directusItems<RawRow>(collection, {
    [`filter[${field}][_eq]`]: String(resolved),
    fields,
    limit: "-1"
  }, { signal });
}

// --- bank_reconciliation_posted_ledger replication ---------------------------

interface PostedRow {
  source_key: string;
  source_type: string;
  source_id: unknown;
  source_line_id: unknown;
  source_leg: string;
  transaction_date: string | null;
  reference: string | null;
  description: string | null;
  coa_id: unknown;
  debit: string | null;
  credit: string | null;
  adjusting_entry_id: unknown;
}

type PostedFilter =
  | { kind: "coa"; coaId: number }
  | { kind: "source"; sourceType: string; sourceId: unknown };

const AJE_HEADER_FIELDS = "id,transaction_date,reference,je_no,description,status";
const AJE_DETAIL_FIELDS = "id,aje_id,coa_id,debit,credit,line_description";
const COLLECTION_HEADER_FIELDS = "id,collection_date,docNo,isPosted,isCancelled";
const COLLECTION_DETAIL_FIELDS = "id,collection_id,type,amount";
const DISBURSEMENT_HEADER_FIELDS = "id,transaction_date,doc_no,total_amount,paid_amount,status,isPosted";
const DISBURSEMENT_DETAIL_FIELDS = "id,disbursement_id,coa_id,amount,remarks";
const SALES_HEADER_FIELDS = "invoice_id,invoice_date,invoice_no,total_amount,vat_amount,discount_amount,transaction_status";
const BANK_HEADER_FIELDS = "id,posting_date,source_ref,je_no,description,status,total_debit,total_credit,source_module,event_code,reverses_je_no";
const BANK_LINE_FIELDS = "id,journal_entry_id,coa_id,debit,credit,memo";

function isPostedDisbursement(header: RawRow): boolean {
  const status = upperText(header.status);
  return status !== null && status !== "DELETED" && status !== "CANCELLED";
}

async function adjustingEntryRows(filter: PostedFilter, signal?: AbortSignal): Promise<PostedRow[]> {
  let headers: RawRow[];
  if (filter.kind === "coa") {
    headers = await directusItems<RawRow>("adjusting_entries", {
      "filter[status][_eq]": "Posted",
      fields: AJE_HEADER_FIELDS,
      limit: "-1"
    }, { signal });
  } else {
    if (filter.sourceType !== "ADJUSTING_ENTRY") return [];
    headers = await fetchEq("adjusting_entries", "id", filter.sourceId, AJE_HEADER_FIELDS, signal);
  }
  const headerById = new Map<string, RawRow>();
  for (const header of headers) {
    if (!ciEquals(header.status, "Posted")) continue;
    headerById.set(idKey(header.id), header);
  }
  if (headerById.size === 0) return [];

  const details = filter.kind === "coa"
    ? await fetchIn("adjusting_entry_details", "aje_id", [...headerById.keys()], AJE_DETAIL_FIELDS, signal, {
      "filter[coa_id][_eq]": String(filter.coaId)
    })
    : await fetchIn("adjusting_entry_details", "aje_id", [filter.sourceId], AJE_DETAIL_FIELDS, signal);

  const rows: PostedRow[] = [];
  for (const detail of details) {
    const header = headerById.get(idKey(detail.aje_id));
    if (!header) continue;
    const headerId = idOut(header.id);
    const detailId = idOut(detail.id);
    rows.push({
      source_key: `AJE:${String(headerId)}:${String(detailId)}:DETAIL`,
      source_type: "ADJUSTING_ENTRY",
      source_id: headerId,
      source_line_id: detailId,
      source_leg: "DETAIL",
      transaction_date: dateOnly(header.transaction_date),
      reference: coalesceText(nullifEmpty(header.reference), textOrNull(header.je_no), ""),
      description: coalesceText(detail.line_description, header.description, ""),
      coa_id: idOut(detail.coa_id),
      debit: money2(detail.debit),
      credit: money2(detail.credit),
      adjusting_entry_id: headerId
    });
  }
  return rows;
}

async function collectionRows(filter: PostedFilter, signal?: AbortSignal): Promise<PostedRow[]> {
  if (filter.kind === "source" && filter.sourceType !== "COLLECTION") return [];
  const needReceivable = filter.kind === "source" || filter.coaId === 4;

  let headers: RawRow[];
  if (filter.kind === "coa") {
    headers = await directusItems<RawRow>("collection", {
      "filter[isPosted][_eq]": "1",
      fields: COLLECTION_HEADER_FIELDS,
      limit: "-1"
    }, { signal });
  } else {
    headers = await fetchEq("collection", "id", filter.sourceId, COLLECTION_HEADER_FIELDS, signal);
  }
  const headerById = new Map<string, RawRow>();
  for (const header of headers) {
    if (!isOne(header.isPosted) || !isZeroCoalesced(header.isCancelled)) continue;
    headerById.set(idKey(header.id), header);
  }
  if (headerById.size === 0) return [];

  const details = needReceivable
    ? await fetchIn("collection_details", "collection_id", [...headerById.keys()], COLLECTION_DETAIL_FIELDS, signal)
    : await fetchIn("collection_details", "collection_id", [...headerById.keys()], COLLECTION_DETAIL_FIELDS, signal, {
      "filter[type][_eq]": String(filter.kind === "coa" ? filter.coaId : "")
    });

  const rows: PostedRow[] = [];
  for (const detail of details) {
    const header = headerById.get(idKey(detail.collection_id));
    if (!header) continue;
    const headerId = idOut(header.id);
    const detailId = idOut(detail.id);
    const date = dateOnly(header.collection_date);
    const reference = coalesceText(header.docNo, "");
    if (filter.kind === "source" || !needReceivable || Number(fk(detail.type)) === filter.coaId) {
      rows.push({
        source_key: `COL:${String(headerId)}:${String(detailId)}:RECEIPT`,
        source_type: "COLLECTION",
        source_id: headerId,
        source_line_id: detailId,
        source_leg: "RECEIPT",
        transaction_date: date,
        reference,
        description: "Collection receipt",
        coa_id: idOut(detail.type),
        debit: money2(detail.amount),
        credit: "0.00",
        adjusting_entry_id: null
      });
    }
    if (needReceivable) {
      rows.push({
        source_key: `COL:${String(headerId)}:${String(detailId)}:RECEIVABLE`,
        source_type: "COLLECTION",
        source_id: headerId,
        source_line_id: detailId,
        source_leg: "RECEIVABLE",
        transaction_date: date,
        reference,
        description: "Collection receivable",
        coa_id: 4,
        debit: "0.00",
        credit: money2(detail.amount),
        adjusting_entry_id: null
      });
    }
  }
  return rows;
}

async function disbursementRows(filter: PostedFilter, signal?: AbortSignal): Promise<PostedRow[]> {
  if (filter.kind === "source" && filter.sourceType !== "DISBURSEMENT") return [];

  let headers: RawRow[];
  if (filter.kind === "coa") {
    headers = await directusItems<RawRow>("disbursement", {
      "filter[isPosted][_eq]": "1",
      fields: DISBURSEMENT_HEADER_FIELDS,
      limit: "-1"
    }, { signal });
  } else {
    headers = await fetchEq("disbursement", "id", filter.sourceId, DISBURSEMENT_HEADER_FIELDS, signal);
  }
  const headerById = new Map<string, RawRow>();
  for (const header of headers) {
    if (!isOne(header.isPosted) || !isPostedDisbursement(header)) continue;
    headerById.set(idKey(header.id), header);
  }
  if (headerById.size === 0) return [];
  const headerIds = [...headerById.keys()];
  const coaExtra: Record<string, string> = filter.kind === "coa"
    ? { "filter[coa_id][_eq]": String(filter.coaId) }
    : {};

  const [payables, payments] = await Promise.all([
    fetchIn("disbursement_payables", "disbursement_id", headerIds, DISBURSEMENT_DETAIL_FIELDS, signal, coaExtra),
    fetchIn("disbursement_payments", "disbursement_id", headerIds, DISBURSEMENT_DETAIL_FIELDS, signal, coaExtra)
  ]);

  const rows: PostedRow[] = [];
  for (const detail of payables) {
    const header = headerById.get(idKey(detail.disbursement_id));
    if (!header) continue;
    rows.push({
      source_key: `DIS:${String(idOut(header.id))}:${String(idOut(detail.id))}:PAYABLE`,
      source_type: "DISBURSEMENT",
      source_id: idOut(header.id),
      source_line_id: idOut(detail.id),
      source_leg: "PAYABLE",
      transaction_date: dateOnly(header.transaction_date),
      reference: coalesceText(header.doc_no, ""),
      description: coalesceText(detail.remarks, "Disbursement payable"),
      coa_id: idOut(detail.coa_id),
      debit: money2(detail.amount),
      credit: "0.00",
      adjusting_entry_id: null
    });
  }
  for (const detail of payments) {
    const header = headerById.get(idKey(detail.disbursement_id));
    if (!header) continue;
    rows.push({
      source_key: `DIS:${String(idOut(header.id))}:${String(idOut(detail.id))}:PAYMENT`,
      source_type: "DISBURSEMENT",
      source_id: idOut(header.id),
      source_line_id: idOut(detail.id),
      source_leg: "PAYMENT",
      transaction_date: dateOnly(header.transaction_date),
      reference: coalesceText(header.doc_no, ""),
      description: coalesceText(detail.remarks, "Disbursement payment"),
      coa_id: idOut(detail.coa_id),
      debit: "0.00",
      credit: money2(detail.amount),
      adjusting_entry_id: null
    });
  }
  if (filter.kind === "source" || filter.coaId === 32) {
    for (const header of headerById.values()) {
      if (header.total_amount == null || header.paid_amount == null) continue;
      if (header.total_amount === "" || header.paid_amount === "") continue;
      const total = Number(header.total_amount);
      const paid = Number(header.paid_amount);
      if (!Number.isFinite(total) || !Number.isFinite(paid) || !(total > paid)) continue;
      rows.push({
        source_key: `DIS:${String(idOut(header.id))}:0:BALANCE`,
        source_type: "DISBURSEMENT",
        source_id: idOut(header.id),
        source_line_id: 0,
        source_leg: "BALANCE",
        transaction_date: dateOnly(header.transaction_date),
        reference: coalesceText(header.doc_no, ""),
        description: "Disbursement unpaid balance",
        coa_id: 32,
        debit: "0.00",
        credit: subMoney(header.total_amount, header.paid_amount),
        adjusting_entry_id: null
      });
    }
  }
  return rows;
}

const SALES_BRANCHES = [
  { leg: "RECEIVABLE", coaId: 4, description: "Sales invoice receivable" },
  { leg: "DISCOUNT", coaId: 888, description: "Sales invoice discount" },
  { leg: "REVENUE", coaId: 52, description: "Sales invoice revenue" },
  { leg: "VAT", coaId: 777, description: "Sales invoice VAT" },
  { leg: "COST", coaId: 53, description: "Sales invoice cost" },
  { leg: "INVENTORY", coaId: 8, description: "Sales invoice inventory" }
];

async function salesInvoiceRows(filter: PostedFilter, signal?: AbortSignal): Promise<PostedRow[]> {
  if (filter.kind === "source" && filter.sourceType !== "SALES_INVOICE") return [];
  const branches = filter.kind === "coa"
    ? SALES_BRANCHES.filter(branch => branch.coaId === filter.coaId)
    : SALES_BRANCHES;
  if (branches.length === 0) return [];

  let headers: RawRow[];
  if (filter.kind === "coa") {
    headers = await directusItems<RawRow>("sales_invoice", {
      "filter[transaction_status][_eq]": "Dispatched",
      fields: SALES_HEADER_FIELDS,
      limit: "-1"
    }, { signal });
  } else {
    headers = await fetchEq("sales_invoice", "invoice_id", filter.sourceId, SALES_HEADER_FIELDS, signal);
  }
  const headerById = new Map<string, RawRow>();
  for (const header of headers) {
    if (!ciEquals(header.transaction_status, "Dispatched")) continue;
    headerById.set(idKey(header.invoice_id), header);
  }
  if (headerById.size === 0) return [];

  // COST / INVENTORY: round(sum(quantity * priceA)) grouped by invoice,
  // joining sales_invoice_details.invoice_no = sales_invoice.invoice_id
  // and products.product_id. Inner joins drop unmatched details entirely;
  // SUM ignores NULL terms and stays NULL when every term is NULL.
  const costByInvoice = new Map<string, string | null>();
  if (branches.some(branch => branch.leg === "COST" || branch.leg === "INVENTORY")) {
    const details = await fetchIn(
      "sales_invoice_details", "invoice_no", [...headerById.keys()],
      "invoice_no,product_id,quantity", signal
    );
    const products = await fetchIn(
      "products", "product_id", details.map(detail => fk(detail.product_id)),
      "product_id,priceA", signal
    );
    const priceByProduct = new Map<string, RawRow>();
    for (const product of products) {
      const key = idKey(product.product_id);
      if (key && !priceByProduct.has(key)) priceByProduct.set(key, product);
    }
    interface CostGroup { sum: number; hasTerm: boolean }
    const groups = new Map<string, CostGroup>();
    for (const detail of details) {
      const invoiceKey = idKey(detail.invoice_no);
      if (!headerById.has(invoiceKey)) continue;
      const product = priceByProduct.get(idKey(detail.product_id));
      if (!product) continue;
      let group = groups.get(invoiceKey);
      if (!group) {
        group = { sum: 0, hasTerm: false };
        groups.set(invoiceKey, group);
      }
      const quantity = fk(detail.quantity);
      const price = fk(product.priceA);
      if (quantity == null || price == null || quantity === "" || price === "") continue;
      const termQuantity = Number(quantity);
      const termPrice = Number(price);
      if (!Number.isFinite(termQuantity) || !Number.isFinite(termPrice)) continue;
      group.sum += termQuantity * termPrice;
      group.hasTerm = true;
    }
    for (const [invoiceKey, group] of groups) {
      costByInvoice.set(invoiceKey, group.hasTerm ? money2(group.sum) : null);
    }
  }

  const rows: PostedRow[] = [];
  for (const header of headerById.values()) {
    const invoiceId = idOut(header.invoice_id);
    const invoiceKey = idKey(header.invoice_id);
    const date = dateOnly(header.invoice_date);
    const reference = coalesceText(header.invoice_no, "");
    const discount = Number(fk(header.discount_amount));
    const vat = Number(fk(header.vat_amount));
    for (const branch of branches) {
      let debit: string | null = "0.00";
      let credit: string | null = "0.00";
      if (branch.leg === "RECEIVABLE") {
        debit = addMoney(header.total_amount, header.vat_amount);
      } else if (branch.leg === "DISCOUNT") {
        if (!(Number.isFinite(discount) && discount > 0)) continue;
        debit = money2(header.discount_amount);
      } else if (branch.leg === "REVENUE") {
        credit = addMoney(header.total_amount, header.discount_amount);
      } else if (branch.leg === "VAT") {
        if (!(Number.isFinite(vat) && vat > 0)) continue;
        credit = money2(header.vat_amount);
      } else if (branch.leg === "COST") {
        if (!costByInvoice.has(invoiceKey)) continue;
        debit = costByInvoice.get(invoiceKey) ?? null;
      } else {
        if (!costByInvoice.has(invoiceKey)) continue;
        credit = costByInvoice.get(invoiceKey) ?? null;
      }
      rows.push({
        source_key: `SI:${String(invoiceId)}:0:${branch.leg}`,
        source_type: "SALES_INVOICE",
        source_id: invoiceId,
        source_line_id: 0,
        source_leg: branch.leg,
        transaction_date: date,
        reference,
        description: branch.description,
        coa_id: branch.coaId,
        debit,
        credit,
        adjusting_entry_id: null
      });
    }
  }
  return rows;
}

interface BankTotals {
  lineCount: number;
  debitCents: number;
  creditCents: number;
  hasDebit: boolean;
  hasCredit: boolean;
}

async function bankJournalRows(filter: PostedFilter, signal?: AbortSignal): Promise<PostedRow[]> {
  if (filter.kind === "source" && filter.sourceType !== "BANK_JOURNAL") return [];

  let headerRows: RawRow[];
  let journalIds: unknown[];
  if (filter.kind === "coa") {
    const candidateLines = await directusItems<RawRow>("bank_journal_lines", {
      "filter[coa_id][_eq]": String(filter.coaId),
      fields: BANK_LINE_FIELDS,
      limit: "-1"
    }, { signal });
    journalIds = candidateLines.map(line => fk(line.journal_entry_id));
    if (journalIds.length === 0) return [];
    headerRows = await fetchIn("bank_journal_entries", "id", journalIds, BANK_HEADER_FIELDS, signal);
  } else {
    journalIds = [filter.sourceId];
    headerRows = await fetchEq("bank_journal_entries", "id", filter.sourceId, BANK_HEADER_FIELDS, signal);
  }
  const headerById = new Map<string, RawRow>();
  for (const header of headerRows) {
    const status = upperText(header.status);
    if (status !== "POSTED" && status !== "REVERSED") continue;
    headerById.set(idKey(header.id), header);
  }
  if (headerById.size === 0) return [];

  const allLines = await fetchIn("bank_journal_lines", "journal_entry_id", journalIds, BANK_LINE_FIELDS, signal);

  const totalsByJournal = new Map<string, BankTotals>();
  for (const line of allLines) {
    const key = idKey(line.journal_entry_id);
    let totals = totalsByJournal.get(key);
    if (!totals) {
      totals = { lineCount: 0, debitCents: 0, creditCents: 0, hasDebit: false, hasCredit: false };
      totalsByJournal.set(key, totals);
    }
    totals.lineCount += 1;
    const debitCents = centsOf(line.debit);
    if (debitCents !== null) {
      totals.debitCents += debitCents;
      totals.hasDebit = true;
    }
    const creditCents = centsOf(line.credit);
    if (creditCents !== null) {
      totals.creditCents += creditCents;
      totals.hasCredit = true;
    }
  }

  const validJournals = new Set<string>();
  for (const [key, header] of headerById) {
    const totals = totalsByJournal.get(key);
    if (!totals) continue;
    const headerDebit = centsOf(header.total_debit);
    const headerCredit = centsOf(header.total_credit);
    const totalDebitRaw = fk(header.total_debit);
    if (
      totals.lineCount >= 2
      && totalDebitRaw != null
      && Number(totalDebitRaw) > 0
      && totals.hasDebit
      && totals.hasCredit
      && headerDebit !== null
      && headerCredit !== null
      && totals.debitCents === headerDebit
      && totals.creditCents === headerCredit
      && totals.debitCents === totals.creditCents
    ) {
      validJournals.add(key);
    }
  }
  if (validJournals.size === 0) return [];

  const rows: PostedRow[] = [];
  for (const line of allLines) {
    const key = idKey(line.journal_entry_id);
    if (!validJournals.has(key)) continue;
    if (filter.kind === "coa" && Number(fk(line.coa_id)) !== filter.coaId) continue;
    const header = headerById.get(key);
    if (!header) continue;
    rows.push({
      source_key: `BANK:${String(idOut(header.id))}:${String(idOut(line.id))}:DETAIL`,
      source_type: "BANK_JOURNAL",
      source_id: idOut(header.id),
      source_line_id: idOut(line.id),
      source_leg: "DETAIL",
      transaction_date: dateOnly(header.posting_date),
      reference: coalesceText(header.source_ref, header.je_no, ""),
      description: coalesceText(line.memo, header.description, ""),
      coa_id: idOut(line.coa_id),
      debit: money2(line.debit),
      credit: money2(line.credit),
      adjusting_entry_id: null
    });
  }
  return rows;
}

async function postedLedgerRows(filter: PostedFilter, signal?: AbortSignal): Promise<PostedRow[]> {
  if (filter.kind === "source") {
    switch (filter.sourceType) {
      case "ADJUSTING_ENTRY": return adjustingEntryRows(filter, signal);
      case "COLLECTION": return collectionRows(filter, signal);
      case "DISBURSEMENT": return disbursementRows(filter, signal);
      case "SALES_INVOICE": return salesInvoiceRows(filter, signal);
      case "BANK_JOURNAL": return bankJournalRows(filter, signal);
      default: return [];
    }
  }
  const parts = await Promise.all([
    adjustingEntryRows(filter, signal),
    collectionRows(filter, signal),
    disbursementRows(filter, signal),
    salesInvoiceRows(filter, signal),
    bankJournalRows(filter, signal)
  ]);
  return parts.flat();
}

// --- bank_reconciliation_gl_feed enrichment ----------------------------------

const DISBURSEMENT_VOID_STATUSES = new Set(["VOID", "VOIDED", "CANCELED", "CANCELLED", "DELETED"]);

async function enrichPostedRows(posted: PostedRow[], signal?: AbortSignal): Promise<RawRow[]> {
  if (posted.length === 0) return [];

  const aeIds: unknown[] = [];
  const disbursementIds: unknown[] = [];
  const paymentIds: unknown[] = [];
  const collectionIds: unknown[] = [];
  const collectionDetailIds: unknown[] = [];
  const journalIds: unknown[] = [];
  for (const row of posted) {
    if (row.source_type === "ADJUSTING_ENTRY") aeIds.push(row.source_id);
    if (row.source_type === "DISBURSEMENT") {
      disbursementIds.push(row.source_id);
      if (row.source_leg === "PAYMENT") paymentIds.push(row.source_line_id);
    }
    if (row.source_type === "COLLECTION") {
      collectionIds.push(row.source_id);
      collectionDetailIds.push(row.source_line_id);
    }
    if (row.source_type === "BANK_JOURNAL") journalIds.push(row.source_id);
  }

  const [aeRows, disbursementRowsJoin, paymentRows, collectionRowsJoin, collectionDetailRows, journalRowsJoin] =
    await Promise.all([
      fetchIn("adjusting_entries", "id", aeIds, "id,je_no,description", signal),
      fetchIn("disbursement", "id", disbursementIds, "id,payee,doc_no,is_deleted,deleted_at,status", signal),
      fetchIn("disbursement_payments", "id", paymentIds, "id,check_no,remarks,disbursement_id", signal),
      fetchIn("collection", "id", collectionIds, "id,collection_receipt_no,docNo,date_encoded", signal),
      fetchIn("collection_details", "id", collectionDetailIds, "id,check_no,chequeDate,remarks,customer_code,collection_id", signal),
      fetchIn("bank_journal_entries", "id", journalIds, "id,je_no,source_module,event_code,source_ref,reverses_je_no", signal)
    ]);

  const indexById = (rows: RawRow[]): Map<string, RawRow> => {
    const map = new Map<string, RawRow>();
    for (const row of rows) {
      const key = idKey(row.id);
      if (key && !map.has(key)) map.set(key, row);
    }
    return map;
  };
  const aeById = indexById(aeRows);
  const disbursementById = indexById(disbursementRowsJoin);
  const paymentById = indexById(paymentRows);
  const collectionById = indexById(collectionRowsJoin);
  const collectionDetailById = indexById(collectionDetailRows);
  const journalById = indexById(journalRowsJoin);

  const customerCodes = collectionDetailRows.map(row => fk(row.customer_code));
  const customerRows = await fetchIn("customer", "customer_code", customerCodes, "customer_code,customer_name", signal);
  const customerByCode = new Map<string, RawRow>();
  for (const row of customerRows) {
    const key = ciKey(row.customer_code);
    if (key && !customerByCode.has(key)) customerByCode.set(key, row);
  }

  // bank_check_events subquery: journal_entry_id -> the sole distinct
  // check_id (count(distinct check_id) = 1 yields min(check_id)).
  const eventRows = await fetchIn("bank_check_events", "journal_entry_id", journalIds, "journal_entry_id,check_id", signal);
  const checksByJournal = new Map<string, { distinct: Set<string>; representative: unknown }>();
  for (const row of eventRows) {
    if (row.journal_entry_id == null) continue;
    const checkKey = idKey(row.check_id);
    if (!checkKey) continue;
    const journalKey = idKey(row.journal_entry_id);
    let entry = checksByJournal.get(journalKey);
    if (!entry) {
      entry = { distinct: new Set<string>(), representative: fk(row.check_id) };
      checksByJournal.set(journalKey, entry);
    }
    entry.distinct.add(checkKey);
  }
  const soleCheckByJournal = new Map<string, unknown>();
  for (const [journalKey, entry] of checksByJournal) {
    if (entry.distinct.size === 1) soleCheckByJournal.set(journalKey, entry.representative);
  }

  const checkRows = await fetchIn("bank_checks", "id", [...soleCheckByJournal.values()], "id,check_no,direction,payee,payor", signal);
  const checkById = indexById(checkRows);

  // bank_deposit subquery: deposit_no -> slip_no only when the deposit_no
  // occurs exactly once (having count(0) = 1).
  const depositRefs: unknown[] = [];
  for (const row of posted) {
    if (row.source_type !== "BANK_JOURNAL") continue;
    const journal = journalById.get(idKey(row.source_id));
    if (!journal || !ciEquals(journal.source_module, "deposit")) continue;
    if (journal.source_ref != null) depositRefs.push(fk(journal.source_ref));
  }
  const depositRows = await fetchIn("bank_deposit", "deposit_no", depositRefs, "deposit_no,deposit_reference_no", signal);
  const slipByDepositNo = new Map<string, string | null>();
  {
    const grouped = new Map<string, { count: number; slip: string | null }>();
    for (const row of depositRows) {
      if (row.deposit_no == null) continue;
      const key = ciKey(row.deposit_no);
      const entry = grouped.get(key) ?? { count: 0, slip: null };
      entry.count += 1;
      entry.slip = textOrNull(row.deposit_reference_no);
      grouped.set(key, entry);
    }
    for (const [key, entry] of grouped) {
      if (entry.count === 1) slipByDepositNo.set(key, entry.slip);
    }
  }

  const rows: RawRow[] = [];
  for (const postedRow of posted) {
    const ae = postedRow.source_type === "ADJUSTING_ENTRY"
      ? aeById.get(idKey(postedRow.source_id)) ?? null
      : null;
    const disbursement = postedRow.source_type === "DISBURSEMENT"
      ? disbursementById.get(idKey(postedRow.source_id)) ?? null
      : null;
    let payment: RawRow | null = null;
    if (disbursement !== null && postedRow.source_leg === "PAYMENT") {
      const candidate = paymentById.get(idKey(postedRow.source_line_id)) ?? null;
      if (candidate && idKey(candidate.disbursement_id) === idKey(postedRow.source_id)) payment = candidate;
    }
    const collection = postedRow.source_type === "COLLECTION"
      ? collectionById.get(idKey(postedRow.source_id)) ?? null
      : null;
    let collectionDetail: RawRow | null = null;
    if (collection !== null) {
      const candidate = collectionDetailById.get(idKey(postedRow.source_line_id)) ?? null;
      if (candidate && idKey(candidate.collection_id) === idKey(postedRow.source_id)) collectionDetail = candidate;
    }
    const customer = collectionDetail !== null && fk(collectionDetail.customer_code) != null
      ? customerByCode.get(ciKey(collectionDetail.customer_code)) ?? null
      : null;
    const journal = postedRow.source_type === "BANK_JOURNAL"
      ? journalById.get(idKey(postedRow.source_id)) ?? null
      : null;
    const soleCheckId = journal !== null ? soleCheckByJournal.get(idKey(journal.id)) ?? null : null;
    const check = soleCheckId !== null ? checkById.get(idKey(soleCheckId)) ?? null : null;
    const slipNo = journal !== null && ciEquals(journal.source_module, "deposit") && journal.source_ref != null
      ? slipByDepositNo.get(ciKey(journal.source_ref)) ?? null
      : null;

    const transactionDate = postedRow.transaction_date !== null
      ? postedRow.transaction_date
      : (collection !== null ? dateOnly(collection.date_encoded) : null);

    // View WHERE filter 1: disbursement header (when joined) must not be
    // deleted/void. A missing header (disbursement === null) passes.
    if (disbursement !== null) {
      const deletedFlag = disbursement.is_deleted == null ? 0 : Number(fk(disbursement.is_deleted));
      const status = upperText(disbursement.status);
      if (
        deletedFlag !== 0
        || disbursement.deleted_at != null
        || status === null
        || DISBURSEMENT_VOID_STATUSES.has(status)
      ) {
        continue;
      }
    }
    // View WHERE filter 2: a collection check dated after the enriched
    // transaction date drops the row.
    const detailCheckNo = collectionDetail !== null ? mysqlTrim(collectionDetail.check_no) : null;
    if (detailCheckNo !== null && detailCheckNo !== "") {
      const chequeDate = collectionDetail !== null ? dateOnly(collectionDetail.chequeDate) : null;
      if (chequeDate !== null && transactionDate !== null && chequeDate > transactionDate) continue;
    }

    let reference: string | null;
    let description: string | null;
    if (postedRow.source_type === "DISBURSEMENT") {
      reference = coalesceText(trimOrNull(payment?.check_no), postedRow.reference);
      description = coalesceText(
        trimOrNull(disbursement?.payee),
        trimOrNull(payment?.remarks),
        postedRow.description
      );
    } else if (postedRow.source_type === "COLLECTION") {
      reference = coalesceText(
        trimOrNull(collectionDetail?.check_no),
        trimOrNull(collection?.collection_receipt_no),
        postedRow.reference
      );
      description = coalesceText(
        trimOrNull(customer?.customer_name),
        trimOrNull(collectionDetail?.remarks),
        postedRow.description
      );
    } else if (postedRow.source_type === "BANK_JOURNAL") {
      reference = coalesceText(trimOrNull(check?.check_no), trimOrNull(slipNo), postedRow.reference);
      const checkParty = check !== null
        ? (ciEquals(check.direction, "ISSUED") ? check.payee : check.payor)
        : null;
      description = coalesceText(trimOrNull(checkParty), postedRow.description);
    } else {
      reference = postedRow.reference;
      description = coalesceText(trimOrNull(postedRow.description), textOrNull(ae?.description), "");
    }

    let journalNo: string | null = null;
    if (postedRow.source_type === "ADJUSTING_ENTRY") {
      journalNo = textOrNull(ae?.je_no);
    } else if (postedRow.source_type === "BANK_JOURNAL") {
      journalNo = textOrNull(journal?.je_no);
    } else if (postedRow.source_type === "DISBURSEMENT") {
      const docNo = textOrNull(disbursement?.doc_no);
      journalNo = docNo === null ? null : `CD-${docNo}`;
    } else if (postedRow.source_type === "COLLECTION") {
      const docNo = textOrNull(collection?.docNo);
      journalNo = docNo === null ? null : `CR-${docNo}`;
    } else if (postedRow.source_type === "SALES_INVOICE") {
      journalNo = postedRow.reference === null ? null : `SI-${postedRow.reference}`;
    }

    rows.push({
      source_key: postedRow.source_key,
      source_type: postedRow.source_type,
      source_id: postedRow.source_id,
      source_line_id: postedRow.source_line_id,
      source_leg: postedRow.source_leg,
      transaction_date: transactionDate,
      reference,
      description,
      coa_id: postedRow.coa_id,
      debit: postedRow.debit,
      credit: postedRow.credit,
      adjusting_entry_id: postedRow.adjusting_entry_id,
      journal_no: journalNo,
      journal_module: journal !== null ? textOrNull(journal.source_module) : null,
      journal_event: journal !== null ? textOrNull(journal.event_code) : null,
      journal_reference: journal !== null ? textOrNull(journal.source_ref) : null,
      reverses_je_no: journal !== null ? trimOrNull(journal.reverses_je_no) : null
    });
  }
  return rows;
}

function compareSourceLineRows(left: RawRow, right: RawRow): number {
  const leftLine = left.source_line_id;
  const rightLine = right.source_line_id;
  if (leftLine == null && rightLine != null) return -1;
  if (leftLine != null && rightLine == null) return 1;
  if (leftLine != null && rightLine != null) {
    const leftNumber = Number(fk(leftLine));
    const rightNumber = Number(fk(rightLine));
    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber !== rightNumber) {
      return leftNumber - rightNumber;
    }
    const leftText = String(fk(leftLine));
    const rightText = String(fk(rightLine));
    if (leftText !== rightText) return leftText < rightText ? -1 : 1;
  }
  const leftLeg = left.source_leg == null ? "" : String(left.source_leg);
  const rightLeg = right.source_leg == null ? "" : String(right.source_leg);
  return leftLeg < rightLeg ? -1 : leftLeg > rightLeg ? 1 : 0;
}

export async function getLedgerFeed(periodId: number, signal?: AbortSignal): Promise<GlFeed> {
  const period = await loadPeriod(periodId, "id,bank_id,period_end,previous_period_id", signal);
  const bankId = positiveId(period.bank_id);
  const bank = bankId === null
    ? null
    : await directusItem<BankRow>("bank_accounts", bankId, { fields: "bank_id,gl_coa_id", signal });
  if (!bank) throw new BankReconciliationRequestError(404, "Bank account not found.");
  const end = dateOnly(period.period_end);
  if (!end) throw new BankReconciliationRequestError(400, "Set the period end date first.");
  const glCoaId = positiveId(bank.gl_coa_id);
  if (!glCoaId) {
    throw new BankReconciliationRequestError(400, "Set a valid dedicated Cash in Bank GL account in Bank Account Onboarding.");
  }
  let start = `${end.slice(0, 8)}01`;
  if (period.previous_period_id != null) {
    const previous = await loadPeriod(Number(period.previous_period_id), "id,period_end", signal);
    const previousEnd = dateOnly(previous.period_end);
    if (!previousEnd) throw new BankReconciliationRequestError(400, "Set the period end date first.");
    start = plusOneDay(previousEnd);
  }

  const links = await directusItems<LinkRow>("bank_reconciliation_gl_links", {
    "filter[period_id][_eq]": String(periodId),
    fields: "adjusting_entry_id",
    limit: "-1"
  }, { signal });
  const excluded = new Set(
    links.map(link => positiveId(link.adjusting_entry_id)).filter((value): value is number => value !== null)
  );

  const posted = await postedLedgerRows({ kind: "coa", coaId: glCoaId }, signal);
  const enriched = await enrichPostedRows(posted, signal);
  const rows = enriched.filter(row => {
    if (numberValue(row.coa_id) !== glCoaId) return false;
    const transactionDate = row.transaction_date == null ? null : String(row.transaction_date).slice(0, 10);
    return transactionDate === null || transactionDate <= end;
  });
  const filtered = rows.filter(row =>
    row.adjusting_entry_id == null || !excluded.has(Number(row.adjusting_entry_id))
  );
  filtered.sort(compareFeedRows);
  return { start, end, coaId: glCoaId, rows: filtered };
}

interface FrozenLedger {
  rawLedger: RawRow[];
  cashCoa: unknown;
}

// FM equivalent of ERP BankReconciliationSnapshots.load for the pieces
// ledgerSource needs: loadClosedPeriod (snapshots.ts) returns only the
// saved period projection, so the closure snapshot's rawLedger and the
// frozen bank's glCoaId are read here the same way ledger.ts
// (closureLedger) reads them. Validations and messages match
// loadClosedPeriod exactly.
async function loadFrozenLedger(
  period: PeriodRow,
  closureId: number | null,
  signal?: AbortSignal
): Promise<FrozenLedger | null> {
  if (closureId === null && text(period.status) !== "CLOSED") return null;
  const chosen = closureId ?? positiveId(period.current_closure_id);
  if (chosen === null) {
    throw new BankReconciliationRequestError(
      409,
      "This closed period has no preserved snapshot. Its history cannot be reconstructed from current GL data."
    );
  }
  const closure = await directusItem<ClosureRow>("bank_reconciliation_closures", chosen, {
    fields: "id,period_id,schema_version,snapshot",
    signal
  });
  if (!closure || positiveId(closure.period_id) !== Number(period.id)) {
    throw new BankReconciliationRequestError(404, "Closure revision not found.");
  }
  if (Number(closure.schema_version) !== 1) {
    throw new BankReconciliationRequestError(409, "This closure snapshot version is not supported.");
  }
  const snapshot = objectValue(closure.snapshot);
  const savedBank = objectValue(objectValue(snapshot?.period)?.bank);
  return {
    rawLedger: Array.isArray(snapshot?.rawLedger) ? snapshot.rawLedger as RawRow[] : [],
    cashCoa: savedBank?.glCoaId
  };
}

// Mirror of ERP BankReconciliationLedgerFeed.source(row).
function ledgerSource(row: RawRow): LedgerJournalReference | null {
  if (row.source_key == null || row.source_type == null || row.source_id == null || row.source_line_id == null) {
    return null;
  }
  return {
    type: text(row.source_type),
    journalId: text(row.source_id),
    lineId: text(row.source_line_id),
    leg: text(row.source_leg),
    journalNumber: row.source_journal_no == null ? null : String(row.source_journal_no)
  };
}

export async function getLedgerSource(
  periodId: number,
  lineId: number,
  closureId: number | null,
  signal?: AbortSignal
): Promise<LedgerJournalDetails> {
  const period = await loadPeriod(periodId, "id,status,current_closure_id,cash_coa_id", signal);
  const frozen = await loadFrozenLedger(period, closureId, signal);
  let cashCoa: unknown = period.cash_coa_id;
  let row: RawRow | null;
  if (frozen === null) {
    const rows = await directusItems<RawRow>("bank_reconciliation_ledger_lines", {
      "filter[period_id][_eq]": String(periodId),
      "filter[id][_eq]": String(lineId),
      "filter[is_current][_eq]": "1",
      "filter[deleted_at][_null]": "true",
      fields: LEDGER_SOURCE_FIELDS,
      limit: "1"
    }, { signal });
    row = rows[0] ?? null;
  } else {
    cashCoa = frozen.cashCoa;
    row = frozen.rawLedger.find(item =>
      numberValue(item.id) === lineId && flag(item.is_current) && item.deleted_at == null
    ) ?? null;
  }

  const source = row === null ? null : ledgerSource(row);
  if (
    source !== null
    && (cashCoa == null || cashCoa === "")
    && frozen === null
    && row !== null
    && row.carried_from_period_id != null
  ) {
    const carried = await loadPeriod(Number(row.carried_from_period_id), "id,cash_coa_id", signal);
    cashCoa = carried.cash_coa_id;
  }
  if (row === null || source === null || cashCoa == null || cashCoa === "") {
    throw new BankReconciliationRequestError(404, "This Books line has no linked GL journal.");
  }

  const posted = await postedLedgerRows(
    { kind: "source", sourceType: String(row.source_type), sourceId: row.source_id },
    signal
  );
  const journal = await enrichPostedRows(posted, signal);
  journal.sort(compareSourceLineRows);
  const account = Number(cashCoa);
  const selectedIndex = journal.findIndex(item =>
    numberValue(item.coa_id) === account
    && item.source_key != null
    && String(item.source_key) === String(row.source_key)
  );
  if (selectedIndex < 0) {
    throw new BankReconciliationRequestError(404, "The linked cash line is no longer available in the posted GL.");
  }
  const selected = journal[selectedIndex];
  source.journalNumber = selected.journal_no == null ? null : String(selected.journal_no);

  const coaIds = [...new Set(
    journal.map(item => positiveId(item.coa_id)).filter((value): value is number => value !== null)
  )];
  const accounts = coaIds.length > 0
    ? await directusItems<AccountRow>("chart_of_accounts", {
      "filter[coa_id][_in]": coaIds.join(","),
      fields: "coa_id,gl_code,account_title",
      limit: "-1"
    }, { signal })
    : [];
  const accountById = new Map(accounts.map(accountRow => [numberValue(accountRow.coa_id), accountRow]));

  return {
    journal: source,
    date: dateOnly(selected.transaction_date) ?? "",
    reference: text(selected.reference),
    lines: journal.map((item, index) => {
      const accountRow = accountById.get(numberValue(item.coa_id));
      return {
        lineId: text(item.source_line_id),
        leg: text(item.source_leg),
        accountCode: text(accountRow?.gl_code),
        accountName: text(accountRow?.account_title),
        description: text(item.description),
        debit: money(item.debit) ?? "0.00",
        credit: money(item.credit) ?? "0.00",
        selected: index === selectedIndex
      };
    })
  };
}
