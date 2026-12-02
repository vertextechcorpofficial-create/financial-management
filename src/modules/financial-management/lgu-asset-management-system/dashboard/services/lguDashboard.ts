import type { LguAsset } from "../../types";
import { bookValueAt } from "../../types";
import { memo } from "../../shared/cache";
import type {
  LguDashboardAlert,
  LguDashboardAssetRow,
  LguDashboardBucket,
  LguDashboardCustodian,
  LguDashboardData,
} from "../types";

const BASE = process.env.NEXT_PUBLIC_API_BASE_URL;
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;

function headers(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: "Bearer " + (TOKEN ?? ""),
  };
}

async function read(collection: string, query: string): Promise<Record<string, unknown>[]> {
  if (!BASE) throw new Error("NEXT_PUBLIC_API_BASE_URL is not set");
  const url = BASE.replace(/\/+$/, "") + "/items/" + collection + (query ? "?" + query : "");
  const res = await fetch(url, { headers: headers(), cache: "no-store" });
  if (!res.ok) {
    const body = await res.text();
    throw new Error("Directus GET " + collection + " failed " + res.status + ": " + body.slice(0, 300));
  }
  const json = (await res.json()) as { data?: Record<string, unknown>[] };
  return json.data ?? [];
}

function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const LOOKUP_TTL = 300_000;
const DATA_TTL = 30_000;

function lookups() {
  return memo("lgu:dash:lookups", LOOKUP_TTL, async () => {
    const [offices, conditions, classes] = await Promise.all([
      read("lgu_office", "fields=id,name&limit=-1"),
      read("lgu_condition", "fields=id,name,is_serviceable&limit=-1"),
      read("lgu_asset_class", "fields=id,name&limit=-1"),
    ]);
    return {
      offices: offices.map((r) => ({ id: num(r.id), name: str(r.name) })),
      conditions: conditions.map((r) => ({
        id: num(r.id),
        name: str(r.name),
        is_serviceable: r.is_serviceable === true || r.is_serviceable === 1,
      })),
      classes: classes.map((r) => ({ id: num(r.id), name: str(r.name) })),
    };
  });
}

const FIELDS = [
  "id",
  "property_no",
  "description",
  "class_id",
  "cost",
  "acquisition_date",
  "available_for_use_date",
  "life_months",
  "residual_value",
  "office_id",
  "accountable_officer_name",
  "condition_id",
  "record_status",
  "status",
].join(",");

/** Days per year used by the docx projected value, which is a display figure, not an accounting one. */
const DAYS_PER_YEAR = 365.25;

function projectedValue(asset: LguAsset, asOf: Date): number {
  const cost = Number(asset.cost ?? 0);
  if (!Number.isFinite(cost) || cost <= 0) return 0;
  const years = Number(asset.life_months ?? 0) / 12;
  const start = asset.available_for_use_date ?? asset.acquisition_date;
  if (!years || years <= 0 || !start) return cost;
  const from = new Date(start);
  if (Number.isNaN(from.getTime())) return cost;
  const days = Math.max(0, (asOf.getTime() - from.getTime()) / 86_400_000);
  const remaining = cost * (1 - days / (DAYS_PER_YEAR * years));
  return Math.max(0, Math.round(remaining * 100) / 100);
}

function monthsLeft(asset: LguAsset, asOf: Date): number | null {
  const life = Number(asset.life_months ?? 0);
  const start = asset.available_for_use_date ?? asset.acquisition_date;
  if (!life || !start) return null;
  const from = new Date(start);
  if (Number.isNaN(from.getTime())) return null;
  const elapsed =
    (asOf.getFullYear() - from.getFullYear()) * 12 + (asOf.getMonth() - from.getMonth());
  return life - Math.max(0, elapsed);
}

