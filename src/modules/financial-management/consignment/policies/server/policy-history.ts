import { z } from "zod";
import type { PolicyHistoryChange, PolicyHistoryPage } from "../types";
import { pagination, query } from "./directus";

type Snapshot = Record<string, unknown>;
function snapshot(value: unknown): Snapshot {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Snapshot : {};
}

const fields = [
  ["warehouse", "Source warehouse", "warehouseBranchId"],
  ["warehouseAccount", "Warehouse inventory account", "warehouseAccountId"],
  ["consignmentAccount", "Consignment inventory account", "consignmentAccountId"],
  ["vatRate", "VAT rate"], ["ewtRate", "EWT rate"], ["defaultListingFeeTreatment", "Default listing fee treatment"],
] as const;

function display(row: Snapshot, key: string, idKey?: string) {
  if (!(key in row) && !(idKey && idKey in row)) return "Not recorded";
  const value = row[key];
  if (idKey) {
    const { name, code } = snapshot(value);
    if (name) return code ? code + " · " + name : String(name);
    return row[idKey] == null ? "Not set" : "Unavailable choice #" + row[idKey];
  }
  if (value == null) return "Not set";
  if (key === "defaultListingFeeTreatment") {
    if (value === "CONTRA_REVENUE") return "Contra-revenue";
    if (value === "DISTINCT_SERVICE_EXPENSE") return "Distinct service expense";
    return String(value);
  }
  return Number.isFinite(Number(value)) ? Number(value) + "%" : "Not set";
}

export function historyDetails(raw: unknown) {
  const details = snapshot(raw);
  const before = snapshot(details.before);
  const after = snapshot(details.after);
  const changes: PolicyHistoryChange[] = [];
  for (const [field, label, id] of fields) {
    const oldValue = display(before, field, id);
    const newValue = display(after, field, id);
    if (oldValue !== newValue) changes.push({ field, label, before: oldValue, after: newValue });
  }
  const version = Number(after.version ?? before.version ?? NaN);
  return { version: Number.isSafeInteger(version) ? version : null, changes };
}

export async function policyHistory(params: URLSearchParams): Promise<PolicyHistoryPage> {
  const { page, pageSize } = pagination(params, "Use page >= 1 and a page size from 1 to 100.");
  const events = await query("consignment_audit_event", {
    audit_event_id: z.coerce.number(), occurred_at: z.string(), actor_user_id: z.number().nullable(),
    action: z.string(), reference_type: z.string(), reference_id: z.string(), details_json: z.unknown(),
  }, { reference_type: { _eq: "POLICY" }, reference_id: { _eq: "1" } }, { page, pageSize, sort: "-occurred_at,-audit_event_id" });
  const ids = [...new Set(events.items.map(e => e.actor_user_id).filter(id => id !== null))];
  const names = new Map<number, string>();
  if (ids.length) {
    const users = await query("user", {
      user_id: z.number(), user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable(),
    }, { user_id: { _in: ids } }, { pageSize: ids.length });
    for (const user of users.items) {
      names.set(user.user_id, [user.user_fname, user.user_mname, user.user_lname].filter(v => v !== null).join(" ").trim());
    }
  }
  const items = events.items.map(event => ({
    id: event.audit_event_id, occurredAt: event.occurred_at, actorId: event.actor_user_id,
    actorName: event.actor_user_id && names.get(event.actor_user_id) || null,
    action: event.action, referenceType: event.reference_type, referenceId: event.reference_id,
    ...historyDetails(event.details_json),
  }));
  return { items, page, pageSize, total: events.total, hasMore: page * pageSize < events.total };
}
