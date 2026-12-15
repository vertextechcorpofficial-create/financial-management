import { balance, centavos, fiscalDates, type Entry, type Line } from "./ledger";
import { activeEntries, assertFutureBalances, validPostingDate } from "./financial-engine.mjs";
import { rateEffectiveOn, type RatePolicy } from "./rates";
import { LedgerValidationError } from "./validation-error";

export type Trade = {
  type: "buy" | "sell" | "gift"; date: string; sym: string; acctType: "Taxable" | "PERA";
  account: string; qty: number; price: number; fees?: number; memo: string; picks?: { lotId: string; qty: number }[];
  method?: "fifo" | "specific"; feeBreakdown?: { comm: number; vat: number; pse: number; sccp: number }; source?: string;
};
type Security = { sym: string; cls: string; taxClass: string; inactive?: boolean; active?: boolean; account?: string };
type Lot = { id: string; sym: string; acctType: string; date: string; qty: number;
  openQty: number; cost: number; seq: number; txnId: string; openCost?: number; reversed?: boolean };
const investments: Record<string, string> = { dom: "1100", intl: "1110", fi: "1120", cash: "1130", alt: "1140" };
export function lotsAtDate<T extends Lot>(lots: readonly T[], entries: readonly Entry[], date: string) {
  const result = lots.filter(lot => lot.date <= date).map(lot => ({ ...lot, openQty: lot.qty, openCost: lot.cost }));
  const byId = new Map(result.map(lot => [lot.id, lot]));
  const sourceById = new Map(entries.map(entry => [entry.id, entry]));
  for (const entry of [...entries].filter(row => row.date <= date).sort((a, b) => a.date.localeCompare(b.date) || a.no - b.no)) {
    const reversing = entry.type === "reversal";
    const source = reversing ? sourceById.get(String(entry.data.reverses)) : entry;
    if (!source) continue;
    const sign = reversing ? 1 : -1;
    if (source.type === "buy" && typeof source.data.lotId === "string") {
      const lot = byId.get(source.data.lotId);
      if (lot && reversing) { lot.openQty = 0; lot.openCost = 0; }
    }
    if (!Array.isArray(source.data.consumed)) continue;
    for (const item of source.data.consumed) {
      const lot = byId.get(String(item.lotId));
      if (!lot || !Number.isFinite(Number(item.qty))) continue;
      lot.openQty = Math.max(0, lot.openQty + sign * Number(item.qty));
      if (Number.isFinite(Number(item.cost))) lot.openCost = Math.max(0, (lot.openCost ?? 0) + sign * Number(item.cost));
    }
  }
  return result;
}
const units = (qty: number) => {
  const scaled = Math.round(qty * 1e6);
  if (!Number.isSafeInteger(scaled) || scaled < 0 || scaled / 1e6 !== qty) throw new LedgerValidationError("Enter units with up to six decimal places.");
  return scaled;
};

export function cgtBalance(entries: readonly Entry[], from: string, to: string, rate: number, through = "9999-12-31") {
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new LedgerValidationError("Invalid capital gains tax rate.");
  const sales = activeEntries(entries, through).filter(row => row.type === "sell" && row.data.taxClass === "unlisted" &&
    row.data.acctType === "Taxable" && row.date >= from && row.date <= to);
  const gain = sales.reduce((sum, row) => sum + centavos(Number(row.data.gain)), 0);
  const booked = centavos(balance(entries.filter(row => row.data.cgtFiscalStart === from && row.type !== "closing" && !row.data.periodClose), "5320", undefined, through));
  return { gain, booked, due: centavos(Math.max(0, gain / 100) * rate / 100) };
}

export function tradingFees(gross: number, taxClass: string, policy: { brokerRate: number; brokerMin: number; vatRate: number; pseFee: number; sccpFee: number; rateHistory?: RatePolicy["rateHistory"] }, date?: string) {
  if (taxClass !== "listed") return { comm: 0, vat: 0, pse: 0, sccp: 0, total: 0 };
  if (![policy.brokerRate, policy.brokerMin, policy.vatRate, policy.pseFee, policy.sccpFee].every(value => Number.isFinite(value) && value >= 0)) {
    throw new LedgerValidationError("Invalid trading fee policy.");
  }
  const comm = centavos(Math.max(policy.brokerMin, gross * policy.brokerRate / 100));
  const vat = centavos(comm / 100 * (date ? rateEffectiveOn(policy, "vatRate", date) : policy.vatRate) / 100);
  const pse = centavos(gross * (date ? rateEffectiveOn(policy, "pseFee", date) : policy.pseFee) / 100);
  const sccp = centavos(gross * (date ? rateEffectiveOn(policy, "sccpFee", date) : policy.sccpFee) / 100);
  return { comm: comm / 100, vat: vat / 100, pse: pse / 100, sccp: sccp / 100, total: (comm + vat + pse + sccp) / 100 };
}

