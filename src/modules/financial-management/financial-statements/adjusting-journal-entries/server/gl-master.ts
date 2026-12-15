import "server-only";

import { directusItems } from "./directus";

export type Row = Record<string, unknown>;

/** Resolve a Directus FK value that may arrive as a scalar id or a nested relation object. */
export function fk(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object") {
    const record = value as Row;
    if (record.type === "Buffer" && Array.isArray(record.data)) {
      const first = record.data[0];
      return typeof first === "number" && Number.isSafeInteger(first) && first > 0 ? first : null;
    }
    for (const key of ["id", "coa_id", "user_id", "department_id", "division_id", "invoice_id", "product_id", "company_id"]) {
      if (key in record) return fk(record[key]);
    }
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function enabled(value: unknown): boolean {
  if (value !== null && typeof value === "object") {
    const buffer = value as { type?: unknown; data?: unknown };
    if (buffer.type === "Buffer" && Array.isArray(buffer.data)) return buffer.data[0] === 1;
    return false;
  }
  return value === true || value === 1 || value === "1";
}

export function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
}

export function dateOnly(value: unknown): string | null {
  const raw = value === null || value === undefined ? "" : String(value).trim();
  return raw ? raw.slice(0, 10) : null;
}

export function dateTimeText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  // Mirror Java LocalDateTime JSON (naive "2026-10-20T07:00:00"): Directus appends
  // ".000Z", which browsers would parse as UTC and shift +8h when shown in PHT.
  let text = raw.replace(" ", "T").replace(/(Z|[+-]\d{2}:?\d{2})$/, "");
  const fraction = /\.(\d+)$/.exec(text);
  if (fraction) {
    const trimmed = fraction[1].replace(/0+$/, "");
    text = trimmed ? `${text.slice(0, -fraction[0].length)}.${trimmed}` : text.slice(0, -fraction[0].length);
  }
  return text;
}

/** Exact decimal -> BigInt cents conversion (half-up), mirroring Java BigDecimal setScale(2, HALF_UP). */
export function centsOf(value: unknown): bigint {
  if (value === null || value === undefined || value === "") return 0n;
  if (typeof value === "bigint") return value * 100n;
  const raw = String(value).trim().replaceAll(",", "");
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match || (!match[2] && !match[3])) return 0n;
  const sign = match[1] === "-" ? -1n : 1n;
  const digits = BigInt(`${match[2] || "0"}${match[3] || ""}` || "0");
  // value = digits * 10^(exp - fracLen); cents = value * 100, rounded half-up on magnitude.
  const exponent = BigInt(match[4] ? Number(match[4]) : 0) - BigInt((match[3] || "").length) + 2n;
  let cents: bigint;
  if (exponent >= 0n) {
    cents = digits * 10n ** exponent;
  } else {
    const divisor = 10n ** -exponent;
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    cents = remainder * 2n >= divisor ? quotient + 1n : quotient;
  }
  return sign * cents;
}

