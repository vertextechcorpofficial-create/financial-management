// Run once on the target Directus instance before enabling agreement drafts,
// workflow decisions or closure. Adds creation relations, a unique revision
// key on agreement audit rows and verifies the generated open-agreement guard.
type Request = (path: string, method?: string, body?: object) => Promise<unknown>;
type Field = { field: string; type: string; schema?: { is_nullable?: boolean; is_unique?: boolean; is_generated?: boolean; max_length?: number } | null };
type Link = { collection?: string; field?: string; related_collection?: string | null; meta?: { one_field?: string | null } | null };

const REVISION_KEY = "agreement_revision_key";

export async function installAgreementCreationRelations(request: Request) {
  const links = [
    ["consignment_agreement", "creation_namespace", "string", "consignment_number_sequence", "agreement_drafts"],
    ["consignment_audit_event", "created_agreement_id", "bigInteger", "consignment_agreement", "agreement_events"],
  ];
  for (const [child, field, type, parent, alias] of links) {
    for (const [table, key, kind] of [[child, field, type], [parent, alias, "alias"]]) {
      const path = "fields/" + table;
      const fields = await request(path) as Field[];
      const found = fields.find(item => item.field === key);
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
    const path = "relations/" + child + "/" + field;
    const existing = (await request("relations/" + child) as Link[]).find(relation => relation.field === field);
    if (!existing) await request("relations", "POST", { collection: child, field, meta: { one_field: alias } });
    if (!existing?.related_collection) await request(path, "PATCH", { meta: { one_collection: parent } });
    const result = await request(path) as Link;
    if (result.related_collection !== parent || result.meta?.one_field !== alias) throw Error("Unexpected " + path);
  }
}

export async function installAgreementWorkflowSchema(request: Request) {
  await installAgreementCreationRelations(request);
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
  const relation = await request("relations/consignment_audit_event/created_agreement_id") as Link;
  if (relation?.collection !== "consignment_audit_event" || relation.field !== "created_agreement_id" ||
      relation.related_collection !== "consignment_agreement" || relation.meta?.one_field !== "agreement_events") {
    throw Error("Unexpected agreement audit relation");
  }
  const agreementFields = await request("fields/consignment_agreement") as Field[];
  const openGuard = agreementFields.find(row => row.field === "open_consignee_id");
  if (!openGuard || openGuard.type !== "bigInteger" || !openGuard.schema?.is_generated || !openGuard.schema?.is_unique) {
    throw Error("Incompatible open_consignee_id");
  }
}
