import "server-only";

import { z } from "zod";
import type { CashPosition } from "../master-types";
import { countCents, countMoney } from "./cash-count-command";
import { directusId, readAllPettyCashRows } from "../../server/directus";

const Money = z.union([z.string(), z.number().transform(String)]).pipe(z.string().regex(/^-?\d+(?:\.\d{1,2})?$/));
const Fund = z.object({ id: directusId, version: z.coerce.number().int().nonnegative(), imprest_amount: Money, expected_cash: Money });
const Count = z.object({ id: directusId, fund_id: directusId, variance: Money, doc_no: z.string(), recorded_at: z.string(), counted_cash: Money });
const activeFund = { status: { _eq: "ACTIVE" } };

export async function pettyCashFundBalances(signal: AbortSignal): Promise<CashPosition[]> {
  const funds = await readAllPettyCashRows("petty_cash_funds", Fund, {
    fields: "id,version,imprest_amount,expected_cash", sort: "id", filter: JSON.stringify(activeFund),
  }, signal);
  const positions: CashPosition[] = [];
  for (let start = 0; start < funds.length; start += 50) {
    const batch = funds.slice(start, start + 50);
    const fund_id = { _in: batch.map(fund => fund.id) };
    const [vouchers, counts, resolved] = await Promise.all([
      readAllPettyCashRows("petty_cash_vouchers", z.object({ fund_id: directusId, paid_net_cash: Money }), {
        fields: "fund_id,paid_net_cash", sort: "id", filter: JSON.stringify({ fund_id, state: { _in: ["UNREPLENISHED","SUBMITTED"] } }),
      }, signal),
      readAllPettyCashRows("petty_cash_counts", Count, {
        fields: Object.keys(Count.shape).join(","), sort: "-decided_at,-id", filter: JSON.stringify({ fund_id, state: { _eq: "APPROVED" } }),
      }, signal),
      readAllPettyCashRows("petty_cash_count_resolutions", z.object({ count_id: directusId }), {
        fields: "count_id", sort: "count_id", filter: JSON.stringify({ fund_id }),
      }, signal),
    ]);
    const open = new Map<number, bigint>();
    for (const voucher of vouchers)
      open.set(voucher.fund_id, (open.get(voucher.fund_id) ?? 0n) + countCents(voucher.paid_net_cash));
    const resolutions = new Set(resolved.map(row => row.count_id));
    const latest = new Map<number, z.output<typeof Count>>();
    const pending = new Map<number, bigint>();
    for (const row of counts) {
      if (!latest.has(row.fund_id)) latest.set(row.fund_id, row);
      if (!resolutions.has(row.id)) pending.set(row.fund_id, (pending.get(row.fund_id) ?? 0n) + countCents(row.variance));
    }
    for (const fund of batch) {
      const count = latest.get(fund.id);
      positions.push({ fundId: fund.id, version: fund.version, theoreticalCash: countMoney(countCents(fund.imprest_amount) - (open.get(fund.id) ?? 0n)),
        activeDisbursableCash: countMoney(countCents(fund.expected_cash)), approvedUnpostedVariance: countMoney(pending.get(fund.id) ?? 0n),
        countId: count?.id ?? null, countDocNo: count?.doc_no ?? "", countedAt: count?.recorded_at ?? "",
        actualCashCounted: count ? countMoney(countCents(count.counted_cash)) : "" });
    }
  }
  return positions;
}
