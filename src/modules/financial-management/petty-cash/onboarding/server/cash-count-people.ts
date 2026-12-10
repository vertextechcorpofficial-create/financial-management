import "server-only";

import { z } from "zod";
import type { Choice, Page } from "../onboarding-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";

const Person = z.object({
  user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable(),
  user_department: directusId.nullable(),
});
const fields = "user_id,user_fname,user_mname,user_lname,user_department";
const dateInManila = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });
const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export async function cashCountPeople(approvers: boolean, search: string, page: number, pageSize: number, signal: AbortSignal): Promise<Page<Choice>> {
  const conditions: Record<string, unknown>[] = [
    { _or: [{ is_deleted: { _eq: 0 } }, { is_deleted: { _null: true } }] },
    { _or: [{ is_blocked: { _eq: 0 } }, { is_blocked: { _null: true } }] },
    { _or: [{ separation_date: { _null: true } }, { separation_date: { _gt: dateInManila.format(new Date()) } }] },
  ];
  if (approvers) {
    const grants = await readAllPettyCashRows("user_access_modules", z.object({ user_id: directusId }), {
      fields: "user_id", sort: "id",
      filter: JSON.stringify({ module_id: { base_path: { _eq: "/fm/petty-cash/replenishment-approval" },
        status: { _eq: "active" }, subsystem_id: { slug: { _eq: "fm" } } } }),
    }, signal);
    const users = [...new Set(grants.map(grant => grant.user_id))];
    conditions.push({ _or: [{ isAdmin: { _eq: 1 } }, { role: { _eq: "ADMIN" } }, ...(users.length ? [{ user_id: { _in: users } }] : [])] });
  }
  const numeric = /^\d+$/.test(search);
  if (search && !numeric) {
    for (const term of search.split(/\s+/)) {
      conditions.push({ _or: ["user_fname", "user_mname", "user_lname"].map(field => ({ [field]: { _icontains: term } })) });
    }
  }
  const sort = approvers ? "user_fname,user_id" : "user_fname,user_mname,user_lname,user_id";
  const filter = JSON.stringify({ _and: conditions });
  const name = (row: z.output<typeof Person>) => [row.user_fname, row.user_mname, row.user_lname].filter(Boolean).join(" ").trim();
  const offset = (page - 1) * pageSize;
  let selected: z.output<typeof Person>[];
  let total: number;
  if (search) {
    const rows = await readAllPettyCashRows("user", Person, { fields, filter, sort }, signal);
    const matched = rows.filter(row => normalize(name(row)).includes(normalize(search)) || String(row.user_id).includes(search));
    total = matched.length;
    selected = matched.slice(offset, offset + pageSize);
  } else {
    const [rows, [count]] = await Promise.all([
      readPettyCashRows("user", Person, { fields, filter, sort, offset: String(offset), limit: String(pageSize) }, signal),
      readPettyCashRows("user", z.object({ count: z.coerce.number().int().nonnegative() }), { filter, "aggregate[count]": "*" }, signal),
    ]);
    selected = rows;
    total = count.count;
  }
  const ids = [...new Set(selected.flatMap(row => row.user_department === null ? [] : [row.user_department]))];
  const departments = ids.length ? await readPettyCashRows("department", z.object({ department_id: directusId, department_name: z.string().nullable() }), {
    fields: "department_id,department_name", filter: JSON.stringify({ department_id: { _in: ids } }), limit: String(ids.length),
  }, signal) : [];
  const byId = new Map(departments.map(row => [row.department_id, row.department_name]));
  const items = selected.map(row => ({
    id: row.user_id, code: String(row.user_id), name: name(row), status: "ACTIVE", eligible: true, reason: null,
    classification: row.user_department === null ? "" : byId.get(row.user_department) ?? "",
    details: { departmentId: row.user_department },
  }));
  return { items, total, page, pageSize };
}
