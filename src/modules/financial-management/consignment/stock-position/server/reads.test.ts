import assert from "node:assert/strict";
import { test, beforeEach, afterEach, type TestContext } from "node:test";
import { StockPositionFailure } from "./directus";
import { getStockMovements, getStockPosition, getStockPositionOptions } from "./reads";

const originalEnv = process.env;
beforeEach(() => {
  process.env = { ...originalEnv, NEXT_PUBLIC_API_BASE_URL: "https://example.invalid", DIRECTUS_STATIC_TOKEN: "fixture" };
});
afterEach(() => {
  process.env = originalEnv;
});

const units = [{ unit_id: 1, unit_name: "Pieces" }];
const baseDocument = {
  document_id: 3, document_number: "CS-DR-000003", document_type: "SHIP", status: "POSTED",
  agreement_id: { agreement_id: 4, agreement_reference: "CS-AGR-000004", exposure_limit: "100.000000" },
  consignee_id: { consignee_id: 4, display_name: "Test Trade" },
};
function movement(overrides: Record<string, unknown> = {}) {
  return {
    movement_id: 1, document_id: baseDocument,
    document_line_id: { uom_name_snapshot: "Pieces" },
    product_id: { product_id: 100, product_code: "SKU-1", product_name: "Product One" },
    inventory_class: "CONSIGNMENT", direction: "IN", uom_id: 1, uom_multiplier_snapshot: "1.000000",
    quantity: "10.000000", base_quantity: "10.000000", unit_cost: "10.000000", total_cost: "100.000000",
    journal_entry_id: 900001, posted_at: "2026-11-03T10:00:00", posted_by_user_id: 24, ...overrides,
  };
}
function pendingDoc(overrides: Record<string, unknown> = {}) {
  return {
    document_id: 16, document_number: "CS-DR-000016", document_date: "2026-11-04", external_reference: "STOCK-PENDING",
    submitted_at: "2026-11-04T08:10:41",
    agreement_id: { agreement_id: 4, agreement_reference: "CS-AGR-000004", exposure_limit: "100.000000" },
    consignee_id: { consignee_id: 4, display_name: "Test Trade" }, ...overrides,
  };
}
function pendingLine(overrides: Record<string, unknown> = {}) {
  return {
    document_line_id: 35, document_id: 16, line_number: 1,
    product_id: { product_id: 100, product_code: "SKU-1", product_name: "Product One" },
    uom_id: 1, uom_name_snapshot: null, uom_multiplier_snapshot: "1.000000", quantity: "2.000000",
    unit_cost: "10.000000", line_amount: "20.000000", ...overrides,
  };
}

