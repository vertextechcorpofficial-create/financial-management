import { createHash } from "node:crypto";
import { z } from "zod";
import { ShipmentFailure, query, queryAll } from "./directus";
import { loadShipmentAgreement, loadShipmentProduct, validateShipmentDraft, type ShipmentAgreement, type ShipmentProduct } from "./validation";

const int = z.coerce.number().int();
const dec = z.union([z.string(), z.number()]).nullable().transform(value => value === null ? null : String(value));
const flag = z.union([z.boolean(), z.literal(0), z.literal(1), z.null()]).transform(value => !!value);

type Blocker = { code: string; field: string; message: string };
type RequestLine = {
  lineId: number; lineNo: number; productId: number | null; productCode: string | null; productName: string | null;
  uomId: number | null; quantity: number | null; multiplier: number | null;
};

function round(value: number, scale: number) {
  const factor = 10 ** scale;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function plain(value: number) {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(6))).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function emptyPreview(code: string, field: string, message: string) {
  return {
    policyVersion: 0, available: false, blockers: [{ code, field, message }], warnings: [],
    warehousePostedQuantity: null, pendingShipmentQuantity: null, availableQuantity: null, unitCost: null,
    shipmentCost: null, postedExposure: null, pendingExposure: null, projectedExposure: null, exposureLimit: null,
    utilization: null, costChanged: false, submittedShipmentCost: null, refreshedShipmentCost: null,
    previewHash: null, lines: [],
  };
}

async function readPolicy() {
  const { items: [row] } = await query("consignment_policy_settings", {
    version: int, warehouse_branch_id: int.nullable(),
  }, { policy_id: { _eq: 1 } }, { fields: "version,warehouse_branch_id" });
  if (!row) throw new Error("Policy unavailable");
  const branch = row.warehouse_branch_id === null ? null : (await query("branches", {
    isActive: flag, isReturn: flag, isBadStock: flag,
  }, { id: { _eq: row.warehouse_branch_id } }, { fields: "isActive,isReturn,isBadStock" })).items[0] ?? null;
  const eligible = !!branch && branch.isActive && !branch.isReturn && !branch.isBadStock;
  return { version: row.version, warehouseBranchId: row.warehouse_branch_id, warehouseEligible: eligible };
}

const documentShape = { document_id: int };
const lineShape = { document_line_id: int, product_id: int.nullable(), quantity: dec, uom_multiplier_snapshot: dec, line_amount: dec, unit_cost: dec };

async function linesForDocuments(ids: number[]) {
  if (!ids.length) return [];
  return queryAll("consignment_document_line", lineShape, { document_id: { _in: ids } }, {
    fields: "document_line_id,product_id,quantity,uom_multiplier_snapshot,line_amount,unit_cost",
  });
}

async function pendingCommitments(agreementId: number, excludeDocumentId: number | null, blockers: Blocker[]) {
  try {
    const docs = await queryAll("consignment_document", documentShape, {
      document_type: { _eq: "SHIP" }, status: { _eq: "PENDING" }, agreement_id: { _eq: agreementId },
      ...(excludeDocumentId !== null ? { document_id: { _neq: excludeDocumentId } } : {}),
    }, { fields: "document_id" });
    const lines = await linesForDocuments(docs.map(doc => doc.document_id));
    const result = new Map<number, number>();
    for (const line of lines) {
      if (line.product_id === null) continue;
      const quantity = Number(line.quantity ?? 0);
      const multiplier = line.uom_multiplier_snapshot === null ? 1 : Number(line.uom_multiplier_snapshot);
      result.set(line.product_id, (result.get(line.product_id) ?? 0) + quantity * multiplier);
    }
    return result;
  } catch {
    blockers.push({ code: "COMMITMENTS_UNAVAILABLE", field: "stockSource", message: "Pending shipment commitments could not be read. Posting is blocked." });
    return new Map<number, number>();
  }
}

async function exposure(agreementId: number, status: "POSTED" | "PENDING", excludeDocumentId: number | null) {
  const docs = await queryAll("consignment_document", documentShape, {
    document_type: { _eq: "SHIP" }, status: { _eq: status }, agreement_id: { _eq: agreementId },
    ...(excludeDocumentId !== null ? { document_id: { _neq: excludeDocumentId } } : {}),
  }, { fields: "document_id" });
  const lines = await linesForDocuments(docs.map(doc => doc.document_id));
  return lines.reduce((sum, line) => sum + (line.line_amount !== null ? Number(line.line_amount) : Number(line.quantity ?? 0) * Number(line.unit_cost ?? 0)), 0);
}

