export interface AutoItem {
  id: number;
  date: string;
  reference: string;
  cents: number;
}

export interface AutoGroup {
  bank: number[];
  ledger: number[];
  pass: 1 | 2 | 3;
  bankToLedger: boolean;
}

export interface AutoCounts {
  pass1: number;
  pass2: number;
  bankToLedger: number;
  ledgerToBank: number;
}

export interface AutoResult {
  groups: AutoGroup[];
  counts: AutoCounts;
  ambiguousLines: number;
  deferredLines: number;
}

function referenceKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

function order(left: AutoItem, right: AutoItem): number {
  return left.date === right.date ? left.id - right.id : left.date < right.date ? -1 : 1;
}

function amountKey(item: AutoItem): string {
  return String(item.cents);
}

function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return value.toISOString().slice(0, 10);
}

function key(bank: boolean, id: number): string {
  return `${bank ? "B" : "L"}${id}`;
}

function index(items: Iterable<AutoItem>, reference: boolean): Map<string, AutoItem[]> {
  const result = new Map<string, AutoItem[]>();
  for (const item of items) {
    const ref = referenceKey(item.reference);
    if (reference && !ref) continue;
    const mapKey = reference ? `${amountKey(item)}|${ref}` : amountKey(item);
    if (!result.has(mapKey)) result.set(mapKey, []);
    result.get(mapKey)?.push(item);
  }
  for (const list of result.values()) list.sort(order);
  return result;
}

function lower(items: AutoItem[], date: string): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (items[middle].date < date) low = middle + 1;
    else high = middle;
  }
  return low;
}

function window(items: AutoItem[], date: string): AutoItem[] {
  return items.slice(lower(items, addDays(date, -7)), lower(items, addDays(date, 8)));
}

function keys(group: AutoGroup): Set<string> {
  const result = new Set<string>();
  for (const id of group.bank) result.add(key(true, id));
  for (const id of group.ledger) result.add(key(false, id));
  return result;
}

function accept(
  group: AutoGroup,
  result: AutoGroup[],
  bank: Map<number, AutoItem>,
  ledger: Map<number, AutoItem>
) {
  result.push(group);
  for (const id of group.bank) bank.delete(id);
  for (const id of group.ledger) ledger.delete(id);
}

class Exhausted extends Error {}

class Budget {
  private states = 0;
  private readonly deadline = Date.now() + 5000;
  constructor(private readonly limit = 2_000_000) {}

  step() {
    this.states += 1;
    if (this.states > this.limit || ((this.states & 255) === 0 && Date.now() > this.deadline)) {
      throw new Exhausted();
    }
  }
}

function search(
  pool: AutoItem[],
  start: number,
  target: number,
  sum: number,
  chosen: number[],
  solutions: number[][],
  budget: Budget
) {
  budget.step();
  if (solutions.length > 1) return;
  if (sum === target) {
    if (chosen.length >= 2) solutions.push([...chosen]);
    return;
  }
  if (sum > target || chosen.length === 5 || start === pool.length) return;
  let maximum = sum;
  for (let index = pool.length - 1, count = 0; index >= start && count < 5 - chosen.length; index -= 1, count += 1) {
    maximum += Math.abs(pool[index].cents);
  }
  if (maximum < target) return;
  for (let index = start; index < pool.length && solutions.length < 2; index += 1) {
    budget.step();
    const next = sum + Math.abs(pool[index].cents);
    if (next > target) break;
    chosen.push(pool[index].id);
    search(pool, index + 1, target, next, chosen, solutions, budget);
    chosen.pop();
  }
}

function direction(
  bankAnchor: boolean,
  bank: Map<number, AutoItem>,
  ledger: Map<number, AutoItem>,
  result: AutoGroup[],
  ambiguous: Set<string>,
  reserved: Set<string>,
  budget: Budget
) {
  const anchors = [...(bankAnchor ? bank : ledger).values()];
  const opposite = [...(bankAnchor ? ledger : bank).values()].sort(order);
  const proposals: AutoGroup[] = [];
  for (const anchor of anchors) {
    budget.step();
    const pool = window(opposite, anchor.date).filter(item =>
      Math.sign(item.cents) === Math.sign(anchor.cents)
      && Math.abs(item.cents) <= Math.abs(anchor.cents)
    );
    pool.sort((left, right) => Math.abs(left.cents) === Math.abs(right.cents) ? left.id - right.id : Math.abs(left.cents) - Math.abs(right.cents));
    const solutions: number[][] = [];
    search(pool, 0, Math.abs(anchor.cents), 0, [], solutions, budget);
    if (solutions.length > 1) {
      reserved.add(key(bankAnchor, anchor.id));
      ambiguous.add(key(bankAnchor, anchor.id));
      for (const item of pool) {
        reserved.add(key(!bankAnchor, item.id));
        ambiguous.add(key(!bankAnchor, item.id));
      }
    } else if (solutions.length === 1) {
      proposals.push(bankAnchor
        ? { bank: [anchor.id], ledger: solutions[0], pass: 3, bankToLedger: true }
        : { bank: solutions[0], ledger: [anchor.id], pass: 3, bankToLedger: false });
    }
  }
  const uses = new Map<string, number>();
  for (const group of proposals) {
    for (const itemKey of keys(group)) uses.set(itemKey, (uses.get(itemKey) ?? 0) + 1);
  }
  const accepted: AutoGroup[] = [];
  for (const group of proposals) {
    const groupKeys = keys(group);
    if ([...groupKeys].some(itemKey => (uses.get(itemKey) ?? 0) > 1 || reserved.has(itemKey))) {
      for (const itemKey of groupKeys) {
        ambiguous.add(itemKey);
        reserved.add(itemKey);
      }
    } else {
      accepted.push(group);
    }
  }
  for (const group of accepted) {
    if ([...keys(group)].some(itemKey => reserved.has(itemKey))) {
      for (const itemKey of keys(group)) ambiguous.add(itemKey);
    } else {
      accept(group, result, bank, ledger);
    }
  }
}

