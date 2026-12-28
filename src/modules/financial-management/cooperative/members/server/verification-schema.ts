// Run once per target with a privileged Directus client, before deploying Members.
type RequestDirectus = (path: string, body?: object, method?: string) => Promise<unknown>;

export async function installMemberVerification(request: RequestDirectus) {
  const collection = "cooperative_documents";
  const fields = [
    ["verification_status", "string", 16], ["verified_by", "integer"],
    ["verified_at", "dateTime"], ["verification_reason", "string", 500],
    ["verification_event_id", "integer"],
  ] as const;
  const key = await request("fields/cooperative_audit_events/document_event_key") as { schema: { is_unique: boolean } };
  if (!key.schema.is_unique) throw Error("Document audit uniqueness is required.");
  const current = await request("fields/" + collection) as {field: string; type: string}[];
  for (const [field, type, length] of fields) {
    const existing = current.find(f => f.field === field);
    if (existing && existing.type !== type) throw Error("Unexpected field type for " + field);
    if (!existing) await request("fields/" + collection, {
      field, type, schema: { is_nullable: true, ...(length ? { max_length: length } : {}) },
    });
  }
  const relations = await request("relations/" + collection) as {field: string; related_collection: string}[];
  const event = relations.find(r => r.field === "verification_event_id");
  if (event && event.related_collection !== "cooperative_audit_events") throw Error("Unexpected verification target.");
  if (!event) await request("relations", { collection, field: "verification_event_id",
    related_collection: "cooperative_audit_events", schema: { on_delete: "RESTRICT" } });
  await request("items/" + collection + "?fields=id", {
    query: { filter: { owner_type: { _eq: "MEMBER" }, removed_at: { _null: true }, verification_status: { _null: true } } },
    data: { verification_status: "PENDING" },
  }, "PATCH");
}
