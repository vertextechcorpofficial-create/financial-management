import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { isActiveEmployee } from "../members/server/member-read";
import { listActiveCooperativeMembers } from "./loan-enrollment";

type Fixture = Record<string, unknown>;
type Filter = Record<string, Fixture | Filter[]>;

/** Minimal Directus filter matcher, covering the operators these readers emit. */
function matches(row: Fixture, filter: Filter): boolean {
  return Boolean(row) && Object.entries(filter).every(([field, condition]) => {
    if (Array.isArray(condition)) return condition.some(option => matches(row, option));
    const value = row[field];
    return Object.entries(condition).every(([operator, expected]) => {
      const key = value && typeof value === "object" ? (value as Fixture).id : value;
      if (operator === "_eq") return key === expected;
      if (operator === "_in") return (expected as unknown[]).some(item => String(item) === String(key));
      if (operator === "_nin") return !(expected as unknown[]).some(item => String(item) === String(key));
      if (operator === "_null") return (value === null || value === undefined) === expected;
      if (operator === "_icontains") return String(value ?? "").toLowerCase().includes(String(expected).toLowerCase());
      if (operator === "_and") return (expected as Filter[]).every(option => matches(row, option));
      if (!operator.startsWith("_")) return matches(value as Fixture, { [operator]: expected } as Filter);
      throw new Error(`Unexpected filter ${operator}`);
    });
  });
}

/**
 * Serve `user` and `cooperative_memberships` reads from fixtures.
 *
 * The readers under test call Directus through `fetch`, so the harness asserts
 * every request targets one of the allowed collections and applies the real
 * filter rather than returning everything. Required-document collections default
 * to an active policy without document requirements.
 */
function mockReads(context: TestContext, records: {
  user: Fixture[];
  memberships: Fixture[];
  documents?: Fixture[];
  policyVersions?: Fixture[];
}) {
  const endpoint = process.env.NEXT_PUBLIC_API_BASE_URL;
  const token = process.env.DIRECTUS_STATIC_TOKEN;
  process.env.NEXT_PUBLIC_API_BASE_URL = "http://127.0.0.1:1";
  process.env.DIRECTUS_STATIC_TOKEN = "isolated-loan-enrollment-fixture";
  context.after(() => {
    if (endpoint === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
    else process.env.NEXT_PUBLIC_API_BASE_URL = endpoint;
    if (token === undefined) delete process.env.DIRECTUS_STATIC_TOKEN;
    else process.env.DIRECTUS_STATIC_TOKEN = token;
  });

  context.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    const table = url.pathname.replace("/items/", "");
    assert.ok(
      table === "user" || table === "cooperative_memberships" || table === "cooperative_documents" || table === "cooperative_policy_versions",
      `Unexpected Directus read for ${table}`,
    );
    const source = table === "user" ? records.user
      : table === "cooperative_memberships" ? records.memberships
        : table === "cooperative_documents" ? (records.documents ?? [])
          : (records.policyVersions ?? [{ id: 1, status: "ACTIVE", snapshot: { documentRules: [], documentTypes: [] } }]);
    const filter = JSON.parse(url.searchParams.get("filter") ?? "{}") as Filter;
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const limit = Number(url.searchParams.get("limit"));
    const rows = source.filter(row => matches(row, filter));
    const page = limit > 0 ? rows.slice(offset, offset + limit) : rows;
    return Response.json({ data: page });
  });
}

function employee(userId: number, overrides: Record<string, unknown> = {}) {
  return {
    user_id: userId,
    user_fname: "Member",
    user_lname: `Number${userId}`,
    user_department: null,
    is_employee: true,
    is_deleted: false,
    is_blocked: false,
    separation_date: null,
    ...overrides,
  };
}

function membership(id: number, userId: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    user_id: userId,
    employee_name: `Member Number${userId}`,
    department_name: "Operations",
    status: "ACTIVE",
    joined_at: "2020-01-15",
    savings_per_cutoff: "100.00",
    opening_deposit: "500.00",
    membership_fee: "100.00",
    fee_channel: "COUNTER",
    beneficiary: null,
    savings_balance: "1500.00",
    journal_id: 1,
    policy_revision: 1,
    created_at: "2020-01-15T00:00:00.000Z",
    ...overrides,
  };
}

// --- the predicate itself -------------------------------------------------

test("an active employee passes the active-member rule", () => {
  assert.equal(isActiveEmployee(employee(1)), true);
});

test("deleted, blocked, separated, or non-employee records fail the rule", () => {
  assert.equal(isActiveEmployee(employee(1, { is_deleted: true })), false);
  assert.equal(isActiveEmployee(employee(1, { is_blocked: true })), false);
  assert.equal(isActiveEmployee(employee(1, { separation_date: "2024-06-30" })), false);
  assert.equal(isActiveEmployee(employee(1, { is_employee: false })), false);
});

test("flag fields are honoured in boolean, numeric, and string forms", () => {
  assert.equal(isActiveEmployee(employee(1, { is_deleted: 1 })), false);
  assert.equal(isActiveEmployee(employee(1, { is_deleted: "1" })), false);
  assert.equal(isActiveEmployee(employee(1, { is_deleted: 0 })), true);
  assert.equal(isActiveEmployee(employee(1, { is_employee: "1" })), true);
});