export async function loadDashboard(): Promise<LguDashboardData> {
  const [look, rows] = await Promise.all([
    lookups(),
    memo("lgu:dash:assets", DATA_TTL, () =>
      read("lgu_asset", "fields=" + FIELDS + "&limit=-1")
    ),
  ]);

  const asOf = new Date();
  const officeName = new Map(look.offices.map((o) => [o.id, o.name]));
  const className = new Map(look.classes.map((c) => [c.id, c.name]));
  const condition = new Map(look.conditions.map((c) => [c.id, c]));

  const assets: LguAsset[] = rows.map((r) => ({
    id: num(r.id),
    property_no: str(r.property_no),
    description: str(r.description),
    class_id: r.class_id === null || r.class_id === undefined ? null : num(r.class_id),
    cost: r.cost === null || r.cost === undefined ? null : num(r.cost),
    acquisition_date: (r.acquisition_date as string) ?? null,
    available_for_use_date: (r.available_for_use_date as string) ?? null,
    life_months: r.life_months === null || r.life_months === undefined ? null : num(r.life_months),
    residual_value: r.residual_value === null || r.residual_value === undefined ? null : num(r.residual_value),
    office_id: r.office_id === null || r.office_id === undefined ? null : num(r.office_id),
    accountable_officer_name: (r.accountable_officer_name as string) ?? null,
    condition_id: r.condition_id === null || r.condition_id === undefined ? null : num(r.condition_id),
    record_status: (str(r.record_status) || "active") as LguAsset["record_status"],
    status: str(r.status) || "active",
    // Not read by this screen; required by the shared type.
    is_semi_expendable: false,
    mode_of_acquisition: "purchase",
    fund_source_id: null,
    donor_name: null,
    supplier: null,
    po_no: null,
    invoice_no: null,
    iar_no: null,
    par_no: null,
    ics_no: null,
    serial_no: null,
    brand: null,
    model: null,
    remarks: null,
    disposed_at: null,
    disposal_reason: null,
    book_value_at_disposal: null,
    unit_of_measure: "pc",
    is_bulk_child: false,
    bulk_batch_id: null,
    batch_total: null,
    rounding_remainder: null,
    voucher_no: null,
    location: null,
    accountable_officer_id: null,
  }));

  const live = assets.filter(
    (a) => a.record_status !== "disposed" && a.record_status !== "transferred" && a.status === "active"
  );

  let totalCost = 0;
  let projected = 0;
  let book = 0;
  let good = 0;
  let unassigned = 0;
  const officeBuckets = new Map<string, LguDashboardBucket>();
  const classBuckets = new Map<string, LguDashboardBucket>();
  const conditionBuckets = new Map<string, LguDashboardBucket>();
  const custody = new Map<string, number>();
  const officesTouched = new Set<string>();

  for (const asset of live) {
    const cost = Number(asset.cost ?? 0);
    totalCost += cost;
    projected += projectedValue(asset, asOf);
    book += bookValueAt(
      {
        cost: asset.cost,
        residual_value: asset.residual_value,
        life_months: asset.life_months,
        available_for_use_date: asset.available_for_use_date,
        acquisition_date: asset.acquisition_date,
      },
      asOf.toISOString().slice(0, 10)
    );

    const cond = asset.condition_id !== null ? condition.get(asset.condition_id) : undefined;
    if (cond?.is_serviceable) good += 1;

    const office = asset.office_id !== null ? officeName.get(asset.office_id) ?? "Unassigned office" : "Unassigned office";
    if (asset.office_id !== null) officesTouched.add(office);
    const ob = officeBuckets.get(office) ?? { label: office, count: 0, cost: 0 };
    ob.count += 1;
    ob.cost += cost;
    officeBuckets.set(office, ob);

    const cls = asset.class_id !== null ? className.get(asset.class_id) ?? "Unclassified" : "Unclassified";
    const cb = classBuckets.get(cls) ?? { label: cls, count: 0, cost: 0 };
    cb.count += 1;
    cb.cost += cost;
    classBuckets.set(cls, cb);

    const cn = cond?.name ?? "No condition";
    const conditionRow = conditionBuckets.get(cn) ?? { label: cn, count: 0, cost: 0 };
    conditionRow.count += 1;
    conditionRow.cost += cost;
    conditionBuckets.set(cn, conditionRow);

    const officer = (asset.accountable_officer_name ?? "").trim();
    if (officer) custody.set(officer, (custody.get(officer) ?? 0) + 1);
    else unassigned += 1;
  }

  const disposed = assets.filter((a) => a.record_status === "disposed").length;
  const unserviceable = assets.filter((a) => a.record_status === "unserviceable").length;
  const missing = assets.filter((a) => a.record_status === "missing").length;

  const toRow = (asset: LguAsset): LguDashboardAssetRow => ({
    id: asset.id,
    property_no: asset.property_no,
    description: asset.description,
    office: asset.office_id !== null ? officeName.get(asset.office_id) ?? "Unassigned office" : "Unassigned office",
    officer: asset.accountable_officer_name ?? "Unassigned",
    cost: Number(asset.cost ?? 0),
    acquiredAt: asset.acquisition_date,
    monthsLeft: monthsLeft(asset, asOf),
  });

  const newest = [...live]
    .filter((a) => a.acquisition_date)
    .sort((x, y) => String(y.acquisition_date).localeCompare(String(x.acquisition_date)))
    .slice(0, 5)
    .map(toRow);

  const nearingEndOfLife = live
    .map((a) => ({ asset: a, left: monthsLeft(a, asOf) }))
    .filter((r) => r.left !== null && r.left <= 12)
    .sort((x, y) => (x.left ?? 0) - (y.left ?? 0))
    .slice(0, 5)
    .map((r) => toRow(r.asset));

  const custodians: LguDashboardCustodian[] = [...custody.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name))
    .slice(0, 6);

  const alerts: LguDashboardAlert[] = [];
  if (unassigned > 0) {
    alerts.push({
      tone: "warning",
      message: unassigned + " record(s) have no accountable officer yet.",
      href: "/fm/lgu-asset-management-system/custody",
    });
  }
  if (missing > 0) {
    alerts.push({
      tone: "urgent",
      message: missing + " record(s) are marked missing and need a count resolution.",
      href: "/fm/lgu-asset-management-system/physical-count",
    });
  }
  if (unserviceable > 0) {
    alerts.push({
      tone: "warning",
      message: unserviceable + " record(s) are unserviceable and can go to disposal.",
      href: "/fm/lgu-asset-management-system/disposal",
    });
  }
  if (disposed > 0) {
    alerts.push({
      tone: "info",
      message: disposed + " record(s) are disposed and excluded from the live totals.",
      href: "/fm/lgu-asset-management-system/disposal",
    });
  }

  const round = (v: number) => Math.round(v * 100) / 100;

  return {
    asOfDate: asOf.toISOString().slice(0, 10),
    kpis: {
      totalAssets: live.length,
      officesWithAssets: officesTouched.size,
      projectedValue: round(projected),
      goodPercent: live.length ? Math.round((good / live.length) * 1000) / 10 : 0,
      totalCost: round(totalCost),
      bookValue: round(book),
      unassigned,
      disposed,
      unserviceable,
      missing,
    },
    byOffice: [...officeBuckets.values()].sort((x, y) => y.count - x.count || x.label.localeCompare(y.label)),
    byCondition: [...conditionBuckets.values()].sort((x, y) => y.count - x.count),
    byClass: [...classBuckets.values()].sort((x, y) => y.count - x.count),
    custodians,
    newest,
    nearingEndOfLife,
    alerts,
  };
}
