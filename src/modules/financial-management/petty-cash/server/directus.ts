import "server-only";

import { z } from "zod";

type Collection = "adjusting_entry_details" | "adjusting_entry_settings" | "bank_accounts" | "branches" | "chart_of_accounts" | "company" | "company_list" | "department" | "division" | "modules" | "petty_cash_account_mappings" | "petty_cash_accrual_commands" | "petty_cash_accrual_items" | "petty_cash_accruals" | "petty_cash_alert_commands" | "petty_cash_attachments" | "petty_cash_audit_events" | "petty_cash_cash_movements" | "petty_cash_commands" | "petty_cash_company_signatories" | "petty_cash_count_commands" | "petty_cash_count_decisions" | "petty_cash_count_resolutions" | "petty_cash_counts" | "petty_cash_denominations" | "petty_cash_events" | "petty_cash_fund_changes" | "petty_cash_funds" | "petty_cash_journal_links" | "petty_cash_payee_profiles" | "petty_cash_receipt_claims" | "petty_cash_replenishment_counts" | "petty_cash_replenishment_draft_commands" | "petty_cash_replenishment_file_commands" | "petty_cash_replenishment_items" | "petty_cash_replenishment_approvals" | "petty_cash_replenishment_rejections" | "petty_cash_replenishment_submissions" | "petty_cash_replenishments" | "petty_cash_report_documents" | "petty_cash_requests" | "petty_cash_settings" | "petty_cash_tax_rules" | "petty_cash_voucher_decisions" | "petty_cash_voucher_discards" | "petty_cash_voucher_drafts" | "petty_cash_voucher_file_commands" | "petty_cash_voucher_lines" | "petty_cash_voucher_revisions" | "petty_cash_vouchers" | "user" | "user_access_modules";

export const directusId = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER));

async function requestPettyCash(path: `items/${Collection}` | "files", query: Record<string, string>, signal?: AbortSignal, body?: object) {
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.trim().replace(/\/+$/, "");
  const token = process.env.DIRECTUS_STATIC_TOKEN?.trim();
  if (!base || !token) throw new Error("Petty Cash Directus is not configured.");
  const timeout = AbortSignal.timeout(10_000);
  const result = await fetch(`${base}/${path}?${new URLSearchParams(query)}`, {
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  return result;
}

export async function readPettyCashRows<T extends z.ZodType>(
  collection: Collection, schema: T, query: Record<string, string>, signal?: AbortSignal,
): Promise<z.output<T>[]> {
  const result = await requestPettyCash(`items/${collection}`, query, signal);
  if (!result.ok) throw new Error(`Petty Cash Directus read failed (${result.status}).`);
  return z.object({ data: z.array(schema) }).parse(await result.json()).data;
}

export async function readPettyCashFileIds(ids: readonly string[], signal: AbortSignal): Promise<Set<string>> {
  const stored = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += 50) {
    const group = ids.slice(offset, offset + 50);
    const result = await requestPettyCash("files", {
      fields: "id", limit: String(group.length), filter: JSON.stringify({ id: { _in: group } }),
    }, signal);
    if (!result.ok) throw new Error(`Petty Cash file lookup failed (${result.status}).`);
    const rows = z.object({ data: z.array(z.object({ id: z.uuid() })) }).parse(await result.json()).data;
    for (const row of rows) stored.add(row.id);
  }
  return stored;
}

export async function submitPettyCashCommand<T extends z.ZodType>(collection: "petty_cash_accrual_commands" | "petty_cash_alert_commands" | "petty_cash_commands" | "petty_cash_count_commands" | "petty_cash_count_decisions" | "petty_cash_replenishment_draft_commands" | "petty_cash_replenishment_file_commands" | "petty_cash_replenishment_approvals" | "petty_cash_replenishment_rejections" | "petty_cash_replenishment_submissions" | "petty_cash_voucher_decisions" | "petty_cash_voucher_discards" | "petty_cash_voucher_drafts" | "petty_cash_voucher_file_commands", schema: T, body: object, signal?: AbortSignal): Promise<z.output<T>> {
  const result = await requestPettyCash(`items/${collection}`, {}, signal, body);
  if (!result.ok) throw new Error(`Petty Cash Directus command failed (${result.status}).`);
  const envelope = z.object({ data: z.unknown() }).parse(await result.json());
  return schema.parse(envelope.data);
}

export async function readAllPettyCashRows<T extends z.ZodType>(
  collection: Collection, schema: T, query: Record<string, string>, signal: AbortSignal,
  maximum = Infinity,
): Promise<z.output<T>[]> {
  const result: z.output<T>[] = [];
  while (result.length < maximum) {
    const offset = result.length;
    const size = Math.min(50, maximum - offset);
    const rows = await readPettyCashRows(collection, schema, { ...query, offset: String(offset), limit: String(size) }, signal);
    result.push(...rows);
    if (rows.length < size) break;
  }
  return result;
}