async function postedStock(warehouseBranchId: number, requests: RequestLine[], blockers: Blocker[]) {
  const ids = [...new Set(requests.map(request => request.productId).filter((id): id is number => id !== null))];
  if (!ids.length) return new Map<number, number>();
  try {
    const rows = await queryAll("v_running_inventory", {
      product_id: int, running_inventory: dec,
    }, { branch_id: { _eq: warehouseBranchId }, product_id: { _in: ids } }, {
      fields: "product_id,running_inventory",
    });
    const result = new Map<number, number>();
    for (const row of rows) result.set(row.product_id, (result.get(row.product_id) ?? 0) + Number(row.running_inventory ?? 0));
    return result;
  } catch {
    blockers.push({ code: "STOCK_UNAVAILABLE", field: "stockSource", message: "The official warehouse stock source could not be read. Posting is blocked." });
    return new Map<number, number>();
  }
}

async function valuation(requests: RequestLine[]) {
  const ids = [...new Set(requests.map(request => request.productId).filter((id): id is number => id !== null))];
  const result = new Map<number, number | null>();
  if (!ids.length) return result;
  const products = await queryAll("products", { product_id: int, cost_per_unit: dec }, {
    product_id: { _in: ids },
  }, { fields: "product_id,cost_per_unit" });
  for (const row of products) {
    const cost = row.cost_per_unit === null ? null : Number(row.cost_per_unit);
    result.set(row.product_id, cost !== null && cost > 0 ? cost : null);
  }
  return result;
}