export function buildTrade(entries: readonly Entry[], closed: readonly string[], securities: Record<string, Security>,
  lots: readonly Lot[], trade: Trade, id: string, policy: { sttRate: number; sttRateOld: number; fyStart: number; cgtUnlisted: number;
    brokerRate?: number; brokerMin?: number; vatRate?: number; pseFee?: number; sccpFee?: number; rateHistory?: RatePolicy["rateHistory"] }) {
  const { date, type, sym, acctType, account, qty, price, memo } = trade;
  if (!validPostingDate(date) || !["buy", "sell", "gift"].includes(type) || typeof memo !== "string") throw new LedgerValidationError("Enter a valid trade date and description.");
  if (closed.includes(date.slice(0, 7))) throw new LedgerValidationError("This month is closed.");
  const security = Object.hasOwn(securities, sym) ? securities[sym] : undefined;
  if (!security || security.inactive || security.active === false || security.sym !== sym || !["1100", "1110", "1120", "1130", "1140"].includes(security.account ?? investments[security.cls])) throw new LedgerValidationError("Select an active security with a valid investment account mapping.");
  if (!["listed", "fund", "govsec", "unlisted"].includes(security.taxClass)) throw new LedgerValidationError("Select a security with a known tax class.");
  if (type === "gift" && security.taxClass !== "listed") throw new LedgerValidationError("Only listed securities may be donated through this workflow.");
  if (!["1000", "1010", "1020"].includes(account) || !["Taxable", "PERA"].includes(acctType)) throw new LedgerValidationError("Select an account.");
  if (security.taxClass === "unlisted" && acctType !== "Taxable") throw new LedgerValidationError("Select a taxable account for unlisted shares.");
  const requested = units(qty);
  if (!requested || !Number.isFinite(price) || price <= 0 || qty * price > 1e12) throw new LedgerValidationError("Enter a valid quantity, price, and trading cost.");
  const gross = centavos(qty * price);
  if (!gross) throw new LedgerValidationError("Enter a trade worth at least one centavo.");
  const feeBreakdown = trade.feeBreakdown ?? (trade.fees === undefined ? tradingFees(gross / 100, security.taxClass, policy as Parameters<typeof tradingFees>[2], date) : null);
  if (feeBreakdown && ![feeBreakdown.comm, feeBreakdown.vat, feeBreakdown.pse, feeBreakdown.sccp].every(value => Number.isFinite(value) && value >= 0 && centavos(value) / 100 === value)) {
    throw new LedgerValidationError("Trading costs must be nonnegative amounts in centavos.");
  }
  const feeTotal = feeBreakdown ? [feeBreakdown.comm, feeBreakdown.vat, feeBreakdown.pse, feeBreakdown.sccp].reduce((sum, value) => sum + centavos(value), 0) / 100 : trade.fees!;
  const fees = trade.fees ?? feeTotal;
  if (!Number.isFinite(fees) || fees < 0 || fees > 1e12 || centavos(fees) / 100 !== fees || (feeBreakdown && centavos(fees) !== centavos(feeTotal))) throw new LedgerValidationError("Trading costs must equal the four fee components in centavos.");
  if (trade.method !== undefined && !["fifo", "specific"].includes(trade.method)) throw new LedgerValidationError("Choose FIFO or specific identification.");
  if (trade.method === "specific" && !trade.picks?.length) throw new LedgerValidationError("Select lots covering exactly the requested units.");
  if (trade.method === "fifo" && trade.picks?.length) throw new LedgerValidationError("Choose specific identification to select lots.");
  const charge = centavos(fees);
  const acct = security.account ?? investments[security.cls];
  const no = entries.reduce((max, row) => Math.max(max, row.no), 0) + 1;
  const nextLots = lots.map(lot => ({ ...lot }));
  const lines: Line[] = [];
  const add = (code: string, debit: number, credit: number, tag = "") => {
    if (debit || credit) lines.push({ acct: code, dr: debit / 100, cr: credit / 100, tag });
  };
  const data: Record<string, unknown> = { sym, acctType, qty, price, gross: gross / 100, fees, feeBreakdown,
    source: trade.source ?? "", taxClass: security.taxClass };
  if (type === "buy") {
    const cost = gross + charge;
    if (cost > centavos(balance(entries, account, undefined, date))) throw new LedgerValidationError("Payment exceeds the cash account balance.");
    add(acct, cost, 0, sym);
    add(account, 0, cost);
    nextLots.push({ id, sym, acctType, date, qty, openQty: qty, cost: cost / 100, openCost: cost / 100, seq: no, txnId: id });
    data.lotId = id;
  } else {
    const liveOnDate = activeEntries(entries, date);
    const availableOnDate = (lot: Lot) => {
      const used = liveOnDate.reduce((sum, entry) => sum + (Array.isArray(entry.data.consumed) ? entry.data.consumed
        .filter(use => use.lotId === lot.id).reduce((subtotal, use) => subtotal + units(use.qty), 0) : 0), 0);
      return Math.min(units(lot.openQty), Math.max(0, units(lot.qty) - used));
    };
    const eligible = nextLots.filter(lot => !lot.reversed && lot.sym === sym && lot.acctType === acctType && lot.date <= date && lot.openQty > 0)
      .filter(lot => availableOnDate(lot) > 0)
      .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq || a.id.localeCompare(b.id));
    let left = requested, cost = 0;
    const consumed: { lotId: string; qty: number; cost: number }[] = [];
    const seen = new Set<string>();
    const take = (lot: Lot, amount: number) => {
      const open = units(lot.openQty);
      const available = availableOnDate(lot);
      if (amount > available) throw new LedgerValidationError(`Only ${available / 1e6} units remain in the selected lot for ${date}.`);
      if (amount < 1 || amount > left || seen.has(lot.id)) throw new LedgerValidationError("Select each lot once with positive units, within the requested quantity.");
      seen.add(lot.id);
      const oldCost = centavos(lot.openCost ?? lot.cost * lot.openQty / lot.qty);
      if (oldCost < 0) throw new LedgerValidationError("The lot has an invalid cost basis.");
      const newCost = amount === open ? 0 : Math.round(oldCost * ((open - amount) / open));
      const used = oldCost - newCost;
      lot.openQty = (open - amount) / 1e6;
      lot.openCost = newCost / 100;
      cost += used;
      left -= amount;
      consumed.push({ lotId: lot.id, qty: amount / 1e6, cost: used / 100 });
    };
    if (trade.picks?.length) {
      for (const pick of trade.picks) {
        const lot = eligible.find(row => row.id === pick.lotId);
        if (!lot) throw new LedgerValidationError("Choose an available lot in the selected security and account on the posting date.");
        take(lot, units(pick.qty));
      }
    } else {
      for (const lot of eligible) {
        if (!left) break;
        take(lot, Math.min(left, availableOnDate(lot)));
      }
    }
    if (left) throw new LedgerValidationError("Selected lots must cover exactly the requested units.");
    if (cost > centavos(balance(entries, acct, sym, date))) throw new LedgerValidationError("The selected lot cost does not match available ledger cost.");
    if (type === "gift") {
      if (acctType !== "Taxable") throw new LedgerValidationError("Only taxable-account securities can be gifted here.");
      add(acct, 0, cost, sym);
      add("4110", Math.max(0, cost - gross), Math.max(0, gross - cost), sym);
      return { entry: { id, no, date, type: "donation", memo, lines, data: { ...data, consumed } },
        lots: nextLots, gift: { fairValue: gross / 100, cost: cost / 100 } };
    }
    const rate = rateEffectiveOn(policy, "sttRate", date);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new LedgerValidationError("Invalid stock transaction tax policy.");
    const stt = acctType === "Taxable" && security.taxClass === "listed" ? centavos(gross / 100 * rate / 100) : 0;
    const proceeds = gross - charge - stt;
    if (proceeds < 0) throw new LedgerValidationError("Trading costs and tax exceed the sale proceeds.");
    const gain = gross - charge - cost;
    add(account, proceeds, 0);
    add("5310", stt, 0);
    add(acct, 0, cost, sym);
    add("4100", Math.max(0, -gain), Math.max(0, gain));
    if (security.taxClass === "unlisted") {
      const fy = fiscalDates(date, policy.fyStart);
      const cgtRate = rateEffectiveOn(policy, "cgtUnlisted", date);
      const previous = cgtBalance(entries, fy.from, date, cgtRate, date);
      const cgt = Math.max(0, centavos(Math.max(0, (previous.gain + gain) / 100) * cgtRate / 100) - previous.booked);
      const due = new Date(`${date}T00:00:00Z`);
      due.setUTCDate(due.getUTCDate() + 30);
      add("5320", cgt, 0, id);
      add("2200", 0, cgt, id);
      Object.assign(data, { cgtFiscalStart: fy.from, cgt: cgt / 100, taxForm: "1707", taxDue: due.toISOString().slice(0, 10), cgtRate, rateEffectiveDate: date });
    }
    Object.assign(data, { consumed, stt: stt / 100, gain: gain / 100, method: trade.picks?.length ? "specific" : "fifo" });
  }
  const entry: Entry = { id, no, date, type, memo: memo.trim() || `${type === "buy" ? "Purchase" : "Sale"} · ${sym}`, lines, data };
  assertFutureBalances(entries, entry);
  return { entry, lots: nextLots };
}