function mockStockDirectus(t: TestContext, options: {
  movements?: Record<string, unknown>[];
  pendingDocs?: Record<string, unknown>[];
  pendingLines?: Record<string, unknown>[];
  limits?: { agreement_id: number; exposure_limit: string | null }[];
  products?: Record<string, unknown>[];
  agreements?: Record<string, unknown>[];
  users?: Record<string, unknown>[];
} = {}) {
  const calls: { path: string; params: URLSearchParams }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const parsed = new URL(url);
    calls.push({ path: parsed.pathname, params: parsed.searchParams });
    if (parsed.pathname === "/items/units") return Response.json({ data: units, meta: { filter_count: units.length } });
    if (parsed.pathname === "/items/consignment_stock_movement") {
      const filter = JSON.parse(parsed.searchParams.get("filter") ?? "{}");
      const data = (options.movements ?? []).filter(row => {
        if (filter.inventory_class?._eq && row.inventory_class !== filter.inventory_class._eq) return false;
        if (filter.product_id?._eq && (row.product_id as { product_id?: number } | null)?.product_id !== filter.product_id._eq) return false;
        const agreement = filter.document_id?.agreement_id?._eq;
        if (agreement && (row.document_id as { agreement_id?: { agreement_id?: number } }).agreement_id?.agreement_id !== agreement) return false;
        return true;
      });
      return Response.json({ data, meta: { filter_count: data.length } });
    }
    if (parsed.pathname === "/items/consignment_document") {
      const filter = JSON.parse(parsed.searchParams.get("filter") ?? "{}");
      const data = (options.pendingDocs ?? []).filter(row => {
        if (filter.document_type?._eq && row.document_type !== filter.document_type._eq && row.document_type !== undefined) return false;
        if (filter.status?._eq && row.status !== filter.status._eq && row.status !== undefined) return false;
        return true;
      });
      return Response.json({ data, meta: { filter_count: data.length } });
    }
    if (parsed.pathname === "/items/consignment_document_line") {
      const data = options.pendingLines ?? [];
      return Response.json({ data, meta: { filter_count: data.length } });
    }
    if (parsed.pathname === "/items/consignment_agreement") {
      const data = options.limits ?? [{ agreement_id: 4, exposure_limit: "100.000000" }];
      if (parsed.searchParams.get("fields") === "agreement_id,exposure_limit") return Response.json({ data, meta: { filter_count: data.length } });
      const agreements = options.agreements ?? [{ agreement_id: 4, agreement_reference: "CS-AGR-000004", consignee_id: { display_name: "Test Trade" } }];
      return Response.json({ data: agreements, meta: { filter_count: agreements.length } });
    }
    if (parsed.pathname === "/items/products") {
      const data = options.products ?? [{ product_id: 100, product_code: "SKU-1", product_name: "Product One" }];
      return Response.json({ data, meta: { filter_count: data.length } });
    }
    if (parsed.pathname === "/items/user") {
      const data = options.users ?? [{ user_id: 24, user_email: "staff@example.com" }];
      return Response.json({ data, meta: { filter_count: data.length } });
    }
    throw new Error("Unexpected " + parsed.pathname);
  });
  return calls;
}

test("stock position rejects invalid filters and pagination before any database call", async () => {
  for (const query of ["page=0", "pageSize=101", "search=" + "a".repeat(101)]) {
    await assert.rejects(getStockPosition(new URLSearchParams(query)), { status: 400 });
  }
  await assert.rejects(getStockPosition(new URLSearchParams("agreementId=abc")), { status: 400 });
  await assert.rejects(getStockPosition(new URLSearchParams("includeZero=maybe")), { status: 400 });
  await assert.rejects(getStockMovements(new URLSearchParams("inventoryClass=OTHER")), { status: 400 });
  await assert.rejects(getStockPositionOptions("unknown", new URLSearchParams("")), { status: 400 });
  await assert.rejects(getStockPosition(new URLSearchParams("page=0")), error =>
    error instanceof StockPositionFailure && error.message === "Invalid pagination or search.");
});

