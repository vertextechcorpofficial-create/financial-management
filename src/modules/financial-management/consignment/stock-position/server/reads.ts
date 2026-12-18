import "server-only";
import { z } from "zod";
import { StockPositionFailure, query, queryAll } from "./directus";
import type {
  PageResult, PendingCommitment, StockMovement, StockPositionChoice, StockPositionChoices,
  StockPositionResponse, StockPositionRow, StockPositionSummary,
} from "../../stock-position-types";

const text = z.string().nullable();
const int = z.coerce.number().int();
const dec = z.union([z.string(), z.number()]).nullable().transform(value => value === null ? null : String(value));
const MICRO = 1_000_000n;

const movementShape = {
  movement_id: int,
  document_id: z.object({
    document_id: int, document_number: text, document_type: z.string(), status: z.string(),
    agreement_id: z.object({ agreement_id: int, agreement_reference: text, exposure_limit: dec }).nullable(),
    consignee_id: z.object({ consignee_id: int, display_name: text }).nullable(),
  }).nullable(),
  document_line_id: z.object({ uom_name_snapshot: text }).nullable(),
  product_id: z.object({ product_id: int, product_code: text, product_name: text }).nullable(),
  inventory_class: z.string(), direction: z.string(), uom_id: int.nullable(),
  uom_multiplier_snapshot: dec, quantity: dec, base_quantity: dec, unit_cost: dec, total_cost: dec,
  journal_entry_id: int.nullable(), posted_at: z.string(), posted_by_user_id: int.nullable(),
};
const MOVEMENT_FIELDS = [
  "movement_id", "document_id.document_id", "document_id.document_number", "document_id.document_type",
  "document_id.status", "document_id.agreement_id.agreement_id", "document_id.agreement_id.agreement_reference",
  "document_id.agreement_id.exposure_limit", "document_id.consignee_id.consignee_id",
  "document_id.consignee_id.display_name", "document_line_id.uom_name_snapshot", "product_id.product_id",
  "product_id.product_code", "product_id.product_name", "inventory_class", "direction", "uom_id",
  "uom_multiplier_snapshot", "quantity", "base_quantity", "unit_cost", "total_cost", "journal_entry_id",
  "posted_at", "posted_by_user_id",
].join(",");

const pendingDocumentShape = {
  document_id: int, document_number: text, document_date: text, external_reference: text, submitted_at: text,
  agreement_id: z.object({ agreement_id: int, agreement_reference: text, exposure_limit: dec }).nullable(),
  consignee_id: z.object({ consignee_id: int, display_name: text }).nullable(),
};
const PENDING_DOCUMENT_FIELDS = [
  "document_id", "document_number", "document_date", "external_reference", "submitted_at",
  "agreement_id.agreement_id", "agreement_id.agreement_reference", "agreement_id.exposure_limit",
  "consignee_id.consignee_id", "consignee_id.display_name",
].join(",");
const lineShape = {
  document_line_id: int, document_id: int, line_number: int,
  product_id: z.object({ product_id: int, product_code: text, product_name: text }).nullable(),
  uom_id: int.nullable(), uom_name_snapshot: text, uom_multiplier_snapshot: dec,
  quantity: dec, unit_cost: dec, line_amount: dec,
};
const LINE_FIELDS = [
  "document_line_id", "document_id", "line_number", "product_id.product_id", "product_id.product_code",
  "product_id.product_name", "uom_id", "uom_name_snapshot", "uom_multiplier_snapshot", "quantity", "unit_cost", "line_amount",
].join(",");
const unitShape = { unit_id: int, unit_name: text };
const userShape = { user_id: int, user_email: text };

function manilaNow() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19);
}

function toMicro(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined || value === "") return 0n;
  let input = typeof value === "number" ? value.toFixed(6) : String(value).trim();
  if (/e/i.test(input)) input = Number(input).toFixed(6);
  const negative = input.startsWith("-");
  if (negative || input.startsWith("+")) input = input.slice(1);
  const [whole, fraction = ""] = input.split(".");
  const digits = (whole || "0") + (fraction + "000000").slice(0, 6);
  const parsed = BigInt(digits.replace(/^0+(?=\d)/, ""));
  return negative ? -parsed : parsed;
}

