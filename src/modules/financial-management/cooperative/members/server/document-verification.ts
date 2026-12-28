import "server-only";

import { z } from "zod";
import { cooperativeAuditEvent, cooperativeAuditTime } from "../../server/audit";
import { cooperativeDirectus, readDirectusItems } from "../../server/directus";
import { MemberError } from "./member-errors";
import { memberDocumentScope } from "./member-service";

type Actor = { actorId: number; actorRole: string | null; actorName: string };
const document = z.object({
  id: z.string(), document_type_id: z.number(), verification_status: z.string().nullable(),
});

export async function reviewMemberFile(userId: number, documentId: string, actor: Actor,
  decision: "VERIFIED" | "REJECTED", reason?: string) {
  const owner = await memberDocumentScope(userId).loadOwner(actor.actorId, "upload");
  if (!owner) throw new MemberError(404, "Active membership unavailable.");
  async function read() {
    const query = new URLSearchParams({
      fields: Object.keys(document.shape).join(","), limit: "1",
      filter: JSON.stringify({ id: { _eq: documentId }, owner_type: { _eq: "MEMBER" },
        owner_id: { _eq: owner!.id }, removed_at: { _null: true } }),
    });
    return z.object({ data: z.array(document) }).parse(await readDirectusItems("cooperative_documents", query)).data[0];
  }
  const file = await read();
  if (!file) throw new MemberError(404, "This membership document is unavailable.");
  const conflict = () => new MemberError(409, "This file has already been reviewed. Refresh the member.", "DOCUMENT_ALREADY_REVIEWED");
  if (file.verification_status !== "PENDING") throw conflict();
  const now = new Date();
  const event = cooperativeAuditEvent(actor, {
    subject: { type: "MEMBER", id: owner.id },
    action: decision === "VERIFIED" ? "MEMBER_DOCUMENT_VERIFIED" : "MEMBER_DOCUMENT_REJECTED",
    before: { status: "PENDING" }, after: { status: decision, documentId, documentTypeId: file.document_type_id }, reason,
  }, now);
  try {
    // A single unique event key for both outcomes makes concurrent decisions mutually exclusive.
    await cooperativeDirectus("/items/cooperative_documents/" + documentId + "?fields=id", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        verification_status: decision, verified_at: cooperativeAuditTime(now),
        verified_by: actor.actorId, verification_reason: reason ?? null,
        verification_event_id: { ...event, actor_name: actor.actorName.slice(0, 255), document_event_key: documentId + ":MEMBER_REVIEW" },
      }),
    });
  } catch (error) {
    const latest = await read();
    if (!latest || latest.verification_status !== "PENDING") throw conflict();
    throw error;
  }
  return { documentId, status: decision };
}
