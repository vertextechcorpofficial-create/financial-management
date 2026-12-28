import type {
  DepreciationPostingRow,
  JournalEntryRow,
} from "../types";
import {
  computeCappedImpairmentLoss,
  computeMonthlyCharge,
} from "@/app/api/fm/asset-management/_lib/depreciationEngine";
import {
  ACQUISITION_SOURCES,
  getDisbursementVoucherState,
} from "@/app/api/fm/asset-management/_lib/disbursementLinks";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

function r2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function getFirstDepreciationYm(
  dateStr: string | null | undefined,
  conventionId: number
): string | null {
  if (!dateStr) return null;
  const clean = String(dateStr).split("T")[0];
  const parts = clean.split("-").map(Number);
  if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  let y = parts[0];
  let m = parts[1];
  const d = parts[2];

  // 1 = MID (<=15th same month, >15th next month), 2 = NEXT (always next month), 3 = FULL (same month)
  if (conventionId === 2 || (conventionId === 1 && d > 15)) {
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return `${y}-${String(m).padStart(2, "0")}`;
}

function nextYm(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (m >= 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

function lastDayOfYm(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(y, m, 0);
  return `${y}-${String(m).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

interface DirectusAssetRaw {
  id: number;
  asset_tag?: string | null;
  item_id?: number | null;
  department?: number | null;
  acquisition_cost?: number | string | null;
  cost_per_item?: number | string | null;
  residual_value?: number | string | null;
  life_span?: number | string | null;
  life_months?: number | string | null;
  depreciation_method_id?: number | null;
  date_acquired?: string | null;
  available_for_use_date?: string | null;
  record_status_id?: number | null;
  is_active?: number | boolean | null;
  total_units?: number | string | null;
  units_per_year?: number | string | null;
}

interface DirectusEventRaw {
  id: number;
  asset_id: number;
  event_type_id: number;
  event_date?: string | null;
  status_id: number;
  impact?: number | string | null;
  fvlcd?: number | string | null;
  viu?: number | string | null;
  fair_value?: number | string | null;
  amount?: number | string | null;
  capitalize?: number | boolean | null;
  new_remaining_months?: number | null;
  new_residual_value?: number | string | null;
  remarks?: string | null;
}

interface DirectusPostingRaw {
  id: number;
  asset_id: number;
  period: string;
  depreciation?: number | string | null;
  gross_after?: number | string | null;
  accum_depreciation_after?: number | string | null;
  accum_impairment_after?: number | string | null;
  carrying_amount_after?: number | string | null;
  remaining_months_after?: number | null;
  is_posted?: number | boolean | null;
}

export interface AssetCalculationSummary {
  isVoided: boolean;
  costValuation: number;
  accumulatedDepreciation: number;
  accumulatedImpairment: number;
  carryingAmount: number;
  remainingMonths: number;
  revaluationSurplus: number;
}

export interface RecalculateResult {
  summary: AssetCalculationSummary;
  postings: DepreciationPostingRow[];
  journals: JournalEntryRow[];
}

export async function recalculateAssetLedger(
  assetId: number,
  options?: { persist?: boolean; asOfDate?: string; userId?: number }
): Promise<RecalculateResult | null> {
  if (!API_BASE_URL || !assetId) return null;
  const persist = options?.persist ?? false;

  const [assetRes, eventsRes, postingsRes, costLinesRes, settingsRes, closesRes] = await Promise.all([
    fetch(`${API_BASE_URL}/items/assets_and_equipment/${assetId}`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    }),
    fetch(
      `${API_BASE_URL}/items/asset_events?filter[asset_id][_eq]=${assetId}&filter[status_id][_eq]=2&sort=event_date,id&limit=500`,
      { headers: AUTH_HEADERS, cache: "no-store" }
    ),
    fetch(
      `${API_BASE_URL}/items/asset_depreciation_postings?filter[asset_id][_eq]=${assetId}&sort=period&limit=500`,
      { headers: AUTH_HEADERS, cache: "no-store" }
    ),
    fetch(
      `${API_BASE_URL}/items/asset_cost_lines?filter[asset_id][_eq]=${assetId}&limit=50`,
      { headers: AUTH_HEADERS, cache: "no-store" }
    ),
    fetch(`${API_BASE_URL}/items/asset_settings?limit=1`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    }),
    fetch(`${API_BASE_URL}/items/asset_period_closes?sort=-id&limit=1`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    }).catch(() => null),
  ]);

  let activeClosedThrough: string | null = null;
  if (closesRes && closesRes.ok) {
    const closesJson = (await closesRes.json().catch(() => ({}))) as {
      data?: Array<{ closed_through?: string | null; reopened_at?: string | null }>;
    };
    const latestClose = closesJson.data?.[0];
    if (latestClose && !latestClose.reopened_at && latestClose.closed_through) {
      activeClosedThrough = latestClose.closed_through.slice(0, 7);
    }
  }

  if (!assetRes.ok) return null;
  const assetJson = (await assetRes.json()) as { data?: DirectusAssetRaw };
  const asset = assetJson.data;
  if (!asset) return null;

  const isVoided = Number(asset.record_status_id) === 2 || asset.is_active === 0 || asset.is_active === false;
  const costInitial = r2(Number(asset.acquisition_cost ?? asset.cost_per_item ?? 0));

  if (isVoided) {
    return {
      summary: {
        isVoided: true,
        costValuation: costInitial,
        accumulatedDepreciation: 0,
        accumulatedImpairment: 0,
        carryingAmount: 0,
        remainingMonths: 0,
        revaluationSurplus: 0,
      },
      postings: [],
      journals: [],
    };
  }

  const eventsJson = eventsRes.ok
    ? ((await eventsRes.json()) as { data?: DirectusEventRaw[] })
    : { data: [] };
  const approvedEvents = Array.isArray(eventsJson.data) ? eventsJson.data : [];

  const postingsJson = postingsRes.ok
    ? ((await postingsRes.json()) as { data?: DirectusPostingRaw[] })
    : { data: [] };
  const existingPostings = Array.isArray(postingsJson.data) ? postingsJson.data : [];
  const existingPostingByPeriod = new Map<string, DirectusPostingRaw>(
    existingPostings.map((p) => [p.period, p])
  );

  const costLinesJson = costLinesRes.ok
    ? ((await costLinesRes.json()) as { data?: Array<{ id: number }> })
    : { data: [] };
  const existingCostLines = Array.isArray(costLinesJson.data) ? costLinesJson.data : [];

  const settingsJson = settingsRes.ok
    ? ((await settingsRes.json()) as { data?: Array<{ depreciation_convention_id?: number }> })
    : { data: [] };
  const conventionId = Number(settingsJson.data?.[0]?.depreciation_convention_id || 1);

  // Ensure initial cost build-up line exists in asset_cost_lines
  if (persist && existingCostLines.length === 0 && costInitial > 0) {
    await fetch(`${API_BASE_URL}/items/asset_cost_lines`, {
      method: "POST",
      headers: AUTH_HEADERS,
      body: JSON.stringify({
        asset_id: assetId,
        cost_component_id: 1,
        amount: costInitial,
        remarks: "Initial acquisition cost (IAS 16.16)",
        created_by: options?.userId || 24,
      }),
    }).catch(() => {});
  }

  const asOfStr = (options?.asOfDate || new Date().toISOString().split("T")[0]).split("T")[0];
  const currentYm = asOfStr.slice(0, 7);

  const acqDate = String(asset.date_acquired || asOfStr).split("T")[0];
  const availDate = String(asset.available_for_use_date || acqDate).split("T")[0];
  const startYm = getFirstDepreciationYm(availDate, conventionId);

  const methodId = Number(asset.depreciation_method_id || 1);
  let grossCost = costInitial;
  let residual = r2(Number(asset.residual_value || 0));
  let remainingMonths =
    Number(asset.life_months) > 0
      ? Number(asset.life_months)
      : Math.max(12, Number(asset.life_span || 5) * 12);

  let accumDep = 0;
  let accumImp = 0;
  let carrying = grossCost;
  let isDisposed = false;
  let isHeldForSale = false;

  const eventsByMonth = new Map<string, DirectusEventRaw[]>();
  for (const ev of approvedEvents) {
    const evDate = String(ev.event_date || "").split("T")[0];
    const ym = evDate.slice(0, 7);
    if (!ym) continue;
    const list = eventsByMonth.get(ym) || [];
    list.push(ev);
    eventsByMonth.set(ym, list);
  }

  const computedPostings: DepreciationPostingRow[] = [];
  const computedJournals: JournalEntryRow[] = [];

  const assetTag = asset.asset_tag || `AST-${String(assetId).padStart(4, "0")}`;

  // 1. Initial recognition journal entry (strict separation of duties: NEVER Cash / Accounts Payable in Asset Register)
  const disbursementState = await getDisbursementVoucherState().catch(() => null);
  const acqInfo = disbursementState?.assetAcquisitionMap.get(assetId);
  const acqMeta = acqInfo ? ACQUISITION_SOURCES[acqInfo.acquisition_source] : ACQUISITION_SOURCES.opening_balance;

  if (costInitial > 0 && !acqMeta.suppressAssetRegisterGl && acqMeta.creditAccountName) {
    computedJournals.push(
      {
        id: `init-dr-${assetId}`,
        asset_id: assetId,
        entry_date: acqDate,
        description: `Initial recognition — ${assetTag} (${acqMeta.label})`,
        account_name: "Property, Plant & Equipment",
        debit: costInitial,
        credit: 0,
      },
      {
        id: `init-cr-${assetId}`,
        asset_id: assetId,
        entry_date: acqDate,
        description: `Initial recognition — ${assetTag} (${acqMeta.label})`,
        account_name: acqMeta.creditAccountName,
        debit: 0,
        credit: costInitial,
      }
    );
  }

  const totalLifeMonths = remainingMonths;

  // 2. Walk month-by-month from startYm to currentYm
  if (startYm && startYm <= currentYm) {
    let ym = startYm;
    let monthIndex = 0;
    let guard = 0;
    while (ym <= currentYm && guard < 600) {
      guard++;
      const carryingBefore = carrying;
      let dep = 0;

      if (!isDisposed && !isHeldForSale && methodId !== 5 && remainingMonths > 0) {
        dep = computeMonthlyCharge({
          methodId,
          grossCost,
          carryingBefore,
          residual,
          remainingMonths,
          totalLifeMonths,
          monthIndex,
          totalUnits: Number(asset.total_units || 0),
          unitsPerYear: Number(asset.units_per_year || 0),
        });
        accumDep = r2(accumDep + dep);
        carrying = Math.max(0, r2(grossCost - accumDep - accumImp));
        remainingMonths = Math.max(0, remainingMonths - 1);
      }

      // Apply approved events dated in this month AFTER that month's depreciation
      const monthEvents = eventsByMonth.get(ym) || [];
      for (const ev of monthEvents) {
        if (ev.event_type_id === 1) {
          // Impairment test (IAS 36): Loss strictly capped at net carrying amount
          const loss = computeCappedImpairmentLoss(carrying, ev);

          if (loss > 0) {
            accumImp = r2(accumImp + loss);
            carrying = Math.max(0, r2(grossCost - accumDep - accumImp));

            const evDate = String(ev.event_date || lastDayOfYm(ym)).split("T")[0];
            computedJournals.push(
              {
                id: `imp-dr-${ev.id}`,
                asset_id: assetId,
                entry_date: evDate,
                description: `Impairment loss — ${assetTag} (IAS 36.59)`,
                account_name: "Impairment Loss (P&L)",
                debit: loss,
                credit: 0,
              },
              {
                id: `imp-cr-${ev.id}`,
                asset_id: assetId,
                entry_date: evDate,
                description: `Impairment loss — ${assetTag} (IAS 36.59)`,
                account_name: "Accumulated Impairment Losses",
                debit: 0,
                credit: loss,
              }
            );
          }

          // Self-heal negative/stale event impact in DB when persisting
          if (persist && Number(ev.impact ?? 0) !== loss) {
            await fetch(`${API_BASE_URL}/items/asset_events/${ev.id}`, {
              method: "PATCH",
              headers: AUTH_HEADERS,
              body: JSON.stringify({
                carrying_amount_before: carrying + loss,
                impact: loss,
              }),
            }).catch(() => {});
          }
        } else if (ev.event_type_id === 3) {
          // Change in estimate (IAS 8.36): ₱0.00 immediate impact, prospective adjustment from next month
          if (ev.new_remaining_months && Number(ev.new_remaining_months) > 0) {
            remainingMonths = Number(ev.new_remaining_months);
          }
          if (ev.new_residual_value !== null && ev.new_residual_value !== undefined) {
            residual = r2(Number(ev.new_residual_value));
          }
          if (persist && Number(ev.impact ?? 0) !== 0) {
            await fetch(`${API_BASE_URL}/items/asset_events/${ev.id}`, {
              method: "PATCH",
              headers: AUTH_HEADERS,
              body: JSON.stringify({ impact: 0 }),
            }).catch(() => {});
          }
        } else if (ev.event_type_id === 4 && ev.capitalize !== 0) {
          // Subsequent capitalised expenditure
          const addAmt = r2(Math.max(0, Number(ev.amount ?? ev.impact ?? 0)));
          if (addAmt > 0) {
            grossCost = r2(grossCost + addAmt);
            carrying = Math.max(0, r2(grossCost - accumDep - accumImp));
          }
        } else if (ev.event_type_id === 5) {
          isHeldForSale = true;
        } else if (ev.event_type_id === 6) {
          isDisposed = true;
          carrying = 0;
        }
      }

      if (dep > 0 || monthEvents.length > 0) {
        const postingRow: DepreciationPostingRow = {
          id: existingPostingByPeriod.get(ym)?.id,
          asset_id: assetId,
          period: ym,
          carrying_amount_before: carryingBefore,
          depreciation: dep,
          surplus_transfer: 0,
          cost_valuation: grossCost,
          accumulated_depreciation: accumDep,
          accumulated_impairment: accumImp,
          carrying_amount_after: carrying,
        };
        computedPostings.push(postingRow);

        if (dep > 0) {
          const entryDate = lastDayOfYm(ym);
          computedJournals.push(
            {
              id: `dep-dr-${assetId}-${ym}`,
              asset_id: assetId,
              entry_date: entryDate,
              description: `Monthly depreciation — ${ym} (IAS 16.48)`,
              account_name: "Depreciation Expense",
              debit: dep,
              credit: 0,
            },
            {
              id: `dep-cr-${assetId}-${ym}`,
              asset_id: assetId,
              entry_date: entryDate,
              description: `Monthly depreciation — ${ym} (IAS 16.48)`,
              account_name: "Accumulated Depreciation",
              debit: 0,
              credit: dep,
            }
          );
        }

        // Persist posting row to asset_depreciation_postings in Directus
        // Protect closed-period snapshots: NEVER overwrite or insert postings into closed months (ym <= activeClosedThrough)
        const isClosedMonth = Boolean(activeClosedThrough && ym <= activeClosedThrough);
        if (persist && dep > 0 && !isClosedMonth) {
          const existingP = existingPostingByPeriod.get(ym);
          const dbPosting = {
            asset_id: assetId,
            period: ym,
            depreciation: dep,
            provision_unwind: 0,
            surplus_transfer: 0,
            gross_after: grossCost,
            accum_depreciation_after: accumDep,
            accum_impairment_after: accumImp,
            carrying_amount_after: carrying,
            provision_after: 0,
            surplus_after: 0,
            remaining_months_after: remainingMonths,
            cost_centre_department_id: asset.department ? Number(asset.department) : null,
            is_posted: 1,
            computed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
          };

          if (existingP?.id) {
            const changed =
              Math.abs(Number(existingP.depreciation || 0) - dep) > 0.005 ||
              Math.abs(Number(existingP.carrying_amount_after || 0) - carrying) > 0.005 ||
              Math.abs(Number(existingP.accum_impairment_after || 0) - accumImp) > 0.005;
            if (changed) {
              await fetch(`${API_BASE_URL}/items/asset_depreciation_postings/${existingP.id}`, {
                method: "PATCH",
                headers: AUTH_HEADERS,
                body: JSON.stringify(dbPosting),
              }).catch(() => {});
            }
          } else {
            await fetch(`${API_BASE_URL}/items/asset_depreciation_postings`, {
              method: "POST",
              headers: AUTH_HEADERS,
              body: JSON.stringify(dbPosting),
            }).catch(() => {});
          }
        }
      }

      ym = nextYm(ym);
      monthIndex++;
    }
  }

  // Sync computed carrying amount back to assets_and_equipment.projected_value
  if (persist) {
    await fetch(`${API_BASE_URL}/items/assets_and_equipment/${assetId}`, {
      method: "PATCH",
      headers: AUTH_HEADERS,
      body: JSON.stringify({ projected_value: carrying }),
    }).catch(() => {});
  }

  return {
    summary: {
      isVoided: false,
      costValuation: grossCost,
      accumulatedDepreciation: accumDep,
      accumulatedImpairment: accumImp,
      carryingAmount: carrying,
      remainingMonths,
      revaluationSurplus: 0,
    },
    postings: computedPostings,
    journals: computedJournals,
  };
}