function fromMicro(value: bigint): number {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / MICRO;
  const fraction = (absolute % MICRO).toString().padStart(6, "0").replace(/0+$/, "");
  return Number((negative ? "-" : "") + whole.toString() + (fraction ? "." + fraction : ""));
}

function roundDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) return 0n;
  const negative = (numerator < 0n) !== (denominator < 0n);
  const a = numerator < 0n ? -numerator : numerator;
  const b = denominator < 0n ? -denominator : denominator;
  const quotient = a / b;
  const remainder = a % b;
  const rounded = remainder * 2n >= b ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

function multiplyMicro(a: bigint, b: bigint) {
  return roundDivide(a * b, MICRO);
}

function divideScaled(numerator: bigint, denominator: bigint, scale: number) {
  return roundDivide(numerator * 10n ** BigInt(scale), denominator);
}

function parsePositiveId(params: URLSearchParams, name: string) {
  const raw = params.get(name);
  if (raw === null || raw === "") return null;
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new StockPositionFailure(400, "Invalid filter.");
  return Number(raw);
}

function parsePage(params: URLSearchParams) {
  const rawPage = params.get("page");
  const rawPageSize = params.get("pageSize");
  const search = params.get("search") ?? "";
  const page = rawPage === null || rawPage === "" ? 1 : /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;
  const pageSize = rawPageSize === null || rawPageSize === "" ? 25 : /^\d+$/.test(rawPageSize) ? Number(rawPageSize) : NaN;
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 || search.length > 100) {
    throw new StockPositionFailure(400, "Invalid pagination or search.");
  }
  return { page, pageSize, search: search.trim() };
}

function parseIncludeZero(params: URLSearchParams) {
  const raw = params.get("includeZero");
  if (raw === null || raw === "") return false;
  if (["true", "1", "yes", "on"].includes(raw.toLowerCase())) return true;
  if (["false", "0", "no", "off"].includes(raw.toLowerCase())) return false;
  throw new StockPositionFailure(400, "Invalid filter.");
}

function escapeLike(term: string) {
  return term.replace(/[\\%_]/g, "\\$&");
}

function contains(value: string | null | undefined, term: string) {
  return value !== null && value !== undefined && value.toLowerCase().includes(term.toLowerCase());
}

function matches(values: (string | null | undefined)[], term: string) {
  return !term || values.some(value => contains(value, term));
}

async function loadUnits() {
  const units = await queryAll("units", unitShape, {}, { fields: "unit_id,unit_name" });
  return new Map(units.map(unit => [unit.unit_id, unit.unit_name]));
}

async function loadUsers(ids: number[]) {
  const unique = [...new Set(ids.filter(value => value > 0))];
  if (!unique.length) return new Map<number, string | null>();
  const users = await queryAll("user", userShape, { user_id: { _in: unique } }, { fields: "user_id,user_email" });
  return new Map(users.map(user => [user.user_id, user.user_email]));
}

async function loadLimits(ids: number[]) {
  if (!ids.length) return new Map<number, bigint>();
  const rows = await queryAll("consignment_agreement", { agreement_id: int, exposure_limit: dec }, {
    agreement_id: { _in: ids },
  }, { fields: "agreement_id,exposure_limit" });
  return new Map(rows.map(row => [row.agreement_id, toMicro(row.exposure_limit)]));
}

function locatedMovement(row: z.infer<z.ZodObject<typeof movementShape>>) {
  const document = row.document_id;
  const agreement = document?.agreement_id;
  const consignee = document?.consignee_id;
  const product = row.product_id;
  const line = row.document_line_id;
  if (!document || !agreement || !consignee || !product || !line) return null;
  return {
    row, movementId: row.movement_id, documentId: document.document_id, documentNumber: document.document_number,
    agreementId: agreement.agreement_id, agreementReference: agreement.agreement_reference,
    consigneeId: consignee.consignee_id, consigneeName: consignee.display_name,
    line, productId: product.product_id, productCode: product.product_code, productName: product.product_name,
  };
}

