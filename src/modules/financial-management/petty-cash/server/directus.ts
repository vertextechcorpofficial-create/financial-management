// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
import "server-only";

import { z } from "zod";

type Collection = "adjusting_entries" | "adjusting_entry_details" | "adjusting_entry_settings" | "bank_accounts" | "branches" | "chart_of_accounts" | "company" | "company_list" | "department" | "division" | "modules" | "petty_cash_account_mappings" | "petty_cash_accrual_commands" | "petty_cash_accrual_items" | "petty_cash_accruals" | "petty_cash_alert_commands" | "petty_cash_attachments" | "petty_cash_audit_events" | "petty_cash_cash_movements" | "petty_cash_certificate_commands" | "petty_cash_commands" | "petty_cash_company_signatories" | "petty_cash_count_commands" | "petty_cash_count_decisions" | "petty_cash_count_resolutions" | "petty_cash_counts" | "petty_cash_denominations" | "petty_cash_events" | "petty_cash_fund_change_approvals" | "petty_cash_fund_change_rejections" | "petty_cash_fund_change_requests" | "petty_cash_fund_changes" | "petty_cash_funds" | "petty_cash_journal_links" | "petty_cash_payee_profiles" | "petty_cash_receipt_claims" | "petty_cash_onboarding_fund_requests" | "petty_cash_posting_settings_commands" | "petty_cash_reference_commands" | "petty_cash_replenishment_counts" | "petty_cash_replenishment_draft_commands" | "petty_cash_replenishment_file_commands" | "petty_cash_replenishment_items" | "petty_cash_replenishment_approvals" | "petty_cash_replenishment_payouts" | "petty_cash_replenishment_rejections" | "petty_cash_replenishment_submissions" | "petty_cash_report_company_commands" | "petty_cash_replenishments" | "petty_cash_report_documents" | "petty_cash_requests" | "petty_cash_settings" | "petty_cash_tax_rules" | "petty_cash_voucher_decisions" | "petty_cash_voucher_discards" | "petty_cash_voucher_drafts" | "petty_cash_voucher_file_commands" | "petty_cash_voucher_lines" | "petty_cash_voucher_revisions" | "petty_cash_vouchers" | "user" | "user_access_modules";

export const directusId = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER));

type DataPath = `items/${Collection}` | "files" | `items/petty_cash_gl_reconciliation_reads${"" | `/${string}`}`;

async function requestPettyCash(path: DataPath, query: Record<string, string>, signal?: AbortSignal, body?: object, method = body ? "POST" : "GET") {
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.trim().replace(/\/+$/, "");
  const token = process.env.DIRECTUS_STATIC_TOKEN?.trim();
  if (!base || !token) throw new Error("Petty Cash Directus is not configured.");
  const timeout = AbortSignal.timeout(10_000);
  const result = await fetch(`${base}/${path}?${new URLSearchParams(query)}`, {
    method, ...(body ? { body: JSON.stringify(body) } : {}),
    headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  return result;
}

export async function readGlReconciliationProjection(asOf: string, fundId: number | null, companyId: number | null, signal: AbortSignal) {
  const id = crypto.randomUUID();
  try {
    const result = await requestPettyCash("items/petty_cash_gl_reconciliation_reads", { fields: "id,result_json" }, signal, {
      id, as_of: asOf, fund_id: fundId, company_id: companyId,
    });
    if (!result.ok) throw new Error(`Petty Cash reconciliation read failed (${result.status}).`);
    const envelope = z.object({ data: z.object({ id: z.literal(id), result_json: z.unknown() }) }).parse(await result.json());
    return envelope.data.result_json;
  } finally {
    try {
      const cleanup = await requestPettyCash(`items/petty_cash_gl_reconciliation_reads/${id}`, {}, undefined, undefined, "DELETE");
      if (!cleanup.ok && cleanup.status !== 404) throw new Error("Could not remove the temporary reconciliation result.");
    } catch (error) {
      console.warn("Petty Cash reconciliation cleanup failed.", error);
    }
  }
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

export async function submitPettyCashCommand<T extends z.ZodType>(collection: "petty_cash_accrual_commands" | "petty_cash_alert_commands" | "petty_cash_certificate_commands" | "petty_cash_commands" | "petty_cash_count_commands" | "petty_cash_count_decisions" | "petty_cash_fund_change_approvals" | "petty_cash_fund_change_rejections" | "petty_cash_fund_change_requests" | "petty_cash_onboarding_fund_requests" | "petty_cash_posting_settings_commands" | "petty_cash_reference_commands" | "petty_cash_replenishment_draft_commands" | "petty_cash_replenishment_file_commands" | "petty_cash_replenishment_approvals" | "petty_cash_replenishment_payouts" | "petty_cash_replenishment_rejections" | "petty_cash_replenishment_submissions" | "petty_cash_report_company_commands" | "petty_cash_voucher_decisions" | "petty_cash_voucher_discards" | "petty_cash_voucher_drafts" | "petty_cash_voucher_file_commands", schema: T, body: object, signal?: AbortSignal): Promise<z.output<T>> {
  const result = await requestPettyCash(`items/${collection}`, {}, signal, body);
  if (!result.ok) {
    if (collection === "petty_cash_certificate_commands" || collection === "petty_cash_reference_commands"
        || collection === "petty_cash_posting_settings_commands" || collection === "petty_cash_onboarding_fund_requests") {
      const failure = z.object({ errors: z.array(z.object({ message: z.string() })) }).safeParse(await result.json().catch(() => null));
      const code = failure.success && failure.data.errors.map(({ message }) => message.match(/PCF:[A-Z_]+$/)?.[0])
        .find(value => value && ["PCF:CERTIFICATE_SOURCE_CHANGED", "PCF:REFERENCE_STALE", "PCF:PAYEE_DUPLICATE_NAME",
          "PCF:PAYEE_DUPLICATE_TIN", "PCF:TAX_OVERLAP", "PCF:TAX_IMMUTABLE", "PCF:POSTING_SETTINGS_STALE", "PCF:FUND_REQUEST_MISSING",
          "PCF:FUND_REQUEST_NOT_PENDING", "PCF:FUND_REQUEST_STALE", "PCF:FUND_REQUEST_MASTER_CHANGED", "PCF:FUND_REQUEST_DUPLICATE_NAME",
          "PCF:FUND_REQUEST_DEPARTMENT_USED"].includes(value));
      if (code) throw new Error(code);
    }
    throw new Error(`Petty Cash Directus command failed (${result.status}).`);
  }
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
