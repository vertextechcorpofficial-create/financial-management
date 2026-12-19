// Run with the privileged Directus schema client before deploying the Policies writer.
// Keep mapping IDs nullable so existing rows can be attached on their first edit.
type Field = { field: string; type: string; schema: { is_nullable: boolean; is_unique: boolean } | null };
type Relation = { field: string; related_collection: string | null; meta?: { one_field?: string; one_deselect_action?: string } };
type Request = (path: string, body?: object, method?: string) => Promise<unknown>;

export async function installPolicyRelations(request: Request) {
  const settings = "consignment_policy_settings";
  const mappings = "consignment_account_mapping";
  const audit = "consignment_audit_event";
  const fields = [
    [audit, "policy_revision_key", "string", { is_nullable: true, is_unique: true, max_length: 64 }],
    [settings, "policy_event_id", "bigInteger", { is_nullable: true }],
    [mappings, "policy_id", "integer", { is_nullable: true }],
    [settings, "policy_mappings", "alias", null],
  ] as const;
  for (const [collection, field, type, schema] of fields) {
    const existing = (await request("fields/" + collection) as Field[]).find(row => row.field === field);
    if (existing) {
      if (existing.type !== type || (schema && !existing.schema?.is_nullable) ||
          (field === "policy_revision_key" && !existing.schema?.is_unique)) throw Error("Incompatible field " + field);
      continue;
    }
    await request("fields/" + collection, { field, type, schema, ...(schema ? {} : { meta: { special: ["o2m"] } }) });
  }

  const events = await request("relations/" + settings) as Relation[];
  const event = events.find(row => row.field === "policy_event_id");
  if (event && event.related_collection !== audit) throw Error("Unexpected policy event relation");
  if (!event) await request("relations", {
    collection: settings, field: "policy_event_id", related_collection: audit, schema: { on_delete: "RESTRICT" },
  });

  // The legacy policy PK is tinyint. Directus creates integer fields as int,
  // so use its metadata-only relation for this pair of different integer widths.
  const mappingPath = "relations/" + mappings + "/policy_id";
  const relations = await request("relations/" + mappings) as Relation[];
  const relation = relations.find(row => row.field === "policy_id");
  if (!relation) await request("relations", {
    collection: mappings, field: "policy_id", meta: { one_field: "policy_mappings", one_deselect_action: "delete" },
  });
  if (!relation?.related_collection) {
    await request(mappingPath, { meta: { one_collection: settings } }, "PATCH");
  }
  const installed = await request(mappingPath) as Relation;
  if (installed.related_collection !== settings || installed.meta?.one_field !== "policy_mappings" ||
      installed.meta.one_deselect_action !== "delete") throw Error("Unexpected policy mapping relation");
}