export async function getStockPosition(params: URLSearchParams): Promise<StockPositionResponse> {
  const { page, pageSize, search: term } = parsePage(params);
  const agreementId = parsePositiveId(params, "agreementId");
  const productId = parsePositiveId(params, "productId");
  const includeZero = parseIncludeZero(params);
  const [units, postedMovements, pendingDocs] = await Promise.all([
    loadUnits(),
    queryAll("consignment_stock_movement", movementShape, {
      inventory_class: { _eq: "CONSIGNMENT" },
      document_id: {
        document_type: { _eq: "SHIP" }, status: { _eq: "POSTED" },
        ...(agreementId ? { agreement_id: { _eq: agreementId } } : {}),
      },
    }, { fields: MOVEMENT_FIELDS }),
    queryAll("consignment_document", pendingDocumentShape, {
      document_type: { _eq: "SHIP" }, status: { _eq: "PENDING" },
      ...(agreementId ? { agreement_id: { _eq: agreementId } } : {}),
    }, { fields: PENDING_DOCUMENT_FIELDS }),
  ]);
  const unitName = (uomId: number | null) => uomId === null ? null : units.get(uomId) ?? null;

  const allPendingRows: (PendingCommitment & { lineAmountMicro: bigint; quantityMicro: bigint; baseMicro: bigint })[] = [];
  const pendingByAgreement = new Map<number, bigint>();
  if (pendingDocs.length) {
    const docMap = new Map(pendingDocs.map(doc => [doc.document_id, doc]));
    const lines = await queryAll("consignment_document_line", lineShape, {
      document_id: { _in: pendingDocs.map(doc => doc.document_id) },
    }, { fields: LINE_FIELDS });
    for (const line of lines) {
      const doc = docMap.get(line.document_id);
      const agreement = doc?.agreement_id;
      const consignee = doc?.consignee_id;
      const product = line.product_id;
      if (!doc || !agreement || !consignee || !product) continue;
      const quantityMicro = toMicro(line.quantity);
      const multiplierMicro = line.uom_multiplier_snapshot === null ? 0n : toMicro(line.uom_multiplier_snapshot);
      const baseMicro = multiplyMicro(quantityMicro, multiplierMicro);
      const lineAmountMicro = toMicro(line.line_amount);
      const item = {
        documentId: doc.document_id, documentNumber: doc.document_number ?? "", agreementId: agreement.agreement_id,
        agreementReference: agreement.agreement_reference ?? "", consigneeName: consignee.display_name ?? "",
        documentDate: doc.document_date ?? "", deliveryReference: doc.external_reference,
        lineId: line.document_line_id, lineNumber: line.line_number, productId: product.product_id,
        productCode: product.product_code, productName: product.product_name, uomId: line.uom_id,
        uomName: line.uom_name_snapshot ?? unitName(line.uom_id), uomMultiplier: fromMicro(multiplierMicro),
        quantity: fromMicro(quantityMicro), baseQuantity: fromMicro(baseMicro),
        unitCost: fromMicro(toMicro(line.unit_cost)), lineAmount: fromMicro(lineAmountMicro),
        submittedAt: doc.submitted_at,
        lineAmountMicro, quantityMicro, baseMicro,
      };
      allPendingRows.push(item);
      pendingByAgreement.set(agreement.agreement_id, (pendingByAgreement.get(agreement.agreement_id) ?? 0n) + lineAmountMicro);
    }
  }

  const postedByAgreement = new Map<number, bigint>();
  const positionsMap = new Map<string, {
    agreementId: number; agreementReference: string | null; consigneeId: number; consigneeName: string | null;
    productId: number; productCode: string | null; productName: string | null; uomId: number | null;
    uomName: string | null; uomMultiplierMicro: bigint; postedQuantity: bigint; postedBase: bigint; postedCost: bigint;
  }>();
  for (const row of postedMovements) {
    const located = locatedMovement(row);
    if (!located) continue;
    const sign = row.direction === "IN" ? 1n : -1n;
    const costMicro = sign * toMicro(row.total_cost);
    postedByAgreement.set(located.agreementId, (postedByAgreement.get(located.agreementId) ?? 0n) + costMicro);
    if (productId !== null && located.productId !== productId) continue;
    if (!matches([located.productCode, located.productName, located.agreementReference, located.consigneeName, located.documentNumber], term)) continue;
    const multiplierMicro = toMicro(row.uom_multiplier_snapshot);
    const uomName = located.line.uom_name_snapshot ?? unitName(row.uom_id);
    const key = [located.agreementId, located.productId, row.uom_id ?? "null", located.line.uom_name_snapshot ?? "", unitName(row.uom_id) ?? "", multiplierMicro].join("|");
    const existing = positionsMap.get(key);
    if (existing) {
      existing.postedQuantity += sign * toMicro(row.quantity);
      existing.postedBase += sign * toMicro(row.base_quantity);
      existing.postedCost += costMicro;
    } else {
      positionsMap.set(key, {
        agreementId: located.agreementId, agreementReference: located.agreementReference,
        consigneeId: located.consigneeId, consigneeName: located.consigneeName,
        productId: located.productId, productCode: located.productCode, productName: located.productName,
        uomId: row.uom_id, uomName, uomMultiplierMicro: multiplierMicro,
        postedQuantity: sign * toMicro(row.quantity), postedBase: sign * toMicro(row.base_quantity), postedCost: costMicro,
      });
    }
  }

  const filteredPending = allPendingRows.filter(line =>
    (productId === null || line.productId === productId) &&
    matches([line.productCode, line.productName, line.agreementReference, line.consigneeName, line.documentNumber], term));
  const pendingQuantityByKey = new Map<string, bigint>();
  const pendingBaseByKey = new Map<string, bigint>();
  const pendingCostByKey = new Map<string, bigint>();
  for (const line of filteredPending) {
    const key = [line.agreementId, line.productId, line.uomId ?? "null"].join("|");
    pendingQuantityByKey.set(key, (pendingQuantityByKey.get(key) ?? 0n) + line.quantityMicro);
    pendingBaseByKey.set(key, (pendingBaseByKey.get(key) ?? 0n) + line.baseMicro);
    pendingCostByKey.set(key, (pendingCostByKey.get(key) ?? 0n) + line.lineAmountMicro);
  }

  const visiblePositions = [...positionsMap.values()].filter(position => includeZero || position.postedBase !== 0n);
  const agreementIds = [...new Set([...visiblePositions.map(position => position.agreementId), ...filteredPending.map(line => line.agreementId)])];
  const limits = await loadLimits(agreementIds);
  const projectedByAgreement = new Map<number, bigint>();
  for (const id of agreementIds) {
    projectedByAgreement.set(id, (postedByAgreement.get(id) ?? 0n) + (pendingByAgreement.get(id) ?? 0n));
  }
  const enriched: StockPositionRow[] = visiblePositions.map(position => {
    const key = [position.agreementId, position.productId, position.uomId ?? "null"].join("|");
    const limit = limits.get(position.agreementId) ?? 0n;
    const projected = projectedByAgreement.get(position.agreementId) ?? 0n;
    return {
      agreementId: position.agreementId, agreementReference: position.agreementReference ?? "",
      consigneeId: position.consigneeId, consigneeName: position.consigneeName ?? "",
      productId: position.productId, productCode: position.productCode, productName: position.productName,
      uomId: position.uomId, uomName: position.uomName, uomMultiplier: fromMicro(position.uomMultiplierMicro),
      postedQuantity: fromMicro(position.postedQuantity), postedBaseQuantity: fromMicro(position.postedBase),
      unitCost: position.postedQuantity === 0n ? null : fromMicro(divideScaled(position.postedCost, position.postedQuantity, 6)),
      postedCost: fromMicro(position.postedCost),
      pendingQuantity: fromMicro(pendingQuantityByKey.get(key) ?? 0n),
      pendingBaseQuantity: fromMicro(pendingBaseByKey.get(key) ?? 0n),
      pendingCost: fromMicro(pendingCostByKey.get(key) ?? 0n),
      exposureLimit: fromMicro(limit), projectedExposure: fromMicro(projected),
      utilization: limit <= 0n ? null : Number(divideScaled(projected * 100n, limit, 2)) / 100,
    };
  }).sort((a, b) => {
    const reference = String(a.agreementReference ?? "").toLowerCase().localeCompare(String(b.agreementReference ?? "").toLowerCase());
    if (reference) return reference;
    const name = String(a.productName ?? "").toLowerCase().localeCompare(String(b.productName ?? "").toLowerCase());
    if (name) return name;
    if (a.uomId === b.uomId) return 0;
    if (a.uomId === null) return -1;
    if (b.uomId === null) return 1;
    return a.uomId - b.uomId;
  });

  let postedBaseTotal = 0n;
  let postedCostTotal = 0n;
  for (const position of visiblePositions) {
    postedBaseTotal += position.postedBase;
    postedCostTotal += position.postedCost;
  }
  let pendingBaseTotal = 0n;
  let pendingCostTotal = 0n;
  for (const line of filteredPending) {
    pendingBaseTotal += line.baseMicro;
    pendingCostTotal += line.lineAmountMicro;
  }
  let projectedExposure = 0n;
  let agreementsAboveNinety = 0;
  let agreementsOverLimit = 0;
  for (const id of agreementIds) {
    const projected = projectedByAgreement.get(id) ?? 0n;
    projectedExposure += projected;
    const limit = limits.get(id) ?? 0n;
    if (limit <= 0n) continue;
    if (projected > limit) agreementsOverLimit += 1;
    else if (projected * 10n > limit * 9n) agreementsAboveNinety += 1;
  }
  const products = new Set<number>();
  for (const position of visiblePositions) products.add(position.productId);
  for (const line of filteredPending) products.add(line.productId);
  const summary: StockPositionSummary = {
    postedBaseQuantity: fromMicro(postedBaseTotal), postedCost: fromMicro(postedCostTotal),
    pendingBaseQuantity: fromMicro(pendingBaseTotal), pendingCost: fromMicro(pendingCostTotal),
    projectedExposure: fromMicro(projectedExposure), agreementCount: agreementIds.length, productCount: products.size,
    agreementsAboveNinety, agreementsOverLimit, asOf: manilaNow(),
  };
  const start = Math.min((page - 1) * pageSize, enriched.length);
  const pageItems = enriched.slice(start, start + pageSize);
  const pending: PendingCommitment[] = filteredPending
    .sort((a, b) => {
      const timeA = a.submittedAt ?? "";
      const timeB = b.submittedAt ?? "";
      if (timeA !== timeB) return timeB.localeCompare(timeA);
      if (a.documentId !== b.documentId) return b.documentId - a.documentId;
      return a.lineNumber - b.lineNumber;
    })
    .map(line => ({
      documentId: line.documentId, documentNumber: line.documentNumber, agreementId: line.agreementId,
      agreementReference: line.agreementReference, consigneeName: line.consigneeName, documentDate: line.documentDate,
      deliveryReference: line.deliveryReference, lineId: line.lineId, lineNumber: line.lineNumber,
      productId: line.productId, productCode: line.productCode, productName: line.productName,
      uomId: line.uomId, uomName: line.uomName, uomMultiplier: line.uomMultiplier, quantity: line.quantity,
      baseQuantity: line.baseQuantity, unitCost: line.unitCost, lineAmount: line.lineAmount, submittedAt: line.submittedAt,
    }));
  return { summary, positions: { items: pageItems, page, pageSize, total: enriched.length }, pending };
}

