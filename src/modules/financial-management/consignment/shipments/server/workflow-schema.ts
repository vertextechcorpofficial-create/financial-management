// Run once on the target Directus instance before enabling Directus shipment
// draft writes or preview. Adds creation/audit relations, nested line alias and
// the unique revision guard for shipment draft updates.
type Request = (path: string, method?: string, body?: object) => Promise<unknown>;
type Field = { field: string; type: string; schema?: { is_nullable?: boolean; is_unique?: boolean; max_length?: number } | null };
type Link = { collection?: string; field?: string; related_collection?: string | null; meta?: { one_field?: string | null } | null };

const REVISION_KEY = "shipment_revision_key";

export async function installShipmentCreationRelations(request: Request) {
  const links = [
    ["consignment_document", "creation_namespace", "string", "consignment_number_sequence", "shipment_drafts"],
    ["consignment_audit_event", "created_shipment_id", "bigInteger", "consignment_document", "shipment_events"],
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

  const documentFields = await request("fields/consignment_document") as Field[];
  if (!documentFields.some(item => item.field === "shipment_lines" && item.type === "alias")) {
    await request("fields/consignment_document", "POST", { field: "shipment_lines", type: "alias", schema: null, meta: { special: ["o2m"] } });
  }
  const lineRelationPath = "relations/consignment_document_line/document_id";
  const lineRelation = await request(lineRelationPath) as Link;
  if (lineRelation?.collection !== "consignment_document_line" || lineRelation.field !== "document_id" ||
      lineRelation.related_collection !== "consignment_document") throw Error("Unexpected shipment line relation");
  if (lineRelation.meta?.one_field !== "shipment_lines") {
    try {
      await request(lineRelationPath, "PATCH", { meta: { one_field: "shipment_lines" } });
    } catch {
      // A physical FK created outside Directus has no Directus metadata row until
      // it is registered; register it and then attach the reverse alias.
      try {
        await request("relations", "POST", {
          collection: "consignment_document_line", field: "document_id", related_collection: "consignment_document",
        });
      } catch { /* the relation metadata may already exist */ }
      await request(lineRelationPath, "PATCH", { meta: { one_field: "shipment_lines" } });
    }
  }
  const verifiedLine = await request(lineRelationPath) as Link;
  if (verifiedLine.related_collection !== "consignment_document" || verifiedLine.meta?.one_field !== "shipment_lines") {
    throw Error("Unexpected shipment line relation");
  }
}

export async function installShipmentWorkflowSchema(request: Request) {
  await installShipmentCreationRelations(request);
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
  const relation = await request("relations/consignment_audit_event/created_shipment_id") as Link;
  if (relation?.collection !== "consignment_audit_event" || relation.field !== "created_shipment_id" ||
      relation.related_collection !== "consignment_document" || relation.meta?.one_field !== "shipment_events") {
    throw Error("Unexpected shipment audit relation");
  }
}
