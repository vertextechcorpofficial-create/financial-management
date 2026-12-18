// Run once on the target Directus instance before enabling consignee edits,
// submission or withdrawal. Extends the creation schema with a unique revision
// key on audit events, used to reject competing same-version writes.
import { installCreationRelations } from "./creation-schema";

type Request = (path: string, method?: string, body?: object) => Promise<unknown>;
type Field = { field: string; type: string; schema?: { is_nullable?: boolean; is_unique?: boolean; max_length?: number } | null };
type Link = { collection?: string; field?: string; related_collection?: string | null; meta?: { one_field?: string | null } | null };

const REVISION_KEY = "consignee_revision_key";

export async function installConsigneeWorkflowSchema(request: Request) {
  await installCreationRelations(request);
  const path = "fields/consignment_audit_event";
  const fields = await request(path) as Field[];
  const existing = fields.find(row => row.field === REVISION_KEY);
  if (existing) {
    if (existing.type !== "string" || !existing.schema?.is_nullable || !existing.schema?.is_unique ||
        existing.schema?.max_length !== 64) throw Error("Incompatible " + REVISION_KEY);
  } else {
    await request(path, "POST", {
      field: REVISION_KEY, type: "string",
      schema: { is_nullable: true, is_unique: true, max_length: 64 },
    });
  }
  const relation = await request("relations/consignment_audit_event/created_consignee_id") as Link;
  if (relation?.collection !== "consignment_audit_event" || relation.field !== "created_consignee_id" ||
      relation.related_collection !== "consignment_consignee" || relation.meta?.one_field !== "creation_events") {
    throw Error("Unexpected consignee audit relation");
  }
}
