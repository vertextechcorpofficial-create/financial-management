/**
 * Single Unified Depreciation & Impairment Engine (PFRS / PAS 16, IAS 36 & Spec §2, §8, §14)
 *
 * Shared across:
 *  - Asset Reports (/api/fm/asset-management/reports)
 *  - Asset Summary (/api/fm/asset-management/asset-summary)
 *  - Asset Register Detail (registration/services/assetCalculationEngine.ts)
 *
 * Guarantees:
 *  1. Reads persisted `asset_depreciation_postings` when available and up-to-date
 *     through the valuation period; otherwise walks month-by-month with the exact
 *     same IAS 16 / IAS 36 engine.
 *  2. Enforces IAS 36 carrying amount cap on impairment:
 *     Accum. Imp. <= max(0, Cost - Accum. Dep.) so Accum. Dep. + Accum. Imp. <= Cost
 *     and Projected Value never floors below 0.00 via over-impairment.
 *  3. Separates physical condition states (Good, Poor, Damaged, For repair) from
 *     lifecycle status values (In use, Deactivated, Disposed, Discontinued, Held for sale).
 */

export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export interface EngineAssetInput {
  id: number;
  acquisition_cost?: number | string | null;
  cost_per_item?: number | string | null;
  residual_value?: number | string | null;
  life_span?: number | string | null;
  life_months?: number | string | null;
  depreciation_method_id?: number | null;
  date_acquired?: string | null;
  available_for_use_date?: string | null;
  record_status_id?: number | null;
  record_status?: string | null;
  is_active?: number | boolean | null;
  condition?: string | null;
  total_units?: number | string | null;
  units_per_year?: number | string | null;
}

export interface EngineEventInput {
  id?: number;
  asset_id: number;
  event_type_id: number;
  event_date?: string | null;
  status_id?: number;
  impact?: number | string | null;
  fvlcd?: number | string | null;
  viu?: number | string | null;
  amount?: number | string | null;
  capitalize?: number | boolean | null;
  new_remaining_months?: number | null;
  new_residual_value?: number | string | null;
}

export interface EnginePostingInput {
  id?: number;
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

export interface UnifiedAssetMetrics {
  grossCost: number;
  residualValue: number;
  lifeMonths: number;
  accumDep: number;
  accumImp: number;
  carryingAmount: number;
  remainingMonths: number;
  startDepYm: string | null;
  disposedDate: string | null;
  hfsDate: string | null;
  isDisposed: boolean;
  isHeldForSale: boolean;
  isVoided: boolean;
  isDiscontinued: boolean;
  monthlyDepMap: Map<string, number>;
  getMonthlyDep: (ym: string) => number;
}

const LIFECYCLE_CONDITION_TOKENS = new Set([
  "discontinued",
  "disposed",
  "derecognised",
  "derecognized",
  "deactivated",
  "in use",
  "held for sale",
  "written off",
  "voided",
  "archived",
]);

export function isVoidedAsset(asset: EngineAssetInput): boolean {
  return (
    Number(asset.record_status_id) === 2 ||
    asset.record_status === "voided" ||
    asset.record_status === "archived" ||
    asset.is_active === 0 ||
    asset.is_active === false
  );
}

/**
 * Returns true if the raw `condition` string is actually a lifecycle status
 * rather than a physical condition state.
 */
export function isLifecycleConditionValue(raw?: string | null): boolean {
  if (!raw) return false;
  return LIFECYCLE_CONDITION_TOKENS.has(raw.trim().toLowerCase());
}

/**
 * Restricts CONDITION display strictly to physical condition states
 * (Good, Poor, Damaged, For repair, Fair, New, Under Maintenance).
 * Lifecycle states like "Discontinued" or "Deactivated" return "—" here
 * and are represented strictly in the STATUS column.
 */
export function normalizePhysicalCondition(raw?: string | null): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "—";
  if (isLifecycleConditionValue(trimmed)) return "—";
  return trimmed;
}

/**
 * First depreciation YYYY-MM based on entity depreciation convention:
 *   1 = MID  (<=15th -> same month, >15th -> next month)
 *   2 = NEXT (always next month)
 *   3 = FULL (same month)
 */
export function getFirstDepYm(
  dateStr?: string | null,
  conventionId: number = 1
): string | null {
  if (!dateStr) return null;
  const clean = String(dateStr).split("T")[0];
  const parts = clean.split("-").map(Number);
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n)) || !parts[0] || !parts[1]) {
    return null;
  }
  let y = parts[0];
  let m = parts[1];
  const d = parts[2] || 1;

  if (conventionId === 2 || (conventionId === 1 && d > 15)) {
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return `${y}-${String(m).padStart(2, "0")}`;
}

