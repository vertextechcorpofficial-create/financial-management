// Run once on the target Directus instance before enabling draft creation.
type Request = (path: string, method?: string, body?: object) => Promise<unknown>;

export async function installCreationRelations(request: Request) {
  const links = [
    ["consignment_consignee", "creation_namespace", "string", "consignment_number_sequence", "consignee_drafts"],
    ["consignment_audit_event", "created_consignee_id", "bigInteger", "consignment_consignee", "creation_events"],
  ];
  for (const [child, field, type, parent, alias] of links) {
    for (const [table, key, kind] of [[child, field, type], [parent, alias, "alias"]]) {
      const path = "fields/" + table;
      const fields = await request(path) as {field: string; type: string; schema?: {is_nullable: boolean}}[];
      const found = fields.find(f => f.field === key);
      if (found) {
        if (found.type !== kind || (kind !== "alias" && !found.schema?.is_nullable)) throw Error("Incompatible " + key);
        continue;
      }
      await request(path, "POST", {
        field: key, type: kind,
        schema: kind === "alias" ? null : { is_nullable: true, ...(kind === "string" ? { max_length: 20 } : {}) },
        ...(kind === "alias" ? { meta: { special: ["o2m"] } } : {}),
      });
    }
    // Use Directus metadata so removing an isolated test draft cannot cascade into append-only history.
    const path = "relations/" + child + "/" + field;
    type Link = {field: string; related_collection?: string; meta?: {one_field?: string}};
    const existing = (await request("relations/" + child) as Link[]).find(r => r.field === field);
    if (!existing) await request("relations", "POST", { collection: child, field, meta: { one_field: alias } });
    if (!existing?.related_collection) await request(path, "PATCH", { meta: { one_collection: parent } });
    const result = await request(path) as Link;
    if (result.related_collection !== parent || result.meta?.one_field !== alias) throw Error("Unexpected " + path);
  }
}
