import "server-only";

import { z } from "zod";
import type { Denomination, FundInfo, PendingCashCountView } from "../master-types";
import { directusId, readAllPettyCashRows, readPettyCashRows } from "../../server/directus";

const Money = z.union([z.string(), z.number().transform(String)])
  .pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/))
  .transform(amount => {
    const [whole, fraction = ""] = amount.split(".");
    return `${whole}.${fraction.padEnd(2, "0")}`;
  });
const DenominationRow = z.object({
  id: directusId,
  kind: z.enum(["BILL", "COIN"]),
  amount: Money,
});
const PendingCount = z.object({ id: directusId, doc_no: z.string(), recorded_at: z.string() });
const Account = z.object({ id: directusId.nullish(), code: z.string().nullish(), name: z.string().nullish() }).passthrough();
const Fund = z.object({
  id: directusId, doc_no: z.string(), name: z.string(), status: z.literal("ACTIVE"),
  imprest_amount: Money, expected_cash: Money, per_voucher_limit: Money, approval_threshold: Money,
  version: z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]).pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)),
  custodian_id: directusId.nullable(), department_id: directusId.nullable(),
  requested_by: directusId.nullable(), approved_by: directusId.nullable(),
  account_snapshot: z.union([z.string().transform(snapshot => JSON.parse(snapshot) as unknown), z.unknown()]).pipe(Account.nullable()),
});
const UserName = z.object({ user_id: directusId, user_fname: z.string().nullable(), user_mname: z.string().nullable(), user_lname: z.string().nullable() });
const DepartmentName = z.object({ department_id: directusId, department_name: z.string().nullable() });
export async function cashCountDenominations(signal: AbortSignal): Promise<Denomination[]> {
  return readAllPettyCashRows("petty_cash_denominations", DenominationRow, {
    fields: "id,kind,amount",
    sort: "sort_order,id",
  }, signal);
}

export async function cashCountFunds(signal: AbortSignal, id?: number): Promise<FundInfo[]> {
  const funds = await readAllPettyCashRows("petty_cash_funds", Fund, {
    fields: "id,doc_no,name,status,imprest_amount,expected_cash,per_voucher_limit,approval_threshold,version,custodian_id,department_id,requested_by,approved_by,account_snapshot",
    filter: JSON.stringify({ status: { _eq: "ACTIVE" }, ...(id === undefined ? {} : { id: { _eq: id } }) }),
    sort: "doc_no,id",
  }, signal);
  const users = [...new Set(funds.flatMap(fund => [fund.custodian_id, fund.requested_by, fund.approved_by]).filter(id => id !== null))];
  const departments = [...new Set(funds.map(fund => fund.department_id).filter(id => id !== null))];
  const names = new Map<number, string>();
  for (let index = 0; index < users.length; index += 50) {
    const rows = await readPettyCashRows("user", UserName, {
      fields: "user_id,user_fname,user_mname,user_lname",
      filter: JSON.stringify({ user_id: { _in: users.slice(index, index + 50) } }),
      limit: "50",
    }, signal);
    for (const row of rows) names.set(row.user_id, [row.user_fname, row.user_mname, row.user_lname].filter(Boolean).join(" ").trim());
  }
  const departmentNames = new Map<number, string>();
  for (let index = 0; index < departments.length; index += 50) {
    const rows = await readPettyCashRows("department", DepartmentName, {
      fields: "department_id,department_name",
      filter: JSON.stringify({ department_id: { _in: departments.slice(index, index + 50) } }),
      limit: "50",
    }, signal);
    for (const row of rows) departmentNames.set(row.department_id, row.department_name ?? "");
  }
  return funds.map(fund => {
    const account = fund.account_snapshot;
    return {
      id: fund.id, docNo: fund.doc_no, name: fund.name, status: fund.status,
      imprest: fund.imprest_amount, expectedCash: fund.expected_cash, perVoucherLimit: fund.per_voucher_limit,
      approvalThreshold: fund.approval_threshold, version: fund.version,
      custodianId: fund.custodian_id ?? 0, custodian: names.get(fund.custodian_id ?? 0) ?? "",
      departmentId: fund.department_id, department: departmentNames.get(fund.department_id ?? 0) ?? "",
      requestedBy: names.get(fund.requested_by ?? 0) ?? "", approvedBy: names.get(fund.approved_by ?? 0) ?? "",
      account: account ? { ...account, id: account.id ?? undefined, code: account.code ?? undefined, name: account.name ?? undefined } : {},
    };
  });
}

export async function pendingCashCount(fundId: number, signal: AbortSignal): Promise<PendingCashCountView | null> {
  const [fund] = await readPettyCashRows("petty_cash_funds", z.object({ id: directusId }), {
    fields: "id",
    filter: JSON.stringify({ id: { _eq: fundId }, status: { _neq: "DELETED" } }),
    limit: "1",
  }, signal);
  if (!fund) return null;
  const [row] = await readPettyCashRows("petty_cash_counts", PendingCount, {
    fields: "id,doc_no,recorded_at",
    filter: JSON.stringify({ fund_id: { _eq: fundId }, state: { _eq: "PENDING" } }),
    sort: "recorded_at,id",
    limit: "1",
  }, signal);
  return { fundId, pending: row ? { id: row.id, docNo: row.doc_no, recordedAt: row.recorded_at } : null };
}