export async function previewShipment(input: unknown) {
  const blockers: Blocker[] = [];
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  let validated: Awaited<ReturnType<typeof validateShipmentDraft>> | null = null;
  try {
    validated = await validateShipmentDraft(input, true);
  } catch (error) {
    if (error instanceof ShipmentFailure && error.status === 400 && error.fieldErrors) {
      for (const [field, message] of Object.entries(error.fieldErrors)) blockers.push({ code: "INCOMPLETE_DRAFT", field, message });
    } else {
      throw error;
    }
  }
  let policy: Awaited<ReturnType<typeof readPolicy>>;
  try { policy = await readPolicy(); }
  catch { return emptyPreview("POLICY_UNAVAILABLE", "policy", "Policies are unavailable."); }
  if (!policy.warehouseEligible) blockers.push({ code: "WAREHOUSE_INVALID", field: "warehouseBranchId", message: "Choose an eligible source warehouse." });

  let agreement: ShipmentAgreement | null = validated?.agreement ?? null;
  const rawAgreement = raw.agreementId;
  if (!agreement && typeof rawAgreement === "number" && Number.isInteger(rawAgreement)) {
    agreement = await loadShipmentAgreement(rawAgreement);
  } else if (!agreement && typeof rawAgreement === "string" && /^-?\d+$/.test(rawAgreement.trim())) {
    agreement = await loadShipmentAgreement(Number(rawAgreement.trim()));
  }
  const rawLines = Array.isArray(raw.lines) ? raw.lines : [];
  const requests: RequestLine[] = [];
  let index = 0;
  for (const value of rawLines) {
    index += 1;
    const line = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const productId = typeof line.productId === "number" && Number.isSafeInteger(line.productId) && line.productId > 0
      ? line.productId : typeof line.productId === "string" && /^[1-9]\d*$/.test(line.productId) ? Number(line.productId) : null;
    let product: ShipmentProduct | null = null;
    if (productId !== null) { try { product = await loadShipmentProduct(productId); } catch { product = null; } }
    const rawQuantity = line.quantity;
    const quantity = rawQuantity === null || rawQuantity === undefined || rawQuantity === ""
      ? null : Number(typeof rawQuantity === "string" ? rawQuantity.trim() : rawQuantity);
    requests.push({
      lineId: index, lineNo: index, productId, productCode: product?.code ?? null, productName: product?.name ?? null,
      uomId: product?.unitId ?? null, quantity: quantity !== null && Number.isFinite(quantity) ? quantity : null,
      multiplier: product?.multiplier === null || product?.multiplier === undefined ? null : Number(product.multiplier),
    });
  }

  const agreementId = agreement?.id ?? 0;
  const limit = agreement?.exposureLimit === null || agreement?.exposureLimit === undefined ? null : Number(agreement.exposureLimit);
  const posted = await postedStock(policy.warehouseBranchId ?? 0, requests, blockers);
  const pending = await pendingCommitments(agreementId, null, blockers);
  const postedExposureValue = await exposure(agreementId, "POSTED", null);
  const pendingExposureValue = await exposure(agreementId, "PENDING", null);
  const costs = await valuation(requests);

  const quoted: { request: RequestLine; baseQuantity: number; unitCost: number; lineAmount: number; availableBase: number }[] = [];
  let totalCost = 0;
  for (const request of requests) {
    const quantity = request.quantity;
    const multiplier = request.multiplier;
    const base = quantity === null || multiplier === null ? 0 : round(quantity * multiplier, 6);
    if (quantity === null || quantity <= 0) blockers.push({ code: "QUANTITY_INVALID", field: "lines." + request.lineNo, message: "Quantity must be positive." });
    if (multiplier === null || multiplier <= 0) {
      blockers.push({ code: "UOM_INVALID", field: "lines." + request.lineNo, message: "A verified positive UOM multiplier is required." });
    } else if (quantity !== null && !Number.isInteger(quantity)) {
      blockers.push({ code: "FRACTIONAL_STOCK_UNSUPPORTED", field: "lines." + request.lineNo, message: "The current official stock writer accepts whole selected-UOM quantities; this line cannot be posted yet." });
    }
    const postedBase = request.productId === null ? 0 : posted.get(request.productId) ?? 0;
    const pendingBase = request.productId === null ? 0 : pending.get(request.productId) ?? 0;
    const availableBase = postedBase - pendingBase;
    if (request.productId === null) {
      blockers.push({ code: "PRODUCT_MISSING", field: "lines." + request.lineNo, message: "Select a product." });
    } else if (base > availableBase) {
      blockers.push({ code: "INSUFFICIENT_STOCK", field: "lines." + request.lineNo, message: "Only " + plain(availableBase) + " base units are available for this product." });
    }
    let unitCost = request.productId === null ? null : costs.get(request.productId) ?? null;
    if (unitCost === null || unitCost <= 0) {
      blockers.push({ code: "MISSING_COST", field: "lines." + request.lineNo, message: "A positive authoritative cost is required for this product." });
      unitCost = 0;
    }
    const lineAmount = quantity === null ? 0 : round(quantity * unitCost, 6);
    totalCost += lineAmount;
    quoted.push({ request, baseQuantity: base, unitCost, lineAmount, availableBase });
  }

  const projected = round(postedExposureValue + pendingExposureValue + totalCost, 2);
  const utilization = limit === null || limit <= 0 ? 0 : round(projected * 100 / limit, 2);
  const warnings: string[] = [];
  if (limit !== null && limit > 0 && projected > limit) {
    blockers.push({ code: "EXPOSURE_EXCEEDED", field: "exposure", message: "Projected exposure exceeds the agreement limit." });
  } else if (limit !== null && projected > limit * 0.90) {
    warnings.push("Projected exposure is above 90% of the agreement limit.");
  }
  const products = [...new Set(requests.map(request => request.productId).filter((id): id is number => id !== null))];
  const postedQuantity = products.reduce((sum, id) => sum + (posted.get(id) ?? 0), 0);
  const pendingQuantity = products.reduce((sum, id) => sum + (pending.get(id) ?? 0), 0);
  const normalizedCost = round(totalCost, 2);
  const totalQuantity = requests.reduce((sum, request) => sum + (request.quantity ?? 0), 0);
  const unitCost = totalQuantity <= 0 ? 0 : round(normalizedCost / totalQuantity, 6);
  const hashValue = policy.version + "|" + (agreement ? agreement.id : "null") + "|" + normalizedCost.toFixed(2) + "|" +
    plain(postedQuantity) + "|" + plain(pendingQuantity) + "|" +
    requests.map(request => `${request.productId}:${request.quantity === null ? "null" : plain(request.quantity)}`).join(",");
  const previewHash = createHash("sha256").update(hashValue, "utf8").digest("hex");

  return {
    policyVersion: policy.version, available: blockers.length === 0, blockers, warnings,
    warehousePostedQuantity: postedQuantity, pendingShipmentQuantity: pendingQuantity,
    availableQuantity: postedQuantity - pendingQuantity, unitCost, shipmentCost: normalizedCost,
    postedExposure: postedExposureValue, pendingExposure: pendingExposureValue, projectedExposure: projected,
    exposureLimit: limit, utilization, costChanged: false, submittedShipmentCost: null,
    refreshedShipmentCost: normalizedCost, previewHash,
    lines: quoted.map(item => ({
      lineId: item.request.lineId, productId: item.request.productId, productCode: item.request.productCode,
      productName: item.request.productName, quantity: item.request.quantity, baseQuantity: item.baseQuantity,
      unitCost: item.unitCost, lineAmount: item.lineAmount, availableQuantity: item.availableBase,
    })),
  };
}
