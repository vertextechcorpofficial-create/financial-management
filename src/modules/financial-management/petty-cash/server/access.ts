import "server-only";

import { z } from "zod";
import { directusId, readPettyCashRows } from "./directus";

export const PETTY_CASH_ROOT = "/fm/petty-cash";
const definitions = {
  onboarding: ["Onboarding", "ONBOARDING", ["READ_ONBOARDING", "EDIT_SETTINGS", "MANAGE_PAYEE_PROFILES", "MANAGE_TAX_RULES", "SUBMIT_FUND_REQUEST", "EDIT_PENDING_FUNDS", "DELETE_PENDING_FUNDS"]],
  "onboarding-approval": ["Onboarding Approval", "FUND_APPROVAL", ["READ_FUND_APPROVALS", "DECIDE_FUND_REQUESTS", "DECIDE_FUND_CHANGES"]],
  disbursement: ["Disbursement", "VOUCHER_OPERATIONS", ["READ_VOUCHER_DRAFTS", "EDIT_VOUCHER_DRAFTS", "OPERATE_VOUCHERS"]],
  "disbursement-approval": ["Disbursement Approval", "VOUCHER_APPROVAL", ["READ_VOUCHER_APPROVALS", "DECIDE_VOUCHERS"]],
  replenishment: ["Replenishment", "REPLENISHMENT", ["READ_REPLENISHMENT", "SUBMIT_REPLENISHMENT", "POST_ACCRUAL"]],
  "replenishment-approval": ["Replenishment Approval", "REPLENISHMENT_APPROVAL", ["READ_REPLENISHMENT_APPROVALS", "DECIDE_REPLENISHMENT"]],
  "master-list": ["Master List", "FUND_MASTER", ["READ_FUND_MASTER", "REQUEST_FUND_CHANGES"]],
  "cash-count": ["Cash Count", "CASH_COUNT", ["READ_CASH_COUNTS", "RECORD_CASH_COUNTS"]],
  reports: ["Reports & Audit Trail", "REPORTS", ["READ_REPORTS", "EXPORT_REPORTS", "GENERATE_CERTIFICATES"]],
} as const;

export const personnelFlag = z.union([
  z.boolean(), z.literal(0), z.literal(1), z.literal("0"), z.literal("1"), z.null(),
  z.object({ type: z.literal("Buffer"), data: z.tuple([z.union([z.literal(0), z.literal(1)])]) }),
]).transform(value => value !== null && typeof value === "object"
  ? value.data[0] === 1
  : value === true || value === 1 || value === "1");
const User = z.object({
  user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable(),
  role: z.string().nullable(), isAdmin: personnelFlag, is_deleted: personnelFlag, is_blocked: personnelFlag, separation_date: z.string().nullable(),
});
const Module = z.object({
  id: directusId, slug: z.string(), title: z.string(), base_path: z.string(),
  parent_module_id: directusId.nullable(), icon_name: z.string().nullable(), sort: z.number().int().nullable(),
});
const Grant = z.object({ module_id: directusId });
const keys = Object.keys(definitions) as (keyof typeof definitions)[];
const paths = [PETTY_CASH_ROOT, ...keys.map(key => `${PETTY_CASH_ROOT}/${key}`)];
const businessDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });

const journalPath = "/fm/financial-statements/journal-entry";

export async function pettyCashAccess(actorId: number, signal: AbortSignal) {
  const [user] = await readPettyCashRows("user", User, {
    fields: "user_fname,user_mname,user_lname,role,isAdmin,is_deleted,is_blocked,separation_date",
    filter: JSON.stringify({ user_id: { _eq: actorId } }),
    limit: "1",
  }, signal);
  if (!user || user.is_deleted || user.is_blocked) return { status: 401 } as const;

  const [rows, grants] = await Promise.all([
    readPettyCashRows("modules", Module, {
      fields: "id,slug,title,base_path,parent_module_id,icon_name,sort",
      filter: JSON.stringify({ base_path: { _in: [...paths, journalPath] }, status: { _eq: "active" }, subsystem_id: { slug: { _eq: "fm" } } }),
      limit: "50",
    }, signal),
    user.isAdmin || user.role === "ADMIN" ? null : readPettyCashRows("user_access_modules", Grant, {
      fields: "module_id",
      filter: JSON.stringify({ user_id: { _eq: actorId }, module_id: { base_path: { _in: [...paths, journalPath] }, subsystem_id: { slug: { _eq: "fm" } } } }),
      limit: "50",
    }, signal),
  ]);
  const parent = rows.filter(row => row.base_path === PETTY_CASH_ROOT && row.parent_module_id === null);
  const granted = grants === null ? null : new Set(grants.map(row => row.module_id));
  if (parent.length !== 1) return { status: 503 } as const;
  const [root] = parent;
  const workspaces = keys.flatMap(key => {
    const path = `${PETTY_CASH_ROOT}/${key}`;
    const matches = rows.filter(row => row.parent_module_id === root.id && row.base_path === path);
    if (matches.length !== 1 || granted && !granted.has(matches[0].id)) return [];
    const [title, stage, capabilities] = definitions[key];
    return [{ key, title, path, stage, capabilities }];
  });
  if (granted && !granted.has(root.id) && !workspaces.length) return { status: 403 } as const;
  return {
    status: 200,
    isAdmin: granted === null,
    canViewJournal: granted === null || rows.some(row => row.base_path === journalPath && granted.has(row.id)),
    activePersonnel: user.separation_date === null || user.separation_date.slice(0, 10) > businessDate.format(new Date()),
    context: {
      actorId,
      actorName: [user.user_fname, user.user_mname, user.user_lname].filter(Boolean).join(" ").trim(),
      parent: { id: root.id, slug: root.slug, title: root.title, basePath: root.base_path, iconName: root.icon_name, sort: root.sort },
      workspaces,
      stage: "VOUCHER_DRAFTS",
    },
  } as const;
}
