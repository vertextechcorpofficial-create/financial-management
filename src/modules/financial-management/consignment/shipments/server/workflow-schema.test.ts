import assert from "node:assert/strict";
import { test } from "node:test";
import { installShipmentWorkflowSchema } from "./workflow-schema";

type Field = { field: string; type: string; schema?: { is_nullable?: boolean; is_unique?: boolean; max_length?: number } | null };
type Relation = { collection: string; field: string; related_collection?: string | null; meta?: { one_field?: string | null } | null };

function fixture() {
  const fields: Record<string, Field[]> = {
    consignment_document: [], consignment_number_sequence: [], consignment_audit_event: [],
    consignment_document_line: [{ field: "document_id", type: "bigInteger", schema: { is_nullable: false } }],
  };
  const relations: Relation[] = [
    { collection: "consignment_document_line", field: "document_id", related_collection: "consignment_document", meta: null },
  ];
  const posts: unknown[] = [];
  async function request(path: string, method = "GET", body?: object) {
    const parts = path.split("/");
    if (parts[0] === "fields") {
      const table = parts[1];
      fields[table] ??= [];
      if (method === "GET") return fields[table];
      posts.push({ path, body });
      fields[table].push(body as Field);
      return body;
    }
    if (parts[0] === "relations") {
      if (method === "GET" && parts.length === 2) return relations.filter(relation => relation.collection === parts[1]);
      if (method === "GET" && parts.length === 3) return relations.find(relation => relation.collection === parts[1] && relation.field === parts[2]);
      if (method === "POST") {
        posts.push({ path, body });
        const input = body as Relation;
        const existing = relations.find(relation => relation.collection === input.collection && relation.field === input.field);
        if (existing) {
          existing.related_collection = input.related_collection ?? existing.related_collection;
          existing.meta = existing.meta ?? {};
          return existing;
        }
        const created = { collection: input.collection, field: input.field, related_collection: input.related_collection ?? null, meta: input.meta ?? null };
        relations.push(created);
        return created;
      }
      if (method === "PATCH") {
        posts.push({ path, body });
        const relation = relations.find(item => item.collection === parts[1] && item.field === parts[2]);
        if (!relation) throw new Error("Missing relation");
        const input = body as { meta?: { one_field?: string; one_collection?: string } };
        if (!relation.meta && input.meta?.one_collection === undefined) throw new Error("Metadata row missing");
        relation.meta = { ...(relation.meta ?? {}), ...(input.meta ?? {}) };
        relation.related_collection = input.meta?.one_collection ?? relation.related_collection;
        return relation;
      }
    }
    throw new Error("Unexpected " + method + " " + path);
  }
  return { fields, relations, posts, request };
}

test("shipment workflow schema registers metadata relation, aliases and revision key idempotently", async () => {
  const f = fixture();
  await installShipmentWorkflowSchema(f.request);
  assert.ok(f.fields.consignment_document.some(field => field.field === "creation_namespace" && field.type === "string"));
  assert.ok(f.fields.consignment_document.some(field => field.field === "shipment_lines" && field.type === "alias"));
  assert.ok(f.fields.consignment_number_sequence.some(field => field.field === "shipment_drafts" && field.type === "alias"));
  assert.ok(f.fields.consignment_audit_event.some(field => field.field === "created_shipment_id" && field.type === "bigInteger"));
  const revision = f.fields.consignment_audit_event.find(field => field.field === "shipment_revision_key");
  assert.deepEqual(revision?.schema, { is_nullable: true, is_unique: true, max_length: 64 });
  assert.equal(f.relations.find(relation => relation.field === "document_id")?.meta?.one_field, "shipment_lines");
  assert.equal(f.relations.length, 3);
  const count = f.posts.length;
  await installShipmentWorkflowSchema(f.request);
  assert.equal(f.posts.length, count);
  assert.equal(f.relations.length, 3);
});

test("shipment workflow schema rejects incompatible revision key or audit relation", async () => {
  const f = fixture();
  await installShipmentWorkflowSchema(f.request);
  f.fields.consignment_audit_event.find(field => field.field === "shipment_revision_key")!.schema!.is_unique = false;
  await assert.rejects(installShipmentWorkflowSchema(f.request), /Incompatible shipment_revision_key/);
  const wrong = fixture();
  await installShipmentWorkflowSchema(wrong.request);
  wrong.relations.find(relation => relation.field === "created_shipment_id")!.related_collection = "consignment_consignee";
  await assert.rejects(installShipmentWorkflowSchema(wrong.request), /Unexpected/);
});