export async function getStockMovements(params: URLSearchParams): Promise<PageResult<StockMovement>> {
  const { page, pageSize, search: term } = parsePage(params);
  const agreementId = parsePositiveId(params, "agreementId");
  const productId = parsePositiveId(params, "productId");
  const rawClass = params.get("inventoryClass");
  const normalizedClass = rawClass === null || rawClass.trim() === "" ? null : rawClass.trim().toUpperCase();
  if (normalizedClass !== null && !["WAREHOUSE", "CONSIGNMENT"].includes(normalizedClass)) {
    throw new StockPositionFailure(400, "Invalid inventory class.");
  }
  const rows = await queryAll("consignment_stock_movement", movementShape, {
    ...(normalizedClass ? { inventory_class: { _eq: normalizedClass } } : {}),
    ...(productId !== null ? { product_id: { _eq: productId } } : {}),
    document_id: {
      document_type: { _eq: "SHIP" }, status: { _eq: "POSTED" },
      ...(agreementId ? { agreement_id: { _eq: agreementId } } : {}),
    },
  }, { fields: MOVEMENT_FIELDS });
  const [units, users] = await Promise.all([
    loadUnits(),
    loadUsers(rows.map(row => row.posted_by_user_id ?? 0)),
  ]);
  const unitName = (uomId: number | null) => uomId === null ? null : units.get(uomId) ?? null;
  const items: StockMovement[] = [];
  for (const row of rows) {
    const located = locatedMovement(row);
    if (!located) continue;
    if (!matches([located.productCode, located.productName, located.agreementReference, located.consigneeName, located.documentNumber], term)) continue;
    items.push({
      movementId: located.movementId, documentId: located.documentId, documentNumber: located.documentNumber ?? "",
      agreementReference: located.agreementReference ?? "", consigneeName: located.consigneeName ?? "",
      inventoryClass: row.inventory_class as StockMovement["inventoryClass"], direction: row.direction as StockMovement["direction"],
      productId: located.productId, productCode: located.productCode, productName: located.productName,
      uomId: row.uom_id, uomName: located.line.uom_name_snapshot ?? unitName(row.uom_id),
      uomMultiplier: fromMicro(toMicro(row.uom_multiplier_snapshot)),
      quantity: fromMicro(toMicro(row.quantity)), baseQuantity: fromMicro(toMicro(row.base_quantity)),
      unitCost: fromMicro(toMicro(row.unit_cost)), totalCost: fromMicro(toMicro(row.total_cost)),
      journalEntryId: row.journal_entry_id, postedAt: row.posted_at,
      postedBy: row.posted_by_user_id === null ? null : users.get(row.posted_by_user_id) ?? null,
    });
  }
  items.sort((a, b) => {
    const posted = String(b.postedAt ?? "").localeCompare(String(a.postedAt ?? ""));
    return posted || b.movementId - a.movementId;
  });
  const start = Math.min((page - 1) * pageSize, items.length);
  return { items: items.slice(start, start + pageSize), page, pageSize, total: items.length };
}

