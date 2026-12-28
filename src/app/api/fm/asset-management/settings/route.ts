import crypto from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { cachedDirectusList } from "../_lib/lookupCache";
import type {
  AssetSettingsPayload,
  AssetClassRow,
  SaveAssetSettingsRequest,
  LookupOption,
  ApprovalEventTypeOption,
  PolicyChangeItem,
  PolicyRevisionEntry,
  PolicyRevisionSnapshot,
} from "@/modules/financial-management/asset-management/settings/types";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

interface DirectusAssetSettings {
  id: number;
  capitalisation_threshold: number | string;
  approval_enabled: number | boolean;
  approval_threshold: number | string;
  depreciation_convention_id: number;
  transfer_revaluation_surplus: number | boolean;
}

interface DirectusAssetClass {
  id: number;
  name: string;
  tag_prefix: string;
  depreciation_method_id: number;
  default_life_months: number;
  residual_percent: number | string;
  measurement_model_id: number;
  is_active: number | boolean;
}

interface DirectusEventType {
  id: number;
  code: string;
  name: string;
  requires_approval: number | boolean;
}

interface DirectusPeriodClose {
  id: number;
  closed_through: string;
  reopened_at?: string | null;
}

interface DirectusAssetRef {
  id: number;
  asset_class_id?: number | null;
}

interface DirectusAuditLogRow {
  id: number;
  logged_at?: string | null;
  created_at?: string | null;
  date_created?: string | null;
  user_id?: number | null;
  user_name?: string | null;
  role_name?: string | null;
  action_id?: number | null;
  asset_id?: number | null;
  details?: unknown;
  changes?: unknown;
}

interface DirectusAuditAction {
  id: number;
  code?: string | null;
  name?: string | null;
}

interface DirectusUserRow {
  user_id: number;
  user_fname?: string | null;
  user_lname?: string | null;
}