test("stock position aggregates posted stock, pending commitments and complete agreement exposure", async t => {
  const calls = mockStockDirectus(t, {
    movements: [
      movement({ movement_id: 1, direction: "IN", quantity: "10.000000", base_quantity: "10.000000", total_cost: "100.000000" }),
      movement({ movement_id: 2, direction: "OUT", quantity: "3.000000", base_quantity: "3.000000", total_cost: "30.000000" }),
      movement({ movement_id: 3, product_id: { product_id: 200, product_code: "SKU-2", product_name: "Product Two" }, direction: "IN", quantity: "4.000000", base_quantity: "4.000000", total_cost: "30.000000" }),
    ],
    pendingDocs: [pendingDoc()],
    pendingLines: [
      pendingLine(),
      pendingLine({ document_line_id: 36, product_id: { product_id: 200, product_code: "SKU-2", product_name: "Product Two" }, quantity: "1.000000", line_amount: "5.000000" }),
    ],
    limits: [{ agreement_id: 4, exposure_limit: "125.000000" }],
  });
  const result = await getStockPosition(new URLSearchParams("search=SKU-1&page=1&pageSize=25&includeZero=false"));
  assert.equal(result.positions.total, 1);
  assert.equal(result.positions.items[0].productId, 100);
  assert.equal(result.positions.items[0].postedQuantity, 7);
  assert.equal(result.positions.items[0].postedCost, 70);
  assert.equal(result.positions.items[0].unitCost, 10);
  assert.equal(result.positions.items[0].pendingQuantity, 2);
  assert.equal(result.positions.items[0].pendingCost, 20);
  assert.equal(result.positions.items[0].projectedExposure, 125);
  assert.equal(result.positions.items[0].utilization, 100);
  assert.equal(result.pending.length, 1);
  assert.equal(result.pending[0].baseQuantity, 2);
  assert.equal(result.summary.postedCost, 70);
  assert.equal(result.summary.postedBaseQuantity, 7);
  assert.equal(result.summary.pendingCost, 20);
  assert.equal(result.summary.projectedExposure, 125);
  assert.equal(result.summary.agreementCount, 1);
  assert.equal(result.summary.productCount, 1);
  assert.equal(result.summary.agreementsAboveNinety, 1);
  assert.equal(result.summary.agreementsOverLimit, 0);
  assert.match(result.summary.asOf, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  assert.ok(calls.some(call => call.path === "/items/consignment_stock_movement"));
  const movementQuery = calls.find(call => call.path === "/items/consignment_stock_movement")!;
  const filter = JSON.parse(movementQuery.params.get("filter")!);
  assert.equal(filter.inventory_class._eq, "CONSIGNMENT");
  assert.equal(filter.document_id.document_type._eq, "SHIP");
  assert.equal(filter.document_id.status._eq, "POSTED");
  assert.ok(calls.some(call => call.path === "/items/consignment_agreement"));
});

test("stock position applies filters, zero inclusion and limit warning boundaries", async t => {
  mockStockDirectus(t, {
    movements: [
      movement({ movement_id: 1, product_id: { product_id: 100, product_code: "SKU-1", product_name: "Product One" }, direction: "IN", quantity: "10.000000", base_quantity: "10.000000", total_cost: "90.000000" }),
      movement({ movement_id: 2, product_id: { product_id: 101, product_code: "SKU-ZERO", product_name: "Zero Product" }, direction: "IN", quantity: "5.000000", base_quantity: "5.000000", total_cost: "50.000000" }),
      movement({ movement_id: 3, product_id: { product_id: 101, product_code: "SKU-ZERO", product_name: "Zero Product" }, direction: "OUT", quantity: "5.000000", base_quantity: "5.000000", total_cost: "50.000000" }),
    ],
    limits: [{ agreement_id: 4, exposure_limit: "95.000000" }],
  });
  const filtered = await getStockPosition(new URLSearchParams("agreementId=4&productId=100&includeZero=false"));
  assert.equal(filtered.positions.total, 1);
  assert.equal(filtered.positions.items[0].productId, 100);
  assert.equal(filtered.positions.items[0].projectedExposure, 90);
  assert.equal(filtered.positions.items[0].utilization, 94.74);
  assert.equal(filtered.summary.agreementsAboveNinety, 1);
  assert.equal(filtered.summary.agreementsOverLimit, 0);

  const zeroHidden = await getStockPosition(new URLSearchParams("agreementId=4&includeZero=false"));
  assert.equal(zeroHidden.positions.total, 1);
  assert.equal(zeroHidden.summary.agreementCount, 1);
  assert.equal(zeroHidden.summary.productCount, 1);
  assert.equal(zeroHidden.summary.postedCost, 90);
  assert.equal(zeroHidden.summary.projectedExposure, 90);

  const zeroShown = await getStockPosition(new URLSearchParams("agreementId=4&includeZero=true"));
  assert.equal(zeroShown.positions.total, 2);
  const zeroRow = zeroShown.positions.items.find(item => item.productId === 101)!;
  assert.equal(zeroRow.postedBaseQuantity, 0);
  assert.equal(zeroRow.unitCost, null);
  assert.equal(zeroShown.summary.productCount, 2);
  assert.equal(zeroShown.summary.projectedExposure, 90);
  assert.equal(zeroShown.summary.agreementsAboveNinety, 1);
  assert.equal(zeroShown.summary.agreementsOverLimit, 0);
});

test("stock position pending-only search retains complete agreement exposure", async t => {
  mockStockDirectus(t, {
    movements: [movement({ direction: "IN", quantity: "10.000000", base_quantity: "10.000000", total_cost: "100.000000" })],
    pendingDocs: [pendingDoc()],
    pendingLines: [pendingLine({ quantity: "2.000000", line_amount: "20.000000" })],
    limits: [{ agreement_id: 4, exposure_limit: "100.000000" }],
  });
  const result = await getStockPosition(new URLSearchParams("search=CS-DR-000016&includeZero=false"));
  assert.equal(result.positions.total, 0);
  assert.equal(result.pending.length, 1);
  assert.equal(result.summary.postedCost, 0);
  assert.equal(result.summary.pendingCost, 20);
  assert.equal(result.summary.projectedExposure, 120);
  assert.equal(result.summary.agreementsOverLimit, 1);
});

test("stock movements filter, resolve names and paginate newest first", async t => {
  const calls = mockStockDirectus(t, {
    movements: [
      movement({ movement_id: 1, posted_at: "2026-11-03T10:00:00", document_line_id: { uom_name_snapshot: null }, uom_id: 1 }),
      movement({ movement_id: 2, posted_at: "2026-11-04T10:00:00", document_id: { ...baseDocument, document_id: 4, document_number: "CS-DR-000004" }, inventory_class: "WAREHOUSE", direction: "OUT", posted_by_user_id: 25 }),
      movement({ movement_id: 3, posted_at: "2026-11-05T10:00:00", document_id: { ...baseDocument, document_id: 5, document_number: "CS-DR-000005" }, product_id: { product_id: 200, product_code: "SKU-2", product_name: "Product Two" } }),
    ],
    users: [{ user_id: 24, user_email: "staff@example.com" }, { user_id: 25, user_email: "other@example.com" }],
  });
  const result = await getStockMovements(new URLSearchParams("agreementId=4&inventoryClass=consignment&search=SKU-1&page=1&pageSize=10"));
  assert.equal(result.total, 1);
  assert.equal(result.items[0].movementId, 1);
  assert.equal(result.items[0].uomName, "Pieces");
  assert.equal(result.items[0].postedBy, "staff@example.com");
  assert.equal(result.items[0].quantity, 10);
  const call = calls.find(entry => entry.path === "/items/consignment_stock_movement")!;
  assert.equal(JSON.parse(call.params.get("filter")!).inventory_class._eq, "CONSIGNMENT");
  assert.ok(calls.some(entry => entry.path === "/items/user"));
});

test("stock options filter active products and agreements with pagination", async t => {
  const calls = mockStockDirectus(t, {
    agreements: [{ agreement_id: 4, agreement_reference: "CS-AGR-000004", consignee_id: { display_name: "Test Trade" } }],
    products: [{ product_id: 100, product_code: "SKU-1", product_name: "Product One" }],
  });
  const agreements = await getStockPositionOptions("agreements", new URLSearchParams("search=CS&page=1&pageSize=25"));
  assert.deepEqual(agreements, { items: [{ id: 4, code: "CS-AGR-000004", name: "Test Trade" }], page: 1, pageSize: 25, total: 1 });
  const agreementCall = calls.find(entry => entry.path === "/items/consignment_agreement")!;
  assert.equal(JSON.parse(agreementCall.params.get("filter")!)._or[0].agreement_reference._icontains, "CS");
  assert.equal(agreementCall.params.get("sort"), "agreement_reference,agreement_id");
  const products = await getStockPositionOptions("products", new URLSearchParams("search=SKU&page=1&pageSize=25"));
  assert.deepEqual(products, { items: [{ id: 100, code: "SKU-1", name: "Product One" }], page: 1, pageSize: 25, total: 1 });
  const productCall = calls.find(entry => entry.path === "/items/products")!;
  const productFilter = JSON.parse(productCall.params.get("filter")!);
  assert.equal(productFilter.isActive._eq, true);
  assert.equal(productFilter._or[0].product_code._icontains, "SKU");
});
