import assert from "node:assert/strict";
import { test } from "node:test";
import { installConsigneeWorkflowSchema } from "./workflow-schema";

type Field = { field: string; type: string; schema?: { is_nullable?: boolean; is_unique?: boolean; max_length?: number } | null };
type Relation = { collection: string; field: string; related_collection?: string | null; meta?: { one_field?: string | null } | null };

function fixture() {
  const fields: Record<string, Field[]> = {
    consignment_consignee: [
      { field: "creation_namespace", type: "string", schema: { is_nullable: true } },
      { field: "creation_events", type: "alias", schema: null },
    ],
    consignment_number_sequence: [{ field: "consignee_drafts", type: "alias", schema: null }],
    consignment_audit_event: [{ field: "created_consignee_id", type: "bigInteger", schema: { is_nullable: true } }],
  };
  const relations: Relation[] = [
    { collection: "consignment_consignee", field: "creation_namespace", related_collection: "consignment_number_sequence", meta: { one_field: "consignee_drafts" } },
    { collection: "consignment_audit_event", field: "created_consignee_id", related_collection: "consignment_consignee", meta: { one_field: "creation_events" } },
  ];
  const posts: unknown[] = [];
  async function request(path: string, method = "GET", body?: object) {
    const parts = path.split("/");
    if (parts[0] === "fields") {
      const table = parts[1];
      if (method === "GET") return fields[table] ?? [];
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
        relations.push({ collection: input.collection, field: input.field, related_collection: input.related_collection ?? null, meta: input.meta });
        return body;
      }
      if (method === "PATCH") {
        posts.push({ path, body });
        const relation = relations.find(r => r.collection === parts[1] && r.field === parts[2]);
        if (!relation) throw new Error("Missing relation for patch");
        Object.assign(relation, body);
        return relation;
      }
    }
    throw new Error(`Unexpected ${method} ${path}`);
  }
  return { fields, relations, posts, request };
}

test("workflow schema installer adds unique revision key and is idempotent", async () => {
  const f = fixture();
  await installConsigneeWorkflowSchema(f.request);
  const added = f.fields.consignment_audit_event.find(field => field.field === "consignee_revision_key");
  assert.equal(added?.type, "string");
  assert.deepEqual(added?.schema, { is_nullable: true, is_unique: true, max_length: 64 });
  assert.equal(f.posts.length, 1);
  await installConsigneeWorkflowSchema(f.request);
  assert.equal(f.posts.length, 1);
  assert.equal(f.relations.length, 2);
});

test("workflow schema installer rejects incompatible or misdirected relations", async () => {
  const f = fixture();
  f.fields.consignment_audit_event.push({ field: "consignee_revision_key", type: "string", schema: { is_nullable: true, is_unique: false, max_length: 64 } });
  await assert.rejects(installConsigneeWorkflowSchema(f.request), /Incompatible consignee_revision_key/);
  const wrong = fixture();
  wrong.relations[1].related_collection = "consignment_agreement";
  await assert.rejects(installConsigneeWorkflowSchema(wrong.request), /Unexpected/);
});