export function moneyString(cents: bigint): string {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  return `${negative ? "-" : ""}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
}

/** API amounts mirror Java BigDecimal JSON numbers (e.g. 123.45), derived from exact cents. */
export function moneyNumber(cents: bigint): number {
  return Number(moneyString(cents));
}

export async function fetchAllRows(
  collection: string,
  filter: Row | null,
  fields: string,
  sort?: string
): Promise<Row[]> {
  const rows: Row[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const params = new URLSearchParams({ fields, limit: String(pageSize), offset: String(offset) });
    if (filter) params.set("filter", JSON.stringify(filter));
    if (sort) params.set("sort", sort);
    const page = await directusItems<Row>(collection, params);
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function fetchTopRows(
  collection: string,
  filter: Row | null,
  fields: string,
  sort: string,
  limit: number
): Promise<Row[]> {
  const params = new URLSearchParams({ fields, limit: String(limit), sort });
  if (filter) params.set("filter", JSON.stringify(filter));
  return directusItems<Row>(collection, params);
}

export async function fetchRowsByIds(
  collection: string,
  pkField: string,
  ids: readonly number[],
  fields: string,
  sort?: string
): Promise<Row[]> {
  const unique = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))];
  const rows: Row[] = [];
  for (let start = 0; start < unique.length; start += 100) {
    const chunk = unique.slice(start, start + 100);
    rows.push(
      ...(await fetchAllRows(collection, { [pkField]: { _in: chunk } }, fields, sort))
    );
  }
  return rows;
}

async function fetchCoas(ids: readonly number[]): Promise<Map<number, Row>> {
  const rows = await fetchRowsByIds("chart_of_accounts", "coa_id", ids, "coa_id,gl_code,account_title");
  return new Map(rows.map((row) => [fk(row.coa_id) as number, row]));
}

function distinct(values: readonly (number | null)[]): number[] {
  return [...new Set(values.filter((value): value is number => value !== null))];
}

export interface GlRow {
  jeGroupCounter: number | null;
  jeNo: string;
  sourceModule: string | null;
  transactionRef: string | null;
  transactionDate: string | null;
  description: string | null;
  status: string | null;
  division: string | null;
  divisionName: string | null;
  department: string | null;
  departmentName: string | null;
  creator: string | null;
  coaId: number | null;
  accountNumber: string | null;
  accountTitle: string | null;
  debitCents: bigint;
  creditCents: bigint;
}

export interface GlSummary {
  jeGroupCounter: number | null;
  jeNo: string;
  sourceModule: string | null;
  transactionRef: string | null;
  transactionDate: string | null;
  description: string | null;
  status: string | null;
}

const SALES_FIELDS = "invoice_id,invoice_no,invoice_date,total_amount,vat_amount,discount_amount,transaction_status";
const DISBURSEMENT_FIELDS = "id,doc_no,transaction_date,total_amount,paid_amount,status,isPosted";
const COLLECTION_FIELDS = "id,docNo,collection_date,date_encoded,isPosted,isCancelled";
const ADJUSTMENT_FIELDS =
  "id,je_no,transaction_date,description,status,reference,entry_origin,creator,division,department,source_module,source_transaction_ref,source_transaction_date";

async function divisionInfo(branchDivisionIds: readonly (number | null)[]): Promise<Map<number, string | null>> {
  const ids = distinct(branchDivisionIds);
  if (!ids.length) return new Map();
  const rows = await fetchRowsByIds("division", "division_id", ids, "division_id,division_name");
  return new Map(rows.map((row) => [fk(row.division_id) as number, text(row.division_name)]));
}

/** Sales-invoice branch -> division, mirroring the master view's invoice_branch/branch_lookup joins. */
async function salesBranchDivisions(invoiceNos: readonly string[]): Promise<Map<string, { division: string | null; divisionName: string | null }>> {
  const result = new Map<string, { division: string | null; divisionName: string | null }>();
  if (!invoiceNos.length) return result;
  let headers: Row[] = [];
  try {
    headers = await fetchAllRows(
      "sales_invoice",
      { invoice_no: { _in: [...new Set(invoiceNos)] } },
      "invoice_no,branch_id"
    );
  } catch {
    return result;
  }
  const branchByInvoice = new Map<string, number[]>();
  for (const row of headers) {
    const key = text(row.invoice_no);
    if (!key) continue;
    const branch = fk(row.branch_id);
    branchByInvoice.set(key, [...(branchByInvoice.get(key) ?? []), branch ?? -1]);
  }
  const branchIds: number[] = [];
  const resolved = new Map<string, number>();
  for (const [invoiceNo, branches] of branchByInvoice) {
    if (branches.every((branch) => branch > 0) && new Set(branches).size === 1) {
      resolved.set(invoiceNo, branches[0]);
      branchIds.push(branches[0]);
    }
  }
  if (!branchIds.length) return result;
  const branchRows = await fetchRowsByIds("branches", "id", branchIds, "id,division_id");
  const divisionByBranch = new Map<number, number | null>();
  for (const row of branchRows) {
    const branchId = fk(row.id);
    if (branchId !== null) divisionByBranch.set(branchId, fk(row.division_id));
  }
  const names = await divisionInfo([...divisionByBranch.values()]);
  for (const [invoiceNo, branchId] of resolved) {
    const divisionId = divisionByBranch.get(branchId) ?? null;
    result.set(invoiceNo, {
      division: divisionId === null ? null : String(divisionId),
      divisionName: divisionId === null ? null : (names.get(divisionId) ?? null),
    });
  }
  return result;
}

/** Collection branch -> division via collection_details -> sales_invoice.branch_id (all rows must agree). */
async function collectionBranchDivisions(
  collectionIds: readonly number[]
): Promise<Map<number, { division: string | null; divisionName: string | null }>> {
  const result = new Map<number, { division: string | null; divisionName: string | null }>();
  if (!collectionIds.length) return result;
  let details: Row[] = [];
  try {
    details = await fetchRowsByIds("collection_details", "collection_id", collectionIds, "collection_id,invoice_id");
  } catch {
    return result;
  }
  const invoiceIds = distinct(details.map((row) => fk(row.invoice_id)));
  let invoices: Row[] = [];
  try {
    invoices = invoiceIds.length
      ? await fetchRowsByIds("sales_invoice", "invoice_id", invoiceIds, "invoice_id,branch_id")
      : [];
  } catch {
    return result;
  }
  const branchByInvoice = new Map<number, number | null>();
  for (const row of invoices) {
    const invoiceId = fk(row.invoice_id);
    if (invoiceId !== null) branchByInvoice.set(invoiceId, fk(row.branch_id));
  }
  const branchesByCollection = new Map<number, (number | null)[]>();
  for (const detail of details) {
    const collectionId = fk(detail.collection_id);
    if (collectionId === null) continue;
    const invoiceId = fk(detail.invoice_id);
    const branch = invoiceId === null ? null : (branchByInvoice.get(invoiceId) ?? null);
    branchesByCollection.set(collectionId, [...(branchesByCollection.get(collectionId) ?? []), branch]);
  }
  const resolved = new Map<number, number>();
  for (const [collectionId, branches] of branchesByCollection) {
    const present = branches.filter((branch): branch is number => branch !== null);
    if (present.length === branches.length && branches.length > 0 && new Set(present).size === 1) {
      resolved.set(collectionId, present[0]);
    }
  }
  if (!resolved.size) return result;
  const branchRows = await fetchRowsByIds("branches", "id", [...resolved.values()], "id,division_id");
  const divisionByBranch = new Map<number, number | null>();
  for (const row of branchRows) {
    const branchId = fk(row.id);
    if (branchId !== null) divisionByBranch.set(branchId, fk(row.division_id));
  }
  const names = await divisionInfo([...divisionByBranch.values()]);
  for (const [collectionId, branchId] of resolved) {
    const divisionId = divisionByBranch.get(branchId) ?? null;
    result.set(collectionId, {
      division: divisionId === null ? null : String(divisionId),
      divisionName: divisionId === null ? null : (names.get(divisionId) ?? null),
    });
  }
  return result;
}

/** Petty-cash system adjustments carry branch_id; division falls back to that branch's division. */
async function adjustmentBranchDivisions(
  entries: readonly Row[]
): Promise<Map<number, { division: string | null; divisionName: string | null }>> {
  const result = new Map<number, { division: string | null; divisionName: string | null }>();
  const relevant = entries.filter(
    (row) => text(row.entry_origin) === "SYSTEM" && text(row.source_module) === "PETTY_CASH"
  );
  if (!relevant.length) return result;
  let rows: Row[] = [];
  try {
    rows = await fetchRowsByIds(
      "adjusting_entries",
      "id",
      relevant.map((row) => fk(row.id) ?? 0),
      "id,branch_id"
    );
  } catch {
    return result;
  }
  const branchByEntry = new Map<number, number | null>();
  for (const row of rows) {
    const id = fk(row.id);
    if (id !== null) branchByEntry.set(id, fk(row.branch_id));
  }
  const branchIds = distinct([...branchByEntry.values()]);
  if (!branchIds.length) return result;
  let branchRows: Row[] = [];
  try {
    branchRows = await fetchRowsByIds("branches", "id", branchIds, "id,division_id");
  } catch {
    return result;
  }
  const divisionByBranch = new Map<number, number | null>();
  for (const row of branchRows) {
    const branchId = fk(row.id);
    if (branchId !== null) divisionByBranch.set(branchId, fk(row.division_id));
  }
  const names = await divisionInfo([...divisionByBranch.values()]);
  for (const [entryId, branchId] of branchByEntry) {
    if (branchId === null) continue;
    const divisionId = divisionByBranch.get(branchId) ?? null;
    result.set(entryId, {
      division: divisionId === null ? null : String(divisionId),
      divisionName: divisionId === null ? null : (names.get(divisionId) ?? null),
    });
  }
  return result;
}

async function salesCostByInvoice(invoiceIds: readonly number[]): Promise<Map<number, bigint | null>> {
  const result = new Map<number, bigint | null>();
  if (!invoiceIds.length) return result;
  const details = await fetchRowsByIds(
    "sales_invoice_details",
    "invoice_no",
    invoiceIds,
    "invoice_no,product_id,quantity"
  );
  if (!details.length) return result;
  const products = await fetchRowsByIds(
    "products",
    "product_id",
    details.map((row) => fk(row.product_id) ?? 0),
    "product_id,priceA"
  );
  const priceByProduct = new Map<number, bigint>();
  for (const product of products) {
    const productId = fk(product.product_id);
    if (productId !== null && product.priceA !== null && product.priceA !== undefined) {
      priceByProduct.set(productId, centsOf(product.priceA));
    }
  }
  for (const detail of details) {
    const invoiceId = fk(detail.invoice_no);
    const productId = fk(detail.product_id);
    if (invoiceId === null || productId === null || !priceByProduct.has(productId)) continue;
    const term = centsOf(Number(detail.quantity ?? 0) * Number(priceByProduct.get(productId)) / 100);
    const current = result.get(invoiceId);
    result.set(invoiceId, (current ?? 0n) + term);
  }
  return result;
}

async function buildSalesRows(headers: readonly Row[]): Promise<GlRow[]> {
  const dispatched = headers.filter((row) => (text(row.transaction_status) ?? "").toLowerCase() === "dispatched");
  if (!dispatched.length) return [];
  const [coas, costs, branches] = await Promise.all([
    fetchCoas([4, 888, 52, 777, 53, 8]),
    salesCostByInvoice(dispatched.map((row) => fk(row.invoice_id) ?? 0)),
    salesBranchDivisions(dispatched.map((row) => text(row.invoice_no) ?? "")),
  ]);
  const rows: GlRow[] = [];
  for (const header of dispatched) {
    const invoiceNo = text(header.invoice_no) ?? "";
    const invoiceId = fk(header.invoice_id);
    const base: Omit<GlRow, "coaId" | "accountNumber" | "accountTitle" | "debitCents" | "creditCents"> = {
      jeGroupCounter: null,
      jeNo: `SI-${invoiceNo}`,
      sourceModule: "Sales Invoice",
      transactionRef: invoiceNo || null,
      transactionDate: dateOnly(header.invoice_date),
      description: `Sales Invoice Reference: ${invoiceNo}`,
      status: text(header.transaction_status),
      division: branches.get(invoiceNo)?.division ?? null,
      divisionName: branches.get(invoiceNo)?.divisionName ?? null,
      department: null,
      departmentName: null,
      creator: null,
    };
    const push = (coaId: number, titleOverride: string | null, debitCents: bigint, creditCents: bigint) => {
      const coa = coas.get(coaId);
      rows.push({
        ...base,
        coaId,
        accountNumber: coa ? text(coa.gl_code) : null,
        accountTitle: titleOverride ?? (coa ? text(coa.account_title) : null),
        debitCents,
        creditCents,
      });
    };
    const total = centsOf(header.total_amount);
    const vat = centsOf(header.vat_amount);
    const discount = centsOf(header.discount_amount);
    push(4, null, total + vat, 0n);
    if (discount > 0n) push(888, "Sales Discounts", discount, 0n);
    push(52, "Sales Revenue", 0n, total + discount);
    if (vat > 0n) push(777, "Output VAT Payable", 0n, vat);
    if (invoiceId !== null && costs.has(invoiceId)) {
      const cost = costs.get(invoiceId) ?? 0n;
      push(53, "Cost of Goods Sold", cost, 0n);
      push(8, null, 0n, cost);
    }
  }
  return rows;
}

async function buildDisbursementRows(headers: readonly Row[]): Promise<GlRow[]> {
  if (!headers.length) return [];
  const ids = headers.map((row) => fk(row.id) ?? 0);
  const [payables, payments, coas] = await Promise.all([
    fetchRowsByIds("disbursement_payables", "disbursement_id", ids, "disbursement_id,coa_id,amount"),
    fetchRowsByIds("disbursement_payments", "disbursement_id", ids, "disbursement_id,coa_id,amount"),
    fetchCoas([32]),
  ]);
  const coaIds = distinct([
    ...payables.map((row) => fk(row.coa_id)),
    ...payments.map((row) => fk(row.coa_id)),
  ]);
  const detailCoas = coaIds.length ? await fetchCoas(coaIds) : coas;
  const rows: GlRow[] = [];
  for (const header of headers) {
    const id = fk(header.id);
    const docNo = text(header.doc_no) ?? "";
    const base: Omit<GlRow, "coaId" | "accountNumber" | "accountTitle" | "debitCents" | "creditCents"> = {
      jeGroupCounter: null,
      jeNo: `CD-${docNo}`,
      sourceModule: "Disbursement",
      transactionRef: docNo || null,
      transactionDate: dateOnly(header.transaction_date),
      description: `Disbursement Reference: ${docNo}`,
      status: "Posted",
      division: null,
      divisionName: null,
      department: null,
      departmentName: null,
      creator: null,
    };
    const push = (coaId: number | null, titleOverride: string | null, debitCents: bigint, creditCents: bigint) => {
      const coa = coaId === null ? undefined : detailCoas.get(coaId) ?? coas.get(coaId);
      rows.push({
        ...base,
        coaId,
        accountNumber: coa ? text(coa.gl_code) : null,
        accountTitle: titleOverride ?? (coa ? text(coa.account_title) : null),
        debitCents,
        creditCents,
      });
    };
    for (const line of payables) {
      if (fk(line.disbursement_id) === id) push(fk(line.coa_id), null, centsOf(line.amount), 0n);
    }
    for (const line of payments) {
      if (fk(line.disbursement_id) === id) push(fk(line.coa_id), null, 0n, centsOf(line.amount));
    }
    const payableBalance = centsOf(header.total_amount) - centsOf(header.paid_amount);
    if (payableBalance > 0n) push(32, "Accounts Payable", 0n, payableBalance);
  }
  return rows;
}

async function buildCollectionRows(headers: readonly Row[]): Promise<GlRow[]> {
  if (!headers.length) return [];
  const ids = headers.map((row) => fk(row.id) ?? 0);
  const details = await fetchRowsByIds(
    "collection_details",
    "collection_id",
    ids,
    "collection_id,type,amount"
  );
  const [coas, branches] = await Promise.all([
    fetchCoas(distinct(details.map((row) => fk(row.type)))),
    collectionBranchDivisions(ids),
  ]);
  const arCoa = coas.get(4) ?? (await fetchCoas([4])).get(4);
  const rows: GlRow[] = [];
  for (const header of headers) {
    const id = fk(header.id);
    const docNo = text(header.docNo) ?? "";
    const base: Omit<GlRow, "coaId" | "accountNumber" | "accountTitle" | "debitCents" | "creditCents"> = {
      jeGroupCounter: null,
      jeNo: `CR-${docNo}`,
      sourceModule: "Collection",
      transactionRef: docNo || null,
      transactionDate: dateOnly(header.collection_date),
      description: `Collection Reference: ${docNo}`,
      status: enabled(header.isCancelled) ? "Cancelled" : enabled(header.isPosted) ? "Posted" : "Unposted",
      division: id === null ? null : (branches.get(id)?.division ?? null),
      divisionName: id === null ? null : (branches.get(id)?.divisionName ?? null),
      department: null,
      departmentName: null,
      creator: null,
    };
    for (const detail of details) {
      if (fk(detail.collection_id) !== id) continue;
      const coaId = fk(detail.type);
      const coa = coaId === null ? undefined : coas.get(coaId);
      const amount = centsOf(detail.amount);
      rows.push({
        ...base,
        coaId,
        accountNumber: coa ? text(coa.gl_code) : null,
        accountTitle: coa ? text(coa.account_title) : null,
        debitCents: amount,
        creditCents: 0n,
      });
      rows.push({
        ...base,
        coaId: 4,
        accountNumber: arCoa ? text(arCoa.gl_code) : null,
        accountTitle: "Accounts Receivable",
        debitCents: 0n,
        creditCents: amount,
      });
    }
  }
  return rows;
}

async function buildAdjustmentRows(entries: readonly Row[]): Promise<GlRow[]> {
  const posted = entries.filter((row) => text(row.status) === "Posted");
  if (!posted.length) return [];
  const ids = posted.map((row) => fk(row.id) ?? 0);
  const details = await fetchRowsByIds(
    "adjusting_entry_details",
    "aje_id",
    ids,
    "id,aje_id,coa_id,debit,credit,department_id",
    "id"
  );
  const [coas, divisions, departments, users, branches] = await Promise.all([
    fetchCoas(distinct(details.map((row) => fk(row.coa_id)))),
    divisionInfo(posted.map((row) => fk(row.division))),
    fetchRowsByIds(
      "department",
      "department_id",
      distinct([
        ...posted.map((row) => fk(row.department)),
        ...details.map((row) => fk(row.department_id)),
      ]),
      "department_id,department_name"
    ),
    fetchRowsByIds(
      "user",
      "user_id",
      distinct(posted.map((row) => fk(row.creator))),
      "user_id,user_fname,user_mname,user_lname"
    ),
    adjustmentBranchDivisions(posted),
  ]);
  const departmentNames = new Map<number, string | null>(
    departments.map((row) => [fk(row.department_id) as number, text(row.department_name)])
  );
  const userById = new Map<number, Row>(users.map((row) => [fk(row.user_id) as number, row]));
  const rows: GlRow[] = [];
  for (const entry of posted) {
    const entryId = fk(entry.id);
    const divisionId = fk(entry.division);
    const branchDivision = entryId === null ? undefined : branches.get(entryId);
    const creator = entryId === null ? undefined : userById.get(fk(entry.creator) ?? -1);
    const creatorName = creator
      ? [creator.user_fname, creator.user_mname, creator.user_lname]
          .filter((part) => part !== null && part !== undefined)
          .map((part) => String(part))
          .join(" ")
          .trim() || null
      : null;
    const reference = text(entry.reference);
    for (const detail of details) {
      if (fk(detail.aje_id) !== entryId) continue;
      const departmentId = fk(detail.department_id) ?? fk(entry.department);
      const coaId = fk(detail.coa_id);
      const coa = coaId === null ? undefined : coas.get(coaId);
      rows.push({
        jeGroupCounter: null,
        jeNo: text(entry.je_no) ?? "",
        sourceModule: "Adjusting Entry",
        transactionRef: reference ?? text(entry.source_transaction_ref) ?? text(entry.je_no),
        transactionDate: dateOnly(entry.transaction_date),
        description: text(entry.description) ?? (entry.description == null ? null : String(entry.description)),
        status: text(entry.status),
        division:
          divisionId !== null ? String(divisionId) : (branchDivision?.division ?? null),
        divisionName:
          (divisionId !== null ? (divisions.get(divisionId) ?? null) : null) ??
          branchDivision?.divisionName ??
          null,
        department: departmentId === null ? null : String(departmentId),
        departmentName: departmentId === null ? null : (departmentNames.get(departmentId) ?? null),
        creator: creatorName,
        coaId,
        accountNumber: coa ? text(coa.gl_code) : null,
        accountTitle: coa ? text(coa.account_title) : null,
        debitCents: centsOf(detail.debit),
        creditCents: centsOf(detail.credit),
      });
    }
  }
  return rows;
}

interface GlPair {
  date: string | null;
  jeNo: string;
}

/**
 * Distinct (transaction_date, je_no) pairs across the whole master view.
 * COST NOTE: je_group_counter is a DENSE_RANK over every ledger entry, so this
 * scans je_no+date for all four sources (paginated, with existence checks for
 * disbursement/collection/adjustment rows the views actually emit). It is
 * O(total journal lines) distinct pairs in memory — correct at dummy scale,
 * and cheaper than materializing every GL row with amounts/accounts.
 */
async function glPairs(): Promise<Map<string, number>> {
  const pairs = new Map<string, GlPair>();
  const add = (date: string | null, jeNo: string) => {
    if (!jeNo) return;
    pairs.set(`${date ?? ""}\u0000${jeNo}`, { date, jeNo });
  };

  const sales = await fetchAllRows("sales_invoice", { transaction_status: { _eq: "Dispatched" } }, "invoice_no,invoice_date");
  for (const row of sales) {
    const invoiceNo = text(row.invoice_no);
    if (invoiceNo) add(dateOnly(row.invoice_date), `SI-${invoiceNo}`);
  }

  const disbursements = await fetchAllRows("disbursement", null, "id,doc_no,total_amount,paid_amount");
  const disbIds = disbursements.map((row) => fk(row.id) ?? 0);
  const [payableIds, paymentIds] = await Promise.all([
    fetchRowsByIds("disbursement_payables", "disbursement_id", disbIds, "disbursement_id"),
    fetchRowsByIds("disbursement_payments", "disbursement_id", disbIds, "disbursement_id"),
  ]);
  const withLines = new Set<number>([
    ...payableIds.map((row) => fk(row.disbursement_id) ?? -1),
    ...paymentIds.map((row) => fk(row.disbursement_id) ?? -1),
  ]);
  // transaction_date is needed per disbursement; fetch it with the header fields above is not
  // included to keep the pair scan narrow, so re-read dates only for qualifying doc numbers.
  const qualifying = disbursements.filter(
    (row) =>
      (fk(row.id) !== null && withLines.has(fk(row.id) as number)) ||
      centsOf(row.total_amount) - centsOf(row.paid_amount) > 0n
  );
  if (qualifying.length) {
    const dated = await fetchRowsByIds(
      "disbursement",
      "id",
      qualifying.map((row) => fk(row.id) ?? 0),
      "id,doc_no,transaction_date"
    );
    for (const row of dated) {
      const docNo = text(row.doc_no);
      if (docNo) add(dateOnly(row.transaction_date), `CD-${docNo}`);
    }
  }

  const collections = await fetchAllRows("collection", null, "id,docNo");
  const collectionDetails = await fetchRowsByIds(
    "collection_details",
    "collection_id",
    collections.map((row) => fk(row.id) ?? 0),
    "collection_id"
  );
  const collectionWithDetails = new Set(collectionDetails.map((row) => fk(row.collection_id) ?? -1));
  const datedCollections = await fetchRowsByIds(
    "collection",
    "id",
    collections.filter((row) => fk(row.id) !== null && collectionWithDetails.has(fk(row.id) as number)).map((row) => fk(row.id) ?? 0),
    "id,docNo,collection_date"
  );
  for (const row of datedCollections) {
    const docNo = text(row.docNo);
    if (docNo) add(dateOnly(row.collection_date), `CR-${docNo}`);
  }

  const adjustments = await fetchAllRows("adjusting_entries", { status: { _eq: "Posted" } }, "id,je_no,transaction_date");
  const adjustmentDetails = await fetchRowsByIds(
    "adjusting_entry_details",
    "aje_id",
    adjustments.map((row) => fk(row.id) ?? 0),
    "aje_id"
  );
  const adjustmentWithDetails = new Set(adjustmentDetails.map((row) => fk(row.aje_id) ?? -1));
  for (const row of adjustments) {
    const id = fk(row.id);
    const jeNo = text(row.je_no);
    if (id !== null && jeNo && adjustmentWithDetails.has(id)) add(dateOnly(row.transaction_date), jeNo);
  }

  const sorted = [...pairs.values()].sort((a, b) => {
    const byDate = (b.date ?? "").localeCompare(a.date ?? "");
    if (byDate !== 0) return byDate;
    return b.jeNo.toLowerCase().localeCompare(a.jeNo.toLowerCase()) || b.jeNo.localeCompare(a.jeNo);
  });
  const ranks = new Map<string, number>();
  sorted.forEach((pair, index) => {
    ranks.set(`${pair.date ?? ""}\u0000${pair.jeNo}`, index + 1);
  });
  return ranks;
}

function pairKey(row: Pick<GlRow, "transactionDate" | "jeNo">): string {
  return `${row.transactionDate ?? ""}\u0000${row.jeNo}`;
}

export async function glJeGroupCounter(jeNo: string, transactionDate: string | null): Promise<number | null> {
  const ranks = await glPairs();
  return ranks.get(`${transactionDate ?? ""}\u0000${jeNo}`) ?? null;
}

/** All master-view rows for one je_no, ordered transaction_date DESC, coa_id ASC (repo order). */
export async function getGlRowsByJeNo(jeNo: string, withCounter = true): Promise<GlRow[]> {
  const rows: GlRow[] = [];
  if (/^SI-/i.test(jeNo)) {
    const headers = await fetchAllRows(
      "sales_invoice",
      { invoice_no: { _eq: jeNo.slice(3) }, transaction_status: { _eq: "Dispatched" } },
      SALES_FIELDS
    );
    rows.push(...(await buildSalesRows(headers)));
  }
  if (/^CD-/i.test(jeNo)) {
    const headers = await fetchAllRows("disbursement", { doc_no: { _eq: jeNo.slice(3) } }, DISBURSEMENT_FIELDS);
    rows.push(...(await buildDisbursementRows(headers)));
  }
  if (/^CR-/i.test(jeNo)) {
    const headers = await fetchAllRows("collection", { docNo: { _eq: jeNo.slice(3) } }, COLLECTION_FIELDS);
    rows.push(...(await buildCollectionRows(headers)));
  }
  const adjustments = await fetchAllRows(
    "adjusting_entries",
    { je_no: { _eq: jeNo }, status: { _eq: "Posted" } },
    ADJUSTMENT_FIELDS
  );
  rows.push(...(await buildAdjustmentRows(adjustments)));

  rows.sort((a, b) => {
    const byDate = (b.transactionDate ?? "").localeCompare(a.transactionDate ?? "");
    if (byDate !== 0) return byDate;
    const aCoa = a.coaId ?? -1;
    const bCoa = b.coaId ?? -1;
    return aCoa - bCoa;
  });

  if (withCounter && rows.length) {
    const ranks = await glPairs();
    for (const row of rows) row.jeGroupCounter = ranks.get(pairKey(row)) ?? null;
  }
  return rows;
}

export async function disbursementPostedExists(docNo: string | null): Promise<boolean> {
  if (!docNo) return false;
  const rows = await fetchAllRows(
    "disbursement",
    { doc_no: { _eq: docNo } },
    "doc_no,isPosted,status"
  );
  return rows.some(
    (row) =>
      enabled(row.isPosted) &&
      text(row.status) !== null &&
      !["DELETED", "CANCELLED"].includes((text(row.status) as string).toUpperCase())
  );
}

function selectable(row: Pick<GlRow, "status">): boolean {
  const status = (row.status ?? "").toLowerCase();
  return status === "posted" || status === "dispatched";
}

export async function searchGlSummaries(query: string, limit: number, offset = 0): Promise<GlSummary[]> {
  const needle = query.toLowerCase();
  const stripped = query.replace(/^SI-/i, "");
  const candidates: GlRow[] = [];

  if (query.trim() === "") {
    // Browse (no search text): fetch only the newest headers per source that can fill this
    // page, pre-filtered to mirror each builder's eligibility exactly.
    const needed = offset + limit;
    const [salesHeaders, disbHeaders, collectionHeaders, adjustmentHeaders] = await Promise.all([
      fetchTopRows("sales_invoice", { transaction_status: { _eq: "Dispatched" } }, SALES_FIELDS, "-invoice_date,-invoice_no", needed),
      fetchTopRows(
        "disbursement",
        { _and: [{ isPosted: { _eq: 1 } }, { status: { _nnull: true } }, { status: { _nin: ["Deleted", "Cancelled", "DELETED", "CANCELLED", "deleted", "cancelled"] } }] },
        DISBURSEMENT_FIELDS,
        "-transaction_date,-doc_no",
        needed
      ),
      fetchTopRows("collection", { isPosted: { _eq: 1 }, isCancelled: { _eq: 0 } }, COLLECTION_FIELDS, "-collection_date,-docNo", needed),
      fetchTopRows("adjusting_entries", { status: { _eq: "Posted" } }, ADJUSTMENT_FIELDS, "-transaction_date,-je_no", needed),
    ]);
    candidates.push(...(await buildSalesRows(salesHeaders)));
    candidates.push(...(await buildDisbursementRows(disbHeaders)));
    candidates.push(...(await buildCollectionRows(collectionHeaders)));
    candidates.push(...(await buildAdjustmentRows(adjustmentHeaders)));
  } else {
    const salesFilter: Row = stripped !== query
      ? { _or: [{ invoice_no: { _icontains: query } }, { invoice_no: { _icontains: stripped } }] }
      : { invoice_no: { _icontains: query } };
    const salesHeaders = await fetchAllRows("sales_invoice", salesFilter, SALES_FIELDS);
    candidates.push(...(await buildSalesRows(salesHeaders)));

    const disbHeaders = await fetchAllRows("disbursement", { doc_no: { _icontains: query } }, DISBURSEMENT_FIELDS);
    candidates.push(...(await buildDisbursementRows(disbHeaders)));

    const collectionHeaders = await fetchAllRows("collection", { docNo: { _icontains: query } }, COLLECTION_FIELDS);
    candidates.push(...(await buildCollectionRows(collectionHeaders)));

    const adjustmentHeaders = await fetchAllRows(
      "adjusting_entries",
      {
        status: { _eq: "Posted" },
        _or: [
          { je_no: { _icontains: query } },
          { reference: { _icontains: query } },
          { source_transaction_ref: { _icontains: query } },
        ],
      },
      ADJUSTMENT_FIELDS
    );
    candidates.push(...(await buildAdjustmentRows(adjustmentHeaders)));
  }

  const matched = candidates.filter(
    (row) =>
      row.jeNo.toLowerCase().includes(needle) ||
      (row.transactionRef ?? "").toLowerCase().includes(needle)
  );

  const ranks = await glPairs();
  const grouped = new Map<string, GlRow>();
  for (const row of matched) {
    row.jeGroupCounter = ranks.get(pairKey(row)) ?? null;
    const key = JSON.stringify([
      row.jeGroupCounter,
      row.jeNo,
      row.sourceModule,
      row.transactionRef,
      row.transactionDate,
      row.description,
      row.status,
    ]);
    if (!grouped.has(key)) grouped.set(key, row);
  }

  const summaries = [...grouped.values()].filter(selectable);
  const disbursementRefs = [
    ...new Set(
      summaries.filter((row) => row.sourceModule === "Disbursement").map((row) => row.transactionRef ?? "")
    ),
  ].filter(Boolean);
  const postedRefs = new Set<string>();
  for (const ref of disbursementRefs) {
    if (await disbursementPostedExists(ref)) postedRefs.add(ref);
  }

  return summaries
    .filter((row) => row.sourceModule !== "Disbursement" || postedRefs.has(row.transactionRef ?? ""))
    .sort((a, b) => {
      const byDate = (b.transactionDate ?? "").localeCompare(a.transactionDate ?? "");
      if (byDate !== 0) return byDate;
      return b.jeNo.toLowerCase().localeCompare(a.jeNo.toLowerCase()) || b.jeNo.localeCompare(a.jeNo);
    })
    .slice(offset, offset + limit)
    .map((row) => ({
      jeGroupCounter: row.jeGroupCounter,
      jeNo: row.jeNo,
      sourceModule: row.sourceModule,
      transactionRef: row.transactionRef,
      transactionDate: row.transactionDate,
      description: row.description,
      status: row.status,
    }));
}

export interface GlTotal {
  sourceJeNo: string;
  debitCents: bigint;
  creditCents: bigint;
}

/** Grouped sums over the master view; unknown je_nos are omitted (inner-join semantics). */
export async function glTotals(jeNos: readonly string[]): Promise<GlTotal[]> {
  const totals: GlTotal[] = [];
  for (const jeNo of jeNos) {
    const rows = await getGlRowsByJeNo(jeNo, false);
    if (!rows.length) continue;
    totals.push({
      sourceJeNo: jeNo,
      debitCents: rows.reduce((sum, row) => sum + row.debitCents, 0n),
      creditCents: rows.reduce((sum, row) => sum + row.creditCents, 0n),
    });
  }
  return totals;
}