test("fixture-looking accounts stay selectable while their employee record is active", () => {
  // Product decision: "Dummy Admin" and "dev vertex" are intended fixtures and
  // must remain selectable. Only employment state may exclude a member, so a
  // future name-based filter would fail here.
  assert.equal(isActiveEmployee(employee(900001)), true);
  assert.equal(isActiveEmployee(employee(370)), true);
});

// --- the dropdown query ---------------------------------------------------

test("the dropdown omits memberships whose employee is no longer active", async t => {
  mockReads(t, {
    user: [
      employee(1),
      employee(2, { separation_date: "2024-05-31" }),
      employee(3, { is_blocked: true }),
      employee(4, { is_deleted: true }),
      employee(5, { is_employee: false }),
    ],
    memberships: [
      membership(101, 1),
      membership(102, 2),
      membership(103, 3),
      membership(104, 4),
      membership(105, 5),
    ],
  });

  const result = await listActiveCooperativeMembers(new URLSearchParams());
  assert.deepEqual(result.members.map(member => member.id), [101]);
  assert.equal(result.hasMore, false);
});

test("a SEPARATED membership is excluded even when the employee is active", async t => {
  mockReads(t, {
    user: [employee(1), employee(2)],
    memberships: [membership(101, 1), membership(102, 2, { status: "SEPARATED" })],
  });

  const result = await listActiveCooperativeMembers(new URLSearchParams());
  assert.deepEqual(result.members.map(member => member.id), [101]);
});

test("search still filters the surviving active members by name and employee number", async t => {
  mockReads(t, {
    user: [employee(11), employee(12), employee(13, { separation_date: "2024-01-31" })],
    memberships: [
      membership(201, 11, { employee_name: "Ana Reyes" }),
      membership(202, 12, { employee_name: "Ben Cruz" }),
      membership(203, 13, { employee_name: "Cara Diaz" }),
    ],
  });

  const byName = await listActiveCooperativeMembers(new URLSearchParams({ q: "ana" }));
  assert.deepEqual(byName.members.map(member => member.id), [201]);

  const byNumber = await listActiveCooperativeMembers(new URLSearchParams({ q: "12" }));
  assert.deepEqual(byNumber.members.map(member => member.id), [202]);

  // A separated member stays hidden even when searched for directly.
  const separated = await listActiveCooperativeMembers(new URLSearchParams({ q: "cara" }));
  assert.deepEqual(separated.members, []);
});

test("pagination counts only valid members and reports hasMore truthfully", async t => {
  // 12 active employees; every odd user also owns a separated duplicate id so the
  // filter has something to drop on each page.
  const users = Array.from({ length: 12 }, (_, index) => employee(index + 1));
  const memberships = Array.from({ length: 12 }, (_, index) => membership(index + 1, index + 1));
  users.push(employee(99, { separation_date: "2024-03-31" }));
  memberships.push(membership(99, 99));

  mockReads(t, { user: users, memberships });

  const first = await listActiveCooperativeMembers(new URLSearchParams({ page: "1" }));
  assert.equal(first.members.length, 10);
  assert.equal(first.hasMore, true);

  const second = await listActiveCooperativeMembers(new URLSearchParams({ page: "2" }));
  assert.equal(second.members.length, 2);
  assert.equal(second.hasMore, false);

  // No overlap between pages, and the ineligible member never appears.
  const ids = [...first.members, ...second.members].map(member => member.id);
  assert.equal(new Set(ids).size, 12);
  assert.ok(!ids.includes(99));
});

test("the dropdown keeps fixture accounts that are genuinely active", async t => {
  mockReads(t, {
    user: [employee(900001), employee(370), employee(2, { separation_date: "2024-05-31" })],
    memberships: [
      membership(301, 900001, { employee_name: "Dummy Admin" }),
      membership(302, 370, { employee_name: "dev vertex" }),
      membership(303, 2),
    ],
  });

  const result = await listActiveCooperativeMembers(new URLSearchParams());
  assert.deepEqual(result.members.map(member => member.id), [301, 302]);
});

test("only a verified, current membership file satisfies a required checklist item", async t => {
  const policyVersion = {
    id: 7, status: "ACTIVE", version_number: 1,
    snapshot: {
      documentTypes: [{ id: 10, isActive: true }],
      documentRules: [{ scope: "MEMBERSHIP", documentTypeId: 10, isActive: true }],
    },
  };
  mockReads(t, {
    user: [employee(41), employee(42)],
    memberships: [
      membership(401, 41, { policy_version_id: 7 }),
      membership(402, 42, { policy_version_id: 7 }),
    ],
    documents: [
      { id: "doc-1", owner_type: "MEMBER", owner_id: 401, document_type_id: 10, removed_at: null, verification_status: "VERIFIED" },
      ...["PENDING", "REJECTED", null].map(verification_status => ({ owner_type: "MEMBER", owner_id: 402, document_type_id: 10, removed_at: null, verification_status })),
      { owner_type: "MEMBER", owner_id: 402, document_type_id: 10, removed_at: "2026-01-01", verification_status: "VERIFIED" },
    ],
    policyVersions: [policyVersion],
  });

  const result = await listActiveCooperativeMembers(new URLSearchParams());
  assert.deepEqual(result.members.map(member => member.id), [401]);
});

test("no active employees yields an empty page rather than querying memberships", async t => {
  mockReads(t, {
    user: [employee(1, { separation_date: "2023-12-31" })],
    memberships: [membership(101, 1)],
  });

  const result = await listActiveCooperativeMembers(new URLSearchParams());
  assert.deepEqual(result, { members: [], page: 1, hasMore: false });
});
