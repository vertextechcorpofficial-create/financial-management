// Shared draft totals + validation rules ported from the HTML prototype
// (draftTotals / draftProblems). Amounts are integer centavos.
// Copied from collection-entries (silo rule: no cross-route imports).

export const SHORT_REASONS = [
  "Bank charges deducted by customer / bank",
  "Customer deduction or dispute",
  "Partial payment by agreement",
  "CWT certificate not yet provided",
  "Rounding difference",
  "Other",
];

export const EXCESS_DISPOSITIONS = ["customer_credit", "refund_request", "other_income"];
export const SHORTAGE_TREATMENTS = ["open", "absorb"];

function sum(lines) {
  return (lines || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
}

function money(cents) {
  return (cents / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
}

export function draftTotals(draft) {
  const items = sum(draft.items);
  const credits = sum(draft.credits);
  const excess = draft.excess?.amount || 0;
  const shortage = draft.shortage?.amount || 0;
  const paid = (draft.payment?.amount || 0) + (draft.withholding?.amount || 0);
  const raw = paid - (items - credits);
  const due = items - credits + excess - shortage;
  return { items, credits, excess, shortage, due, paid, raw, diff: paid - due };
}

export function isCheckPayment(draft, context) {
  const methodName = (context?.paymentMethod?.method_name || "").toLowerCase();
  return Boolean(draft.payment?.bank || draft.payment?.checkDate) || methodName.includes("check");
}

export function draftCheckType(draft, businessDate) {
  if (!draft.payment?.checkDate) return "dated";
  return draft.payment.checkDate > (businessDate || "") ? "postdated" : "dated";
}

export function draftProblems(draft, context) {
  const p = [];
  const c = context.customer;
  const t = draftTotals(draft);
  if (!c) return ["No customer selected."];
  if (!t.items && !t.excess) p.push("Select at least one invoice or debit memo to settle.");

  const openMap = new Map((context.openItems || []).map((x) => [`${x.kind}:${x.id}`, x]));
  const heldByOthers = context.heldItems || new Set();
  const creditMap = new Map((context.credits || []).map((x) => [`${x.kind}:${x.id}`, x]));

  (draft.items || []).forEach((x) => {
    const key = `${x.kind}:${x.id}`;
    const item = openMap.get(key);
    if (heldByOthers.has(key)) {
      p.push(`${item?.label || x.id} is held by another draft.`);
      return;
    }
    if (!item) {
      p.push(`${x.id} is no longer open.`);
    } else if (x.amount > item.available + (item.penaltyOpen || 0)) {
      p.push(`${item.label}: applying more than its open ${money(item.available + (item.penaltyOpen || 0))}.`);
    } else if (c.fullPayment && x.amount < item.available + (item.penaltyOpen || 0)) {
      p.push(`${item.label}: ${c.name} is full-payment-only — apply the full ${money(item.available + (item.penaltyOpen || 0))}.`);
    }
  });

  const totalCreditsAvailable = (context.credits || []).reduce((s, x) => s + (x.available || 0), 0);
  if (t.credits > totalCreditsAvailable) p.push(`Only ${money(totalCreditsAvailable)} customer credit is available.`);
  const penaltyPortion = (draft.items || []).reduce((s, x) => {
    const item = openMap.get(`${x.kind}:${x.id}`);
    return s + Math.min(item?.penaltyOpen || 0, x.amount || 0);
  }, 0);
  if (penaltyPortion > (draft.payment?.amount || 0) + t.credits) {
    p.push("Penalties must be settled from cash or credit, not CWT.");
  }
  (draft.credits || []).forEach((x) => {
    const key = `${x.kind}:${x.id}`;
    const item = creditMap.get(key);
    if (!item) {
      p.push(`${x.id} is not an eligible credit.`);
    } else if (item.customerCode && c.code && item.customerCode !== c.code) {
      p.push(`Credit ${item.label} belongs to ${item.customerCode}, not ${c.code}.`);
    } else if (x.amount > item.available) {
      p.push(`${item.label}: applying more than its available ${money(item.available)}.`);
    }
  });

  if (t.credits && t.excess) p.push("Remove the overpayment line or the credits — they cannot be combined.");
  if (draft.excess && draft.excess.amount > 0 && !draft.excess.disposition) p.push("Choose what to do with the overpayment.");
  if (draft.shortage && draft.shortage.amount > 0) {
    if (!draft.shortage.reason) p.push("Select the reason for the shortage.");
    if (draft.shortage.reason === "Other" && !(draft.shortage.remarks || "").trim()) p.push("Explain the shortage in the remarks.");
    if (draft.shortage.treatment === "open" && c.fullPayment) {
      p.push(`${c.name} is full-payment-only — the shortage cannot stay open; absorb it or correct the payment.`);
    }
    if (draft.shortage.amount > t.items) p.push("Shortage is larger than the items selected.");
    if (t.credits && draft.shortage.treatment === "absorb") p.push("Remove credits before absorbing a shortage.");
  }
  if (draft.shortage && draft.excess) p.push("A payment cannot be both short and over.");
  if (t.diff !== 0) {
    p.push(
      t.diff > 0
        ? `Payment is ${money(t.diff)} more than the selected items — select more items or add an overpayment line.`
        : `Payment is ${money(-t.diff)} short of the selected items — reduce the amounts applied or correct the payment.`
    );
  }

  const methodName = (context.paymentMethod?.method_name || "").toLowerCase();
  const isCheck = isCheckPayment(draft, context);
  const isCash = !context.paymentMethod || methodName === "cash";
  const amount = draft.payment?.amount || 0;
  if (amount > 0 && !draft.payment?.methodId) p.push("Select a payment mode.");
  if (isCheck && amount > 0 && (!draft.payment?.reference || !draft.payment?.bank || !draft.payment?.checkDate)) {
    p.push("Check no., drawee bank and check date are required.");
  }
  if (!isCheck && !isCash && amount > 0 && !draft.payment?.reference) {
    p.push("Reference no. is required for this payment mode.");
  }
  if ((draft.withholding?.amount || 0) > 0 && !draft.withholding?.certificate) {
    p.push("BIR Form 2307 reference is required when CWT is entered.");
  }
  if (c.creditHold && isCheck) {
    p.push(`${c.name} is on credit hold — checks are not accepted.`);
  }
  if (t.raw > 0 && !draft.excess) p.push("Record the overpayment or select more items so it balances.");
  if (t.raw < 0 && !draft.shortage) p.push("Accept the short payment or adjust the amounts so it balances.");

  return [...new Set(p)];
}

export function deriveAdjustment(draft) {
  const t = draftTotals(draft);
  const hasExcess = Object.prototype.hasOwnProperty.call(draft, "excess");
  const hasShortage = Object.prototype.hasOwnProperty.call(draft, "shortage");
  const excess = hasExcess
    ? draft.excess && draft.excess.amount > 0 ? draft.excess : null
    : t.raw > 0 ? { amount: t.raw, disposition: null } : null;
  const shortage = hasShortage
    ? draft.shortage && draft.shortage.amount > 0 ? draft.shortage : null
    : t.raw < 0
      ? { amount: -t.raw, reason: null, remarks: "", treatment: "open" }
      : null;
  return { excess, shortage };
}

export function suggestedCwt(selectedItems, customer, rate) {
  if (!customer?.atc || rate == null) return 0;
  let total = 0;
  for (const item of selectedItems || []) {
    const gross = Number(item.gross || item.available || 0);
    const discount = Number(item.discount || 0);
    const available = Math.max(1, Number(item.available || 0));
    const base = Math.max(0, Math.round((gross - discount) * (item.amount || 0) / available));
    total += Math.round(base * rate / 100);
  }
  return total;
}