const fmtPeso = (val: number) =>
  `₱${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

function formatPhtTimestamp(isoStr?: string | null): string {
  if (!isoStr) return "—";
  try {
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return isoStr;
    return (
      dt.toLocaleString("en-US", {
        timeZone: "Asia/Manila",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }) + " PHT"
    );
  } catch {
    return isoStr;
  }
}

function getTodayPhtIsoDate(): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const d = parts.find((p) => p.type === "day")?.value || "01";
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

async function resolveCurrentUser(): Promise<{
  userId: number;
  userName: string;
  roleName: string;
}> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("vos_access_token")?.value;
    if (!token) {
      return { userId: 24, userName: "System User", roleName: "Admin" };
    }
    const parts = token.split(".");
    if (parts.length < 2) {
      return { userId: 24, userName: "System User", roleName: "Admin" };
    }
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<
      string,
      unknown
    >;

    const rawId = payload.sub ?? payload.user_id ?? payload.id ?? payload.UserId;
    const userId = Number(rawId) > 0 ? Number(rawId) : 24;

    const first = String(
      payload.Firstname ?? payload.FirstName ?? payload.firstName ?? payload.first_name ?? ""
    ).trim();
    const last = String(
      payload.Lastname ?? payload.LastName ?? payload.lastName ?? payload.last_name ?? ""
    ).trim();
    const fullName = `${first} ${last}`.trim() || String(payload.Email ?? payload.email ?? "Asset Manager");
    const roleName = String(
      payload.Role ?? payload.role ?? payload.role_name ?? payload.user_role ?? "Accounting Staff"
    ).trim();

    return { userId, userName: fullName, roleName };
  } catch {
    return { userId: 24, userName: "System User", roleName: "Admin" };
  }
}

async function safeList<T>(path: string): Promise<T[]> {
  if (!API_BASE_URL) return [];
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: T[] };
    return Array.isArray(json.data) ? json.data : [];
  } catch {
    return [];
  }
}

function generateTagPrefix(name: string, usedPrefixes: Set<string>): string {
  const letters = name.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const base = (letters.slice(0, 3) || "AST").padEnd(3, "X");
  if (!usedPrefixes.has(base)) {
    usedPrefixes.add(base);
    return base;
  }
  for (let i = 1; i <= 99; i++) {
    const candidate = `${base.slice(0, 2)}${i}`;
    if (!usedPrefixes.has(candidate)) {
      usedPrefixes.add(candidate);
      return candidate;
    }
  }
  return base;
}

function parseJsonSafe(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function parseChangesSafe(raw: unknown): PolicyChangeItem[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  }

  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      field: String(item.field ?? item.label ?? ""),
      from: String(item.from ?? "—"),
      to: String(item.to ?? "—"),
    }))
    .filter((item) => item.field.length > 0);
}

function extractPolicyHistory(
  logs: DirectusAuditLogRow[],
  userMap: Map<number, string>
): PolicyRevisionEntry[] {
  const policyLogs = logs.filter((log) => {
    const det = parseJsonSafe(log.details);
    return det?.kind === "POLICY_REVISION";
  });

  // Sort ascending to assign fallback sequential version numbers, then return newest first
  const asc = policyLogs.slice().sort((a, b) => a.id - b.id);
  const mapped: PolicyRevisionEntry[] = asc.map((log, idx) => {
    const det = parseJsonSafe(log.details) || {};
    const version = Number(det.version) > 0 ? Number(det.version) : idx + 1;
    const timestamp = log.logged_at || log.created_at || log.date_created || "";
    const effectiveDate =
      typeof det.effective_date === "string" && det.effective_date
        ? det.effective_date
        : timestamp.slice(0, 10) || "—";
    const updatedBy =
      log.user_name || (log.user_id ? userMap.get(log.user_id) : undefined) || "System";
    const snapshot =
      det.after && typeof det.after === "object"
        ? (det.after as PolicyRevisionSnapshot)
        : null;

    return {
      id: log.id,
      version,
      effective_date: effectiveDate,
      logged_at: timestamp,
      logged_at_pht: formatPhtTimestamp(timestamp),
      updated_by: updatedBy,
      role_name: log.role_name || undefined,
      reason: typeof det.reason === "string" ? det.reason : null,
      changes: parseChangesSafe(log.changes),
      snapshot,
    };
  });

  return mapped.reverse();
}

export async function GET() {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "Directus API URL not configured" }, { status: 500 });
    }

    const [
      settingsRows,
      classRows,
      eventTypeRows,
      conventions,
      measurementModels,
      depreciationMethods,
      closes,
      assetRefs,
      auditLogs,
      users,
    ] = await Promise.all([
      safeList<DirectusAssetSettings>("/items/asset_settings?limit=1"),
      safeList<DirectusAssetClass>("/items/asset_classes?filter[is_active][_eq]=1&sort=id&limit=200"),
      safeList<DirectusEventType>("/items/asset_event_types?sort=sort_order,id&limit=50"),
      cachedDirectusList<LookupOption>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/asset_depreciation_conventions?sort=sort_order,id&limit=20"
      ),
      cachedDirectusList<LookupOption>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/asset_measurement_models?sort=sort_order,id&limit=20"
      ),
      cachedDirectusList<LookupOption>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/asset_depreciation_methods?sort=sort_order,id&limit=20"
      ),
      safeList<DirectusPeriodClose>(
        "/items/asset_period_closes?sort=-id&limit=1"
      ),
      safeList<DirectusAssetRef>("/items/assets_and_equipment?fields=id,asset_class_id&limit=1000"),
      safeList<DirectusAuditLogRow>(
        "/items/asset_audit_log?filter[asset_id][_null]=true&sort=-id&limit=500"
      ),
      cachedDirectusList<DirectusUserRow>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/user?fields=user_id,user_fname,user_lname&limit=500"
      ),
    ]);

    const latestClose = closes[0] || null;
    const hasClosedPeriod = Boolean(latestClose && !latestClose.reopened_at);
    const closedThrough = hasClosedPeriod ? latestClose.closed_through : null;

    const usedClassIds = new Set<number>();
    for (const a of assetRefs) {
      if (a.asset_class_id) usedClassIds.add(Number(a.asset_class_id));
    }

    const userMap = new Map<number, string>(
      users.map((u) => [
        u.user_id,
        `${u.user_fname || ""} ${u.user_lname || ""}`.trim() || `User #${u.user_id}`,
      ])
    );

    const rawSettings = settingsRows[0];
    const settings = {
      id: rawSettings?.id || 1,
      capitalisation_threshold: Number(rawSettings?.capitalisation_threshold ?? 15000),
      depreciation_convention_id: Number(rawSettings?.depreciation_convention_id ?? 1),
      transfer_revaluation_surplus: Boolean(rawSettings?.transfer_revaluation_surplus),
      approval_enabled: rawSettings ? Boolean(rawSettings.approval_enabled) : true,
      approval_threshold: Number(rawSettings?.approval_threshold ?? 50000),
    };

    const classes: AssetClassRow[] = classRows.map((c) => ({
      id: c.id,
      name: c.name,
      tag_prefix: c.tag_prefix,
      measurement_model_id: Number(c.measurement_model_id || 1),
      depreciation_method_id: Number(c.depreciation_method_id || 1),
      useful_life_years: Math.max(0, Number((Number(c.default_life_months || 0) / 12).toFixed(2))),
      residual_percent: Number(c.residual_percent || 0),
      in_use: usedClassIds.has(c.id),
    }));

    const eventTypes: ApprovalEventTypeOption[] = eventTypeRows.map((e) => ({
      id: e.id,
      code: e.code,
      name: e.name,
      requires_approval: Boolean(e.requires_approval),
    }));

    const policyHistory = extractPolicyHistory(auditLogs, userMap);

    const payload: AssetSettingsPayload = {
      hasClosedPeriod,
      closedThrough,
      settings,
      classes,
      eventTypes,
      conventions,
      measurementModels,
      depreciationMethods,
      policyHistory,
    };

    return NextResponse.json(payload);
  } catch (error: unknown) {
    console.error("GET /api/fm/asset-management/settings error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load settings" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    if (!API_BASE_URL) {
      return NextResponse.json({ error: "Directus API URL not configured" }, { status: 500 });
    }

    const body = (await req.json()) as SaveAssetSettingsRequest;
    const nowIso = new Date().toISOString();
    const actor = await resolveCurrentUser();

    // Check period close lock state + existing settings/classes/eventTypes/lookups + existing policy history
    const [
      closes,
      existingSettingsList,
      existingClasses,
      existingEventTypes,
      assetRefs,
      conventions,
      measurementModels,
      depreciationMethods,
      auditActions,
      existingAuditLogs,
    ] = await Promise.all([
      safeList<DirectusPeriodClose>(
        "/items/asset_period_closes?sort=-id&limit=1"
      ),
      safeList<DirectusAssetSettings>("/items/asset_settings?limit=1"),
      safeList<DirectusAssetClass>("/items/asset_classes?filter[is_active][_eq]=1&sort=id&limit=200"),
      safeList<DirectusEventType>("/items/asset_event_types?sort=sort_order,id&limit=50"),
      safeList<DirectusAssetRef>("/items/assets_and_equipment?fields=id,asset_class_id&limit=1000"),
      cachedDirectusList<LookupOption>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/asset_depreciation_conventions?sort=sort_order,id&limit=20"
      ),
      cachedDirectusList<LookupOption>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/asset_measurement_models?sort=sort_order,id&limit=20"
      ),
      cachedDirectusList<LookupOption>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/asset_depreciation_methods?sort=sort_order,id&limit=20"
      ),
      cachedDirectusList<DirectusAuditAction>(
        API_BASE_URL,
        AUTH_HEADERS,
        "/items/asset_audit_actions?fields=id,code,name&limit=100"
      ),
      safeList<DirectusAuditLogRow>(
        "/items/asset_audit_log?filter[asset_id][_null]=true&sort=-id&limit=500"
      ),
    ]);

    const latestClose = closes[0] || null;
    const hasClosedPeriod = Boolean(latestClose && !latestClose.reopened_at);
    const closedThrough = hasClosedPeriod ? String(latestClose.closed_through || "").slice(0, 10) : null;

    // Effective date validation — prospective application & closed-period protection
    const effectiveDate =
      typeof body.effective_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_date)
        ? body.effective_date
        : getTodayPhtIsoDate();

    if (hasClosedPeriod && closedThrough && effectiveDate <= closedThrough) {
      return NextResponse.json(
        {
          error: `Effective date (${effectiveDate}) cannot fall on or before the latest closed period (${closedThrough}). Policy changes apply prospectively only.`,
        },
        { status: 400 }
      );
    }

    const existingSettings = existingSettingsList[0];
    const existingClassMap = new Map<number, DirectusAssetClass>(
      existingClasses.map((c) => [c.id, c])
    );
    const existingEventTypeMap = new Map<number, DirectusEventType>(
      existingEventTypes.map((e) => [e.id, e])
    );
    const usedClassIds = new Set<number>(
      assetRefs.map((a) => Number(a.asset_class_id)).filter((n) => n > 0)
    );

    const convNameMap = new Map<number, string>(conventions.map((c) => [c.id, c.name]));
    const modelNameMap = new Map<number, string>(measurementModels.map((m) => [m.id, m.name]));
    const methodNameMap = new Map<number, string>(depreciationMethods.map((m) => [m.id, m.name]));

    // Enforce DOCX rule: Class names cannot be empty, duplicated, or start with "Land" / "Building"
    const seenClassNames = new Set<string>();
    for (const cls of body.classes || []) {
      const trimmed = (cls.name || "").trim();
      if (!trimmed) {
        return NextResponse.json({ error: "Asset class name cannot be empty." }, { status: 400 });
      }
      if (/^(land|building)\b/i.test(trimmed)) {
        return NextResponse.json(
          { error: `Class "${trimmed}" is not allowed (Land and Building are handled separately).` },
          { status: 400 }
        );
      }
      const lower = trimmed.toLowerCase();
      if (seenClassNames.has(lower)) {
        return NextResponse.json(
          { error: `Duplicate asset class name "${trimmed}" is not allowed.` },
          { status: 400 }
        );
      }
      seenClassNames.add(lower);
    }

    // Build structured field-by-field diff BEFORE applying mutations
    const changes: PolicyChangeItem[] = [];
    const newCapThreshold = Number(body.settings.capitalisation_threshold || 0);
    const prevCapThreshold = Number(existingSettings?.capitalisation_threshold ?? 15000);
    if (newCapThreshold !== prevCapThreshold) {
      changes.push({
        field: "Capitalisation threshold",
        from: fmtPeso(prevCapThreshold),
        to: fmtPeso(newCapThreshold),
      });
    }

    const effectiveConvId = hasClosedPeriod
      ? Number(existingSettings?.depreciation_convention_id ?? 1)
      : Number(body.settings.depreciation_convention_id || 1);
    const prevConvId = Number(existingSettings?.depreciation_convention_id ?? 1);
    if (effectiveConvId !== prevConvId) {
      changes.push({
        field: "Depreciation start convention",
        from: convNameMap.get(prevConvId) || `#${prevConvId}`,
        to: convNameMap.get(effectiveConvId) || `#${effectiveConvId}`,
      });
    }

    const effectiveSurplus = hasClosedPeriod
      ? Boolean(existingSettings?.transfer_revaluation_surplus)
      : Boolean(body.settings.transfer_revaluation_surplus);
    const prevSurplus = Boolean(existingSettings?.transfer_revaluation_surplus);
    const surplusLabel = (v: boolean) =>
      v ? "Transfer to RE as asset is used (IAS 16.41)" : "Transfer to RE on derecognition only (IAS 16.41)";
    if (effectiveSurplus !== prevSurplus) {
      changes.push({
        field: "Revaluation surplus",
        from: surplusLabel(prevSurplus),
        to: surplusLabel(effectiveSurplus),
      });
    }

    const newApprovalEnabled = Boolean(body.settings.approval_enabled);
    const prevApprovalEnabled = existingSettings ? Boolean(existingSettings.approval_enabled) : true;
    if (newApprovalEnabled !== prevApprovalEnabled) {
      changes.push({
        field: "Second-person approval required",
        from: prevApprovalEnabled ? "Enabled" : "Disabled",
        to: newApprovalEnabled ? "Enabled" : "Disabled",
      });
    }

    const newApprovalThreshold = Number(body.settings.approval_threshold || 0);
    const prevApprovalThreshold = Number(existingSettings?.approval_threshold ?? 50000);
    if (newApprovalThreshold !== prevApprovalThreshold) {
      changes.push({
        field: "Approval threshold (₱ impact)",
        from: fmtPeso(prevApprovalThreshold),
        to: fmtPeso(newApprovalThreshold),
      });
    }

    // Track deleted classes
    const deletedSet = new Set<number>(body.deletedClassIds || []);
    for (const delId of deletedSet) {
      if (usedClassIds.has(delId)) continue;
      const prev = existingClassMap.get(delId);
      if (prev) {
        changes.push({
          field: `Asset class removed: ${prev.name}`,
          from: `${methodNameMap.get(prev.depreciation_method_id) || "Straight-line"}, ${Number((prev.default_life_months / 12).toFixed(2))} yrs, ${Number(prev.residual_percent)}% residual`,
          to: "Removed",
        });
      }
    }

    // Track added/updated classes
    for (const cls of body.classes || []) {
      const name = cls.name.trim();
      const lifeYears = Math.max(0, Number(cls.useful_life_years || 0));
      const lifeMonths = Math.round(lifeYears * 12);
      const residualPct = Math.max(0, Math.min(100, Number(cls.residual_percent || 0)));
      const methodId = Number(cls.depreciation_method_id || 1);

      if (cls.id && existingClassMap.has(cls.id)) {
        const prev = existingClassMap.get(cls.id)!;
        const modelId = hasClosedPeriod
          ? Number(prev.measurement_model_id || 1)
          : Number(cls.measurement_model_id || 1);
        if (prev.name !== name) {
          changes.push({ field: `Asset class name`, from: prev.name, to: name });
        }
        if (Number(prev.measurement_model_id) !== modelId) {
          changes.push({
            field: `${name} — Measurement model`,
            from: modelNameMap.get(prev.measurement_model_id) || `#${prev.measurement_model_id}`,
            to: modelNameMap.get(modelId) || `#${modelId}`,
          });
        }
        if (Number(prev.depreciation_method_id) !== methodId) {
          changes.push({
            field: `${name} — Default method`,
            from: methodNameMap.get(prev.depreciation_method_id) || `#${prev.depreciation_method_id}`,
            to: methodNameMap.get(methodId) || `#${methodId}`,
          });
        }
        if (Number(prev.default_life_months) !== lifeMonths) {
          changes.push({
            field: `${name} — Useful life (yrs)`,
            from: `${Number((Number(prev.default_life_months || 0) / 12).toFixed(2))} yrs`,
            to: `${lifeYears} yrs`,
          });
        }
        if (Number(prev.residual_percent) !== residualPct) {
          changes.push({
            field: `${name} — Residual %`,
            from: `${Number(prev.residual_percent || 0)}%`,
            to: `${residualPct}%`,
          });
        }
      } else {
        const modelId = Number(cls.measurement_model_id || 1);
        changes.push({
          field: `Asset class added: ${name}`,
          from: "—",
          to: `${modelNameMap.get(modelId) || "Cost model"}, ${methodNameMap.get(methodId) || "Straight-line"}, ${lifeYears} yrs, ${residualPct}% residual`,
        });
      }
    }

    // Track approval entry type changes
    for (const ev of body.eventTypes || []) {
      const prevEv = existingEventTypeMap.get(ev.id);
      if (prevEv && Boolean(prevEv.requires_approval) !== Boolean(ev.requires_approval)) {
        changes.push({
          field: `Approval required — ${prevEv.name}`,
          from: prevEv.requires_approval ? "Yes" : "No",
          to: ev.requires_approval ? "Yes" : "No",
        });
      }
    }

    // 1. Update asset_settings (id = 1), respecting period-close locks
    const settingsPatch: Record<string, unknown> = {
      capitalisation_threshold: newCapThreshold,
      approval_enabled: newApprovalEnabled ? 1 : 0,
      approval_threshold: newApprovalThreshold,
      depreciation_convention_id: effectiveConvId,
      transfer_revaluation_surplus: effectiveSurplus ? 1 : 0,
      updated_at: nowIso,
      updated_by: actor.userId,
    };

    const patchSettingsRes = await fetch(
      `${API_BASE_URL}/items/asset_settings/${existingSettings?.id || 1}`,
      {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify(settingsPatch),
      }
    );

    if (!patchSettingsRes.ok) {
      const errText = await patchSettingsRes.text();
      throw new Error(`Failed to save asset_settings: ${errText}`);
    }

    // 2. Delete removed unused classes
    for (const delId of deletedSet) {
      if (usedClassIds.has(delId)) continue;
      const delRes = await fetch(`${API_BASE_URL}/items/asset_classes/${delId}`, {
        method: "DELETE",
        headers: AUTH_HEADERS,
      });
      if (!delRes.ok) {
        const errText = await delRes.text();
        throw new Error(`Failed to delete asset class #${delId}: ${errText}`);
      }
    }

    // 3. Upsert asset_classes
    const usedPrefixes = new Set<string>(
      existingClasses
        .filter((c) => !deletedSet.has(c.id))
        .map((c) => (c.tag_prefix || "").toUpperCase())
    );

    const afterClassesSnapshot: PolicyRevisionSnapshot["classes"] = [];

    for (const cls of body.classes || []) {
      const name = cls.name.trim();
      const lifeMonths = Math.max(0, Math.round(Number(cls.useful_life_years || 0) * 12));
      const residualPct = Math.max(0, Math.min(100, Number(cls.residual_percent || 0)));
      const methodId = Number(cls.depreciation_method_id || 1);

      if (cls.id && existingClassMap.has(cls.id)) {
        const prev = existingClassMap.get(cls.id)!;
        const modelId = hasClosedPeriod
          ? Number(prev.measurement_model_id || 1)
          : Number(cls.measurement_model_id || 1);
        const patchClsRes = await fetch(`${API_BASE_URL}/items/asset_classes/${cls.id}`, {
          method: "PATCH",
          headers: AUTH_HEADERS,
          body: JSON.stringify({
            name,
            depreciation_method_id: methodId,
            default_life_months: lifeMonths,
            residual_percent: residualPct,
            measurement_model_id: modelId,
            updated_at: nowIso,
            updated_by: actor.userId,
          }),
        });
        if (!patchClsRes.ok) {
          const errText = await patchClsRes.text();
          throw new Error(`Failed to update asset class "${name}": ${errText}`);
        }
        afterClassesSnapshot.push({
          name,
          measurement_model: modelNameMap.get(modelId) || "Cost model",
          depreciation_method: methodNameMap.get(methodId) || "Straight-line",
          useful_life_years: Math.max(0, Number((lifeMonths / 12).toFixed(2))),
          residual_percent: residualPct,
        });
      } else {
        const modelId = Number(cls.measurement_model_id || 1);
        const prefix =
          cls.tag_prefix && cls.tag_prefix.trim()
            ? cls.tag_prefix.trim().toUpperCase().slice(0, 10)
            : generateTagPrefix(name, usedPrefixes);

        const insClsRes = await fetch(`${API_BASE_URL}/items/asset_classes`, {
          method: "POST",
          headers: AUTH_HEADERS,
          body: JSON.stringify({
            name,
            tag_prefix: prefix,
            depreciation_method_id: methodId,
            default_life_months: lifeMonths,
            residual_percent: residualPct,
            measurement_model_id: modelId,
            is_active: 1,
            row_version: 0,
            created_at: nowIso,
            created_by: actor.userId,
          }),
        });
        if (!insClsRes.ok) {
          const errText = await insClsRes.text();
          throw new Error(`Failed to create asset class "${name}": ${errText}`);
        }
        afterClassesSnapshot.push({
          name,
          measurement_model: modelNameMap.get(modelId) || "Cost model",
          depreciation_method: methodNameMap.get(methodId) || "Straight-line",
          useful_life_years: Math.max(0, Number((lifeMonths / 12).toFixed(2))),
          residual_percent: residualPct,
        });
      }
    }

    // 4. Update asset_event_types requires_approval flags
    const enabledEventTypeNames: string[] = [];
    for (const ev of body.eventTypes || []) {
      const patchEvRes = await fetch(`${API_BASE_URL}/items/asset_event_types/${ev.id}`, {
        method: "PATCH",
        headers: AUTH_HEADERS,
        body: JSON.stringify({
          requires_approval: ev.requires_approval ? 1 : 0,
          updated_at: nowIso,
          updated_by: actor.userId,
        }),
      });
      if (!patchEvRes.ok) {
        const errText = await patchEvRes.text();
        throw new Error(`Failed to update event type #${ev.id}: ${errText}`);
      }
      if (ev.requires_approval) {
        const name = existingEventTypeMap.get(ev.id)?.name;
        if (name) enabledEventTypeNames.push(name);
      }
    }

    // 5. Append immutable versioned Policy Revision record to asset_audit_log (hash-chained)
    const existingPolicyCount = existingAuditLogs.filter((log) => {
      const det = parseJsonSafe(log.details);
      return det?.kind === "POLICY_REVISION";
    }).length;
    const nextVersion = existingPolicyCount + 1;

    const settingsAction =
      auditActions.find((a) => /setting|policy/i.test(`${a.code || ""} ${a.name || ""}`)) ||
      auditActions.find((a) => /update|edit/i.test(`${a.code || ""} ${a.name || ""}`)) ||
      auditActions[0];

    const afterSnapshot: PolicyRevisionSnapshot = {
      capitalisation_threshold: newCapThreshold,
      depreciation_convention: convNameMap.get(effectiveConvId) || `#${effectiveConvId}`,
      revaluation_surplus: surplusLabel(effectiveSurplus),
      approval_enabled: newApprovalEnabled,
      approval_threshold: newApprovalThreshold,
      approval_entry_types: enabledEventTypeNames,
      classes: afterClassesSnapshot,
    };

    // Fetch latest row_hash for immutable hash-chain continuity
    let prevHash: string | null = null;
    const latestHashRes = await fetch(
      `${API_BASE_URL}/items/asset_audit_log?sort=-id&limit=1&fields=row_hash`,
      { headers: AUTH_HEADERS, cache: "no-store" }
    ).catch(() => null);
    if (latestHashRes && latestHashRes.ok) {
      const latestHashJson = (await latestHashRes.json()) as {
        data?: Array<{ row_hash?: string | null }>;
      };
      prevHash = latestHashJson.data?.[0]?.row_hash || null;
    }

    const detailsJsonString = JSON.stringify({
      kind: "POLICY_REVISION",
      version: nextVersion,
      effective_date: effectiveDate,
      closed_through: closedThrough,
      reason: (body.revision_reason || "").trim() || null,
      after: afterSnapshot,
    });

    const recordedChanges =
      changes.length > 0
        ? changes
        : [
            {
              field: "Policy review confirmation",
              from: "Current active policy",
              to: `Confirmed v${nextVersion} (effective ${effectiveDate})`,
            },
          ];

    const rowHash = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          prev: prevHash,
          ts: Date.now(),
          user_id: actor.userId,
          action_id: settingsAction?.id || 1,
          asset_id: null,
          details: detailsJsonString,
        })
      )
      .digest("hex");

    const auditPayload = {
      user_id: actor.userId,
      user_name: actor.userName,
      role_name: actor.roleName,
      action_id: settingsAction?.id || 1,
      asset_id: null,
      details: detailsJsonString,
      changes: recordedChanges,
      prev_hash: prevHash,
      row_hash: rowHash,
    };

    const auditRes = await fetch(`${API_BASE_URL}/items/asset_audit_log`, {
      method: "POST",
      headers: AUTH_HEADERS,
      body: JSON.stringify(auditPayload),
    });

    if (!auditRes.ok) {
      const errText = await auditRes.text().catch(() => "");
      console.error("Failed to write policy revision audit log:", auditRes.status, errText);
      throw new Error(
        `Settings updated, but failed to record policy version v${nextVersion} in audit log.`
      );
    }

    return NextResponse.json({
      success: true,
      version: nextVersion,
      effective_date: effectiveDate,
      message: `Policy v${nextVersion} saved (effective ${effectiveDate}).`,
    });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/settings error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to save settings" },
      { status: 500 }
    );
  }
}