export function nextYm(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (m >= 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

export function ymDiff(startYm: string, endYm: string): number {
  const [sy, sm] = startYm.split("-").map(Number);
  const [ey, em] = endYm.split("-").map(Number);
  return (ey - sy) * 12 + (em - sm);
}

function addMonthsYm(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

export function computeMonthlyCharge(params: {
  methodId: number;
  grossCost: number;
  carryingBefore: number;
  residual: number;
  remainingMonths: number;
  totalLifeMonths: number;
  monthIndex: number;
  totalUnits?: number;
  unitsPerYear?: number;
}): number {
  const {
    methodId,
    grossCost,
    carryingBefore,
    residual,
    remainingMonths,
    totalLifeMonths,
    monthIndex,
    totalUnits = 0,
    unitsPerYear = 0,
  } = params;

  if (methodId === 5 || remainingMonths <= 0) return 0;
  const depreciableRemaining = Math.max(0, r2(carryingBefore - residual));
  if (depreciableRemaining <= 0) return 0;

  if (methodId === 2) {
    // Double-declining balance
    const lifeYears = Math.max(1, totalLifeMonths / 12);
    const monthlyRate = 2 / lifeYears / 12;
    return r2(Math.min(depreciableRemaining, carryingBefore * monthlyRate));
  }

  if (methodId === 3) {
    // Sum-of-the-years' digits
    const lifeYears = Math.max(1, Math.round(totalLifeMonths / 12));
    const sydSum = (lifeYears * (lifeYears + 1)) / 2;
    const yearIdx = Math.min(lifeYears - 1, Math.floor(monthIndex / 12));
    const remainingYears = Math.max(1, lifeYears - yearIdx);
    const totalDepreciable = Math.max(0, grossCost - residual);
    const charge = ((remainingYears / sydSum) * totalDepreciable) / 12;
    return r2(Math.min(depreciableRemaining, charge));
  }

  if (methodId === 4 && totalUnits > 0 && unitsPerYear > 0) {
    // Units of production
    const unitsPerMonth = unitsPerYear / 12;
    const charge = Math.max(0, grossCost - residual) * (unitsPerMonth / totalUnits);
    return r2(Math.min(depreciableRemaining, charge));
  }

  // Straight-line (1) or fallback
  return r2(Math.min(depreciableRemaining, depreciableRemaining / remainingMonths));
}

/**
 * Computes IAS 36 capped impairment loss for an approved impairment event (event_type_id === 1).
 * Loss is strictly bounded to [0, carryingBeforeEvent] so Accum. Dep. + Accum. Imp. NEVER exceeds Cost.
 */
export function computeCappedImpairmentLoss(
  carryingBeforeEvent: number,
  ev: EngineEventInput
): number {
  const maxLoss = Math.max(0, r2(carryingBeforeEvent));
  if (maxLoss <= 0) return 0;

  const hasRecoverableInput =
    (ev.fvlcd !== null && ev.fvlcd !== undefined && String(ev.fvlcd).trim() !== "") ||
    (ev.viu !== null && ev.viu !== undefined && String(ev.viu).trim() !== "");

  if (hasRecoverableInput) {
    const recoverable = Math.max(Number(ev.fvlcd || 0), Number(ev.viu || 0));
    return r2(Math.min(maxLoss, Math.max(0, maxLoss - recoverable)));
  }

  const rawImpact = Math.max(0, Number(ev.impact || 0));
  return r2(Math.min(maxLoss, rawImpact));
}

/**
 * Unified calculation of an asset's carrying amount, accumulated depreciation,
 * accumulated impairment, monthly depreciation schedule, and lifecycle flags as of `asOfDate`.
 */
export function computeUnifiedAssetMetrics(params: {
  asset: EngineAssetInput;
  approvedEvents: EngineEventInput[];
  persistedPostings?: EnginePostingInput[];
  conventionId?: number;
  asOfDate: string;
}): UnifiedAssetMetrics {
  const { asset, approvedEvents, persistedPostings = [], conventionId = 1, asOfDate } = params;
  const asOf = asOfDate.slice(0, 10);
  const asOfYm = asOf.slice(0, 7);

  const costInitial = r2(Number(asset.acquisition_cost ?? asset.cost_per_item ?? 0));
  const initialResidual = r2(Number(asset.residual_value ?? 0));
  const totalLifeMonths =
    Number(asset.life_months) > 0
      ? Number(asset.life_months)
      : Math.max(12, Number(asset.life_span || 5) * 12);
  const methodId = Number(asset.depreciation_method_id || 1);

  const availDate = String(asset.available_for_use_date || asset.date_acquired || "").slice(0, 10);
  const startDepYm = getFirstDepYm(availDate, conventionId);

  const sortedEvents = approvedEvents
    .filter((e) => !e.event_date || String(e.event_date).slice(0, 10) <= asOf)
    .slice()
    .sort((a, b) => String(a.event_date || "").localeCompare(String(b.event_date || "")));

  const dispEvent = sortedEvents.find((e) => e.event_type_id === 6);
  const hfsEvent = sortedEvents.find((e) => e.event_type_id === 5);
  const disposedDate = dispEvent?.event_date ? String(dispEvent.event_date).slice(0, 10) : null;
  const hfsDate = hfsEvent?.event_date ? String(hfsEvent.event_date).slice(0, 10) : null;

  const isDisposed = Boolean(disposedDate && disposedDate <= asOf);
  const isHeldForSale = !isDisposed && Boolean(hfsDate && hfsDate <= asOf);
  const isVoided = isVoidedAsset(asset);
  const isDiscontinued = (asset.condition || "").trim().toLowerCase() === "discontinued";

  const monthlyDepMap = new Map<string, number>();

  if (isVoided || isDisposed) {
    return {
      grossCost: costInitial,
      residualValue: initialResidual,
      lifeMonths: totalLifeMonths,
      accumDep: 0,
      accumImp: 0,
      carryingAmount: 0,
      remainingMonths: 0,
      startDepYm,
      disposedDate,
      hfsDate,
      isDisposed,
      isHeldForSale: false,
      isVoided,
      isDiscontinued,
      monthlyDepMap,
      getMonthlyDep: () => 0,
    };
  }

  // Index persisted postings by period (YYYY-MM)
  const postingByPeriod = new Map<string, EnginePostingInput>();
  for (const p of persistedPostings) {
    if (p.period) {
      postingByPeriod.set(p.period, p);
      const depVal = r2(Number(p.depreciation ?? 0));
      if (depVal > 0) monthlyDepMap.set(p.period, depVal);
    }
  }

  // Effective stop month for depreciation
  let stopYm = asOfYm;
  if (hfsDate && hfsDate.slice(0, 7) < stopYm) {
    stopYm = hfsDate.slice(0, 7);
  }

  // Check if persisted postings are already complete through stopYm
  const eligiblePostings = persistedPostings
    .filter((p) => p.period && p.period <= stopYm)
    .sort((a, b) => a.period.localeCompare(b.period));

  const latestPosting = eligiblePostings[eligiblePostings.length - 1];
  const hasUpToDatePostings =
    Boolean(latestPosting) &&
    Boolean(startDepYm) &&
    (latestPosting.period === stopYm || Number(latestPosting.remaining_months_after ?? 1) === 0);

  let grossCost = costInitial;
  let residual = initialResidual;
  let remainingMonths = totalLifeMonths;
  let accumDep = 0;
  let accumImp = 0;
  let carrying = grossCost;

  if (hasUpToDatePostings && latestPosting) {
    grossCost = r2(Number(latestPosting.gross_after ?? costInitial));
    accumDep = Math.max(0, r2(Number(latestPosting.accum_depreciation_after ?? 0)));
    const rawAccumImp = Math.max(0, r2(Number(latestPosting.accum_impairment_after ?? 0)));
    // IAS 36 carrying amount cap
    accumImp = r2(Math.min(Math.max(0, r2(grossCost - accumDep)), rawAccumImp));
    carrying = Math.max(0, r2(grossCost - accumDep - accumImp));
    remainingMonths = Math.max(0, Number(latestPosting.remaining_months_after ?? 0));
  } else {
    // Walk month-by-month with the exact same IAS 16 / IAS 36 logic as Asset Register Detail
    let hfsActive = false;
    const eventsByMonth = new Map<string, EngineEventInput[]>();
    const preStartEvents: EngineEventInput[] = [];
    for (const ev of sortedEvents) {
      const ym = String(ev.event_date || "").slice(0, 7);
      if (!ym || (startDepYm && ym < startDepYm)) {
        preStartEvents.push(ev);
      } else {
        const list = eventsByMonth.get(ym) || [];
        list.push(ev);
        eventsByMonth.set(ym, list);
      }
    }

    const applyEvent = (ev: EngineEventInput) => {
      if (ev.event_type_id === 1) {
        const loss = computeCappedImpairmentLoss(carrying, ev);
        if (loss > 0) {
          accumImp = r2(accumImp + loss);
          carrying = Math.max(0, r2(grossCost - accumDep - accumImp));
        }
      } else if (ev.event_type_id === 3) {
        if (ev.new_remaining_months && Number(ev.new_remaining_months) > 0) {
          remainingMonths = Number(ev.new_remaining_months);
        }
        if (ev.new_residual_value !== null && ev.new_residual_value !== undefined) {
          residual = r2(Number(ev.new_residual_value));
        }
      } else if (ev.event_type_id === 4 && ev.capitalize !== 0) {
        const addAmt = r2(Math.max(0, Number(ev.amount ?? ev.impact ?? 0)));
        if (addAmt > 0) {
          grossCost = r2(grossCost + addAmt);
          carrying = Math.max(0, r2(grossCost - accumDep - accumImp));
        }
      } else if (ev.event_type_id === 5) {
        hfsActive = true;
      }
    };

    for (const ev of preStartEvents) {
      applyEvent(ev);
    }

    if (startDepYm && startDepYm <= asOfYm) {
      let ym = startDepYm;
      let monthIndex = 0;
      let guard = 0;
      while (ym <= asOfYm && guard < 600) {
        guard++;
        if (!hfsActive && methodId !== 5 && remainingMonths > 0) {
          const persisted = postingByPeriod.get(ym);
          const dep =
            persisted && persisted.depreciation !== null && persisted.depreciation !== undefined
              ? r2(Math.max(0, Number(persisted.depreciation)))
              : computeMonthlyCharge({
                  methodId,
                  grossCost,
                  carryingBefore: carrying,
                  residual,
                  remainingMonths,
                  totalLifeMonths,
                  monthIndex,
                  totalUnits: Number(asset.total_units || 0),
                  unitsPerYear: Number(asset.units_per_year || 0),
                });
          if (dep > 0) {
            monthlyDepMap.set(ym, dep);
            accumDep = r2(accumDep + dep);
            carrying = Math.max(0, r2(grossCost - accumDep - accumImp));
          }
          remainingMonths = Math.max(0, remainingMonths - 1);
        }

        const monthEvents = eventsByMonth.get(ym) || [];
        for (const ev of monthEvents) {
          applyEvent(ev);
        }

        ym = nextYm(ym);
        monthIndex++;
      }
    } else {
      for (const [, evs] of Array.from(eventsByMonth.entries()).sort((a, b) =>
        a[0].localeCompare(b[0])
      )) {
        for (const ev of evs) {
          applyEvent(ev);
        }
      }
    }

    // Final defensive IAS 36 invariant guarantee
    accumImp = r2(Math.min(Math.max(0, r2(grossCost - accumDep)), accumImp));
    carrying = Math.max(0, r2(grossCost - accumDep - accumImp));
  }

  // Helper for historical & future forecast months
  const prospectiveMonthlyDep =
    !isHeldForSale && methodId !== 5 && remainingMonths > 0
      ? r2(Math.max(0, carrying - residual) / remainingMonths)
      : 0;
  const forecastEndYm =
    remainingMonths > 0 ? addMonthsYm(asOfYm, remainingMonths) : asOfYm;

  const getMonthlyDep = (ym: string): number => {
    if (monthlyDepMap.has(ym)) return monthlyDepMap.get(ym) || 0;
    if (!startDepYm || ym < startDepYm) return 0;
    if (isHeldForSale && hfsDate && ym > hfsDate.slice(0, 7)) return 0;
    if (ym > asOfYm) {
      if (isHeldForSale || isDiscontinued || prospectiveMonthlyDep <= 0) return 0;
      if (ym > forecastEndYm) return 0;
      return prospectiveMonthlyDep;
    }
    return 0;
  };

  return {
    grossCost,
    residualValue: residual,
    lifeMonths: totalLifeMonths,
    accumDep,
    accumImp,
    carryingAmount: carrying,
    remainingMonths,
    startDepYm,
    disposedDate,
    hfsDate,
    isDisposed: false,
    isHeldForSale,
    isVoided: false,
    isDiscontinued,
    monthlyDepMap,
    getMonthlyDep,
  };
}
