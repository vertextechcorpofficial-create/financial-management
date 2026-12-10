import "server-only";

import { z } from "zod";
import { cooperativeAuditTime } from "../../../server/audit";
import { cooperativeDirectus, CooperativeDirectusError, readDirectusByIds, readDirectusPages } from "../../../server/directus";
import {
  policySnapshotSchema,
  type PolicyState,
  type PolicyVersionDetail,
  type PolicyVersionSummary,
} from "../policy-types";

const id = z.number().int().positive();
const versionRow = z.object({
  id,
  version_number: z.coerce.number().int().positive(),
  version_label: z.string(),
  revision: z.coerce.number().int().nonnegative(),
  status: z.enum(["ACTIVE", "ARCHIVED"]),
  effective_at: z.string(),
  summary: z.string().nullable(),
  created_by: z.coerce.number().int().positive().nullable(),
  created_by_name: z.string().nullable(),
  created_at: z.string(),
  archived_at: z.string().nullable(),
});
type VersionRow = z.output<typeof versionRow>;

const summaryFields = "id,version_number,version_label,revision,status,effective_at,summary,created_by,created_by_name,created_at,archived_at";
const detailSchema = versionRow.extend({ snapshot: z.unknown() });

function utcTimestamp(value: string) {
  return value.endsWith("Z") ? value : `${value}Z`;
}

function toSummary(row: VersionRow): PolicyVersionSummary {
  return {
    id: row.id,
    versionNumber: row.version_number,
    label: row.version_label,
    revision: row.revision,
    status: row.status,
    effectiveAt: utcTimestamp(row.effective_at),
    summary: row.summary,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: utcTimestamp(row.created_at),
  };
}

function toDetail(row: z.output<typeof detailSchema>): PolicyVersionDetail {
  return { ...toSummary(row), snapshot: policySnapshotSchema.parse(row.snapshot) };
}

function isUniqueCollision(error: unknown) {
  return error instanceof CooperativeDirectusError && error.status < 500 &&
    /unique|duplicate|already exists/i.test(error.detail ?? "");
}

async function versionRows(query: Record<string, string>) {
  return readDirectusPages("cooperative_policy_versions", versionRow, { fields: summaryFields, ...query });
}

export async function listPolicyVersions(): Promise<PolicyVersionSummary[]> {
  const rows = await versionRows({ sort: "-version_number" });
  return rows.map(toSummary);
}

export async function readPolicyVersion(versionId: number): Promise<PolicyVersionDetail | null> {
  if (!id.safeParse(versionId).success) return null;
  const [row] = await readDirectusByIds(
    "cooperative_policy_versions", detailSchema, `${summaryFields},snapshot`, "id", [versionId],
  );
  return row ? toDetail(row) : null;
}

export async function readPolicyVersions(versionIds: readonly number[]): Promise<Map<number, PolicyVersionDetail>> {
  const unique = [...new Set(versionIds.filter(value => id.safeParse(value).success))];
  if (!unique.length) return new Map();
  const rows = await readDirectusByIds(
    "cooperative_policy_versions", detailSchema, `${summaryFields},snapshot`, "id", unique,
  );
  return new Map(rows.map(row => [row.id, toDetail(row)]));
}

export async function readActivePolicyVersion(): Promise<PolicyVersionDetail | null> {
  const rows = await readDirectusPages("cooperative_policy_versions", detailSchema, {
    fields: `${summaryFields},snapshot`, filter: JSON.stringify({ status: { _eq: "ACTIVE" } }), sort: "-version_number",
  });
  const [row] = rows.sort((left, right) => right.version_number - left.version_number);
  return row ? toDetail(row) : null;
}

/**
 * Lightweight read for record creation. Versioning is additive: before the
 * migration runs there is no collection, and callers must still be able to
 * create records with a null reference.
 */
export async function readActivePolicyVersionId(): Promise<{ id: number; label: string } | null> {
  try {
    const [row] = await versionRows({ filter: JSON.stringify({ status: { _eq: "ACTIVE" } }), sort: "-version_number", limit: "1" });
    return row ? { id: row.id, label: row.version_label } : null;
  } catch {
    return null;
  }
}

async function nextVersionNumber() {
  const [row] = await versionRows({ sort: "-version_number", limit: "1" });
  return (row?.version_number ?? 0) + 1;
}

async function archiveOlderVersions(keepId: number, actor: { actorId: number }, now: string) {
  const active = await versionRows({ filter: JSON.stringify({ status: { _eq: "ACTIVE" } }) });
  for (const row of active) {
    if (row.id === keepId) continue;
    await cooperativeDirectus(`/items/cooperative_policy_versions/${row.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "ARCHIVED", archived_at: now, archived_by: actor.actorId }),
    }, 15_000).then(response => response.body?.cancel());
  }
}

/**
 * Publishes the supplied state as the newest active version and archives every
 * older active version. Returns null instead of throwing: policy saving must
 * not fail because version history could not be recorded.
 */
export async function createPolicyVersion(
  state: PolicyState,
  actor: { actorId: number; actorName: string },
  summary: string,
): Promise<PolicyVersionSummary | null> {
  const now = cooperativeAuditTime();
  for (let attempt = 0; attempt < 3; attempt++) {
    const versionNumber = await nextVersionNumber().catch(() => null);
    if (versionNumber === null) return null;
    try {
      const response = await cooperativeDirectus(`/items/cooperative_policy_versions?fields=${summaryFields}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version_number: versionNumber,
          version_label: `v${versionNumber}.0`,
          revision: state.revision,
          status: "ACTIVE",
          effective_at: now,
          summary: summary.trim().slice(0, 1000) || null,
          snapshot: state,
          snapshot_version: 1,
          created_by: actor.actorId,
          created_by_name: actor.actorName.slice(0, 255),
          created_at: now,
        }),
      }, 30_000);
      const saved = z.object({ data: versionRow }).parse(await response.json()).data;
      await archiveOlderVersions(saved.id, actor, now).catch(() => undefined);
      return toSummary(saved);
    } catch (error) {
      if (!isUniqueCollision(error)) return null;
      const existing = await versionRows({ filter: JSON.stringify({ revision: { _eq: state.revision } }), limit: "1" })
        .catch(() => []);
      if (existing[0]) return toSummary(existing[0]);
      if (attempt === 2) return null;
    }
  }
  return null;
}
