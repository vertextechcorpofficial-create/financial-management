import "server-only";

import { z } from "zod";
import { readDirectusItems } from "../../server/directus";

const id = z.union([z.number(), z.string().regex(/^[1-9]\d*$/)]).transform(Number).pipe(z.number().int().positive());

export type MembershipDocumentRef = { id: number; policy_version_id?: number | string | null };

const documentRow = z.object({ owner_id: id, document_type_id: id });
const versionRow = z.object({ id, snapshot: z.unknown() });
const snapshotSchema = z.object({
  documentTypes: z.array(z.object({ id, isActive: z.boolean() })),
  documentRules: z.array(z.object({ scope: z.string(), documentTypeId: id, isActive: z.boolean() })),
});
type PolicySnapshotDocs = z.output<typeof snapshotSchema>;

function parseSnapshot(value: unknown): PolicySnapshotDocs | null {
  let source = value;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      return null;
    }
  }
  const parsed = snapshotSchema.safeParse(source);
  return parsed.success ? parsed.data : null;
}

function requiredDocumentIds(snapshot: PolicySnapshotDocs | null) {
  if (!snapshot) return [];
  const activeTypes = new Set(snapshot.documentTypes.filter(type => type.isActive).map(type => type.id));
  return [...new Set(snapshot.documentRules
    .filter(rule => rule.scope === "MEMBERSHIP" && rule.isActive && activeTypes.has(rule.documentTypeId))
    .map(rule => rule.documentTypeId))];
}

async function readDocuments(ids: number[]) {
  const documents = new Map<number, Set<number>>();
  for (let offset = 0; offset < ids.length; offset += 50) {
    const query = new URLSearchParams({
      fields: Object.keys(documentRow.shape).join(","),
      filter: JSON.stringify({
        owner_type: { _eq: "MEMBER" },
        owner_id: { _in: ids.slice(offset, offset + 50) },
        verification_status: { _eq: "VERIFIED" },
        removed_at: { _null: true },
      }),
      limit: "-1",
    });
    const { data } = z.object({ data: z.array(documentRow) }).parse(await readDirectusItems("cooperative_documents", query));
    for (const row of data) {
      const set = documents.get(row.owner_id) ?? new Set<number>();
      set.add(row.document_type_id);
      documents.set(row.owner_id, set);
    }
  }
  return documents;
}

async function readVersions(ids: number[]) {
  const versions = new Map<number, PolicySnapshotDocs | null>();
  for (let offset = 0; offset < ids.length; offset += 50) {
    const query = new URLSearchParams({
      fields: Object.keys(versionRow.shape).join(","),
      filter: JSON.stringify({ id: { _in: ids.slice(offset, offset + 50) } }),
      limit: "-1",
    });
    const { data } = z.object({ data: z.array(versionRow) }).parse(await readDirectusItems("cooperative_policy_versions", query));
    for (const row of data) versions.set(row.id, parseSnapshot(row.snapshot));
  }
  return versions;
}

async function readActiveVersion() {
  const query = new URLSearchParams({
    fields: Object.keys(versionRow.shape).join(","),
    filter: JSON.stringify({ status: { _eq: "ACTIVE" } }),
    sort: "-version_number",
    limit: "1",
  });
  const { data } = z.object({ data: z.array(versionRow).max(1) }).parse(await readDirectusItems("cooperative_policy_versions", query));
  return data[0] ? parseSnapshot(data[0].snapshot) : null;
}

/**
 * Membership ids whose active onboarding checklist still has an unverified required
 * document, using the member's assigned policy snapshot (falling back to the
 * active policy). Only non-removed `MEMBER` documents count as on file.
 */
export async function incompleteMembershipIds(memberships: readonly MembershipDocumentRef[]): Promise<Set<number>> {
  const refs = new Map<number, number | null>();
  for (const membership of memberships) {
    const parsedId = id.safeParse(membership.id);
    if (!parsedId.success || refs.has(parsedId.data)) continue;
    const versionId = membership.policy_version_id === null || membership.policy_version_id === undefined
      ? null
      : (id.safeParse(membership.policy_version_id).success ? Number(membership.policy_version_id) : null);
    refs.set(parsedId.data, versionId);
  }
  const incomplete = new Set<number>();
  if (!refs.size) return incomplete;

  const membershipIds = [...refs.keys()];
  const versionIds = [...new Set([...refs.values()].filter((value): value is number => value !== null))];
  const documents = await readDocuments(membershipIds);
  const versions = versionIds.length ? await readVersions(versionIds) : new Map<number, PolicySnapshotDocs | null>();
  const needsActive = [...refs.values()].some(versionId => versionId === null || !versions.has(versionId));
  const activeSnapshot = needsActive ? await readActiveVersion() : null;

  for (const [membershipId, versionId] of refs) {
    const snapshot = (versionId === null ? null : versions.get(versionId)) ?? activeSnapshot;
    if (!snapshot) { incomplete.add(membershipId); continue; }
    const required = requiredDocumentIds(snapshot);
    if (!required.length) continue;
    const onFile = documents.get(membershipId) ?? new Set<number>();
    if (required.some(documentTypeId => !onFile.has(documentTypeId))) incomplete.add(membershipId);
  }
  return incomplete;
}

export async function isMembershipIncomplete(membership: MembershipDocumentRef): Promise<boolean> {
  return (await incompleteMembershipIds([membership])).has(Number(membership.id));
}

/** Active memberships whose required onboarding documents are still missing. */
export async function readIncompleteActiveMembershipIds(filter: object = {}): Promise<Set<number>> {
  const query = new URLSearchParams({
    fields: "id,policy_version_id",
    filter: JSON.stringify({ status: { _eq: "ACTIVE" }, ...filter }),
    limit: "-1",
  });
  const { data } = z.object({
    data: z.array(z.object({ id, policy_version_id: z.coerce.number().int().positive().nullable().optional() })),
  }).parse(await readDirectusItems("cooperative_memberships", query));
  return incompleteMembershipIds(data.map(row => ({ id: row.id, policy_version_id: row.policy_version_id ?? null })));
}