export function autoMatch(bankInput: AutoItem[], ledgerInput: AutoItem[]): AutoResult {
  const bank = new Map<number, AutoItem>();
  const ledger = new Map<number, AutoItem>();
  for (const item of [...bankInput].sort(order)) bank.set(item.id, item);
  for (const item of [...ledgerInput].sort(order)) ledger.set(item.id, item);

  const result: AutoGroup[] = [];
  const ambiguous = new Set<string>();
  let bIndex = index(bank.values(), true);
  let lIndex = index(ledger.values(), true);
  for (const item of [...bank.values()]) {
    const ref = referenceKey(item.reference);
    if (!ref) continue;
    const mapKey = `${amountKey(item)}|${ref}`;
    const bankItems = bIndex.get(mapKey) ?? [];
    const ledgerItems = lIndex.get(mapKey) ?? [];
    if (bankItems.length === 1 && ledgerItems.length === 1) {
      accept({ bank: [item.id], ledger: [ledgerItems[0].id], pass: 1, bankToLedger: true }, result, bank, ledger);
    } else if (ledgerItems.length > 0) {
      for (const bankItem of bankItems) ambiguous.add(key(true, bankItem.id));
      for (const ledgerItem of ledgerItems) ambiguous.add(key(false, ledgerItem.id));
    }
  }

  bIndex = index(bank.values(), false);
  lIndex = index(ledger.values(), false);
  const pairs: AutoGroup[] = [];
  for (const item of bank.values()) {
    const candidates = window(lIndex.get(amountKey(item)) ?? [], item.date);
    if (candidates.length === 1) {
      const ledgerItem = candidates[0];
      const reverse = window(bIndex.get(amountKey(ledgerItem)) ?? [], ledgerItem.date);
      if (reverse.length === 1) pairs.push({ bank: [item.id], ledger: [ledgerItem.id], pass: 2, bankToLedger: true });
      else {
        ambiguous.add(key(true, item.id));
        ambiguous.add(key(false, ledgerItem.id));
      }
    } else if (candidates.length > 1) {
      ambiguous.add(key(true, item.id));
    }
  }
  for (const item of ledger.values()) {
    if (window(bIndex.get(amountKey(item)) ?? [], item.date).length > 1) ambiguous.add(key(false, item.id));
  }
  for (const pair of pairs) accept(pair, result, bank, ledger);

  const remaining = new Set<string>();
  for (const id of bank.keys()) remaining.add(key(true, id));
  for (const id of ledger.keys()) remaining.add(key(false, id));
  let deferred = false;
  const budget = new Budget();
  const reserved = new Set<string>();
  try {
    direction(true, bank, ledger, result, ambiguous, reserved, budget);
    direction(false, bank, ledger, result, ambiguous, reserved, budget);
  } catch (error) {
    if (!(error instanceof Exhausted)) throw error;
    deferred = true;
    for (let index = result.length - 1; index >= 0; index -= 1) {
      if (result[index].pass === 3) result.splice(index, 1);
    }
  }
  const accepted = new Set<string>();
  for (const group of result) {
    for (const id of group.bank) accepted.add(key(true, id));
    for (const id of group.ledger) accepted.add(key(false, id));
  }
  for (const itemKey of accepted) ambiguous.delete(itemKey);
  if (deferred) {
    for (const itemKey of remaining) ambiguous.delete(itemKey);
  }
  const counts: AutoCounts = { pass1: 0, pass2: 0, bankToLedger: 0, ledgerToBank: 0 };
  for (const group of result) {
    if (group.pass === 1) counts.pass1 += 1;
    else if (group.pass === 2) counts.pass2 += 1;
    else if (group.bankToLedger) counts.bankToLedger += 1;
    else counts.ledgerToBank += 1;
  }
  return {
    groups: result,
    counts,
    ambiguousLines: ambiguous.size,
    deferredLines: deferred ? remaining.size : 0
  };
}
