import assert from "node:assert/strict";
import { test } from "node:test";
import { installAgreementWorkflowSchema } from "./workflow-schema";

type Field = { field: string; type: string; schema?: { is_nullable?: boolean; is_unique?: boolean; is_generated?: boolean; max_length?: number } | null };
type Relation = { collection: string; field: string; related_collection?: string | null; meta?: { one_field?: string | null } | null };

function fixture() {
  const fields: Record<string, Field[]> = {
    consignment_agreement: [{ field: "open_consignee_id", type: "bigInteger", schema: { is_generated: true, is_unique: true, is_nullable: true } }],
    consignment_number_sequence: [],
    consignment_audit_event: [],
  };
  const relations: Relation[] = [];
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
        relations.push({ collection: input.collection, field: input.field, related_collection: null, meta: input.meta });
        return body;
      }
      if (method === "PATCH") {
        posts.push({ path, body });
        const relation = relations.find(item => item.collection === parts[1] && item.field === parts[2]);
        if (!relation) throw new Error("Missing relation for patch");
        const input = body as { meta?: { one_collection?: string } };
        relation.meta = { ...(relation.meta ?? {}), ...(input.meta ?? {}) };
        relation.related_collection = input.meta?.one_collection ?? relation.related_collection;
        return relation;
      }
    }
    throw new Error("Unexpected " + method + " " + path);
  }
  return { fields, relations, posts, request };
}

test("agreement workflow schema installer adds creation links, revision key and open guard and is idempotent", async () => {
  const f = fixture();
  await installAgreementWorkflowSchema(f.request);
  const revision = f.fields.consignment_audit_event.find(field => field.field === "agreement_revision_key");
  assert.equal(revision?.type, "string");
  assert.deepEqual(revision?.schema, { is_nullable: true, is_unique: true, max_length: 64 });
  const namespace = f.fields.consignment_agreement.find(field => field.field === "creation_namespace");
  assert.equal(namespace?.type, "string");
  assert.deepEqual(namespace?.schema, { is_nullable: true, max_length: 20 });
  assert.ok(f.fields.consignment_agreement.some(field => field.field === "agreement_events" && field.type === "alias"));
  assert.ok(f.fields.consignment_number_sequence.some(field => field.field === "agreement_drafts" && field.type === "alias"));
  const auditLink = f.fields.consignment_audit_event.find(field => field.field === "created_agreement_id");
  assert.equal(auditLink?.type, "bigInteger");
  assert.equal(auditLink?.schema?.is_nullable, true);
  assert.equal(f.relations.length, 2);
  const count = f.posts.length;
  await installAgreementWorkflowSchema(f.request);
  assert.equal(f.posts.length, count);
  assert.equal(f.relations.length, 2);
});

test("agreement workflow schema installer rejects incompatible revision key, relation and open guard", async () => {
  const badKey = fixture();
  await installAgreementWorkflowSchema(badKey.request);
  badKey.fields.consignment_audit_event.find(field => field.field === "agreement_revision_key")!.schema!.is_unique = false;
  await assert.rejects(installAgreementWorkflowSchema(badKey.request), /Incompatible agreement_revision_key/);

  const badRelation = fixture();
  await installAgreementWorkflowSchema(badRelation.request);
  badRelation.relations.find(relation => relation.field === "created_agreement_id")!.related_collection = "consignment_consignee";
  await assert.rejects(installAgreementWorkflowSchema(badRelation.request), /Unexpected/);

  const badGuard = fixture();
  badGuard.fields.consignment_agreement = [];
  await assert.rejects(installAgreementWorkflowSchema(badGuard.request), /Incompatible open_consignee_id/);
});