export async function getStockPositionOptions(kind: string, params: URLSearchParams): Promise<StockPositionChoices> {
  const { page, pageSize, search: term } = parsePage(params);
  if (kind !== "agreements" && kind !== "products") throw new StockPositionFailure(400, "Unknown options type.");
  const escaped = term ? escapeLike(term) : "";
  if (kind === "agreements") {
    const { items, total } = await query("consignment_agreement", {
      agreement_id: int, agreement_reference: text,
      consignee_id: z.object({ display_name: text }).nullable(),
    }, {
      ...(escaped ? { _or: [
        { agreement_reference: { _icontains: escaped } },
        { consignee_id: { display_name: { _icontains: escaped } } },
      ] } : {}),
    }, { fields: "agreement_id,agreement_reference,consignee_id.display_name", sort: "agreement_reference,agreement_id", page, pageSize });
    const choices: StockPositionChoice[] = items.map(item => ({
      id: item.agreement_id, code: item.agreement_reference, name: item.consignee_id?.display_name ?? null,
    }));
    return { items: choices, page, pageSize, total };
  }
  const { items, total } = await query("products", {
    product_id: int, product_code: text, product_name: text,
  }, {
    isActive: { _eq: true },
    ...(escaped ? { _or: [{ product_code: { _icontains: escaped } }, { product_name: { _icontains: escaped } }] } : {}),
  }, { fields: "product_id,product_code,product_name", sort: "product_name,product_id", page, pageSize });
  return {
    items: items.map(item => ({ id: item.product_id, code: item.product_code, name: item.product_name })),
    page, pageSize, total,
  };
}
