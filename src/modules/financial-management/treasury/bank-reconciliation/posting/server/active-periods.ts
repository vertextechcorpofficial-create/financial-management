import type { ActivePostingPeriodPage } from "../active-period-types";
import type { PostingData, PostingEntry } from "../../posting-types";
import { directusItems } from "../../server/directus";
import { getPosting } from "../../server/posting";

type PeriodRow = { id: number; bank_id: number; company_id: number; period_end: string | null };
type BankRow = { bank_id: number; bank_name: string | null; branch: string | null; account_number: string | null };
type CompanyRow = { company_id: number; company_name: string | null };

export const activePeriodPageSize = 8;
const outstanding = new Set<PostingEntry["status"]>(["READY", "NEEDS_ACCOUNT", "PENDING", "FAILED", "EXPORTED"]);

export async function getActivePostingPeriods(page: number, signal: AbortSignal): Promise<ActivePostingPeriodPage> {
  const pageSize = activePeriodPageSize;
  const rows = await directusItems<PeriodRow>("bank_reconciliation_periods", {
    fields: "id,bank_id,company_id,period_end",
    "filter[status][_eq]": "OPEN",
    sort: "-period_end,-id",
    offset: String((page - 1) * pageSize),
    limit: String(pageSize + 1),
  }, { signal });
  const visible = rows.slice(0, pageSize);
  if (!visible.length) return { items: [], hasNext: false };

  const [banks, companies] = await Promise.all([
    directusItems<BankRow>("bank_accounts", {
      fields: "bank_id,bank_name,branch,account_number",
      "filter[bank_id][_in]": visible.map(row => row.bank_id).join(","),
      limit: String(pageSize),
    }, { signal }),
    directusItems<CompanyRow>("company_list", {
      fields: "company_id,company_name",
      "filter[company_id][_in]": visible.map(row => row.company_id).join(","),
      limit: String(pageSize),
    }, { signal }),
  ]);
  const banksById = new Map(banks.map(bank => [Number(bank.bank_id), bank]));
  const companiesById = new Map(companies.map(company => [Number(company.company_id), company.company_name]));
  const items = await Promise.all(visible.map(async row => {
    const bank = banksById.get(Number(row.bank_id));
    let pendingAdjustments = null;
    try {
      const preview = await getPosting(Number(row.id), null, signal) as Pick<PostingData, "period" | "entries">;
      if (preview.period.status !== "OPEN") return null;
      pendingAdjustments = preview.entries.filter(entry => outstanding.has(entry.status)).length;
    } catch {
      signal.throwIfAborted();
    }
    return {
      id: Number(row.id),
      periodEnd: row.period_end,
      entity: companiesById.get(Number(row.company_id)) ?? null,
      bankName: bank?.bank_name ?? null,
      branch: bank?.branch ?? null,
      accountNumber: bank?.account_number ?? null,
      pendingAdjustments,
    };
  }));
  return { items: items.filter(item => item !== null), hasNext: rows.length > pageSize };
}
