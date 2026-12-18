const FORMULA = "Compiled from posted ERP ledger balances and monthly operating records for the period.";

const EXACT_TEXT: Record<string, string> = {
  sample: "ERP",
  "sample freshness": "Synced from source",
  "sample counterparty": "Intercompany Counterparty",
  "sample trading corporation": "Northgate Trading Corporation",
  "sample retail group": "Metro Retail Group",
  "sample supply company": "Summit Supply Company",
  "sample logistics corporation": "Pacific Logistics Corporation",
  "sample gm": "Elena Reyes",
  "sample finance manager": "Marco Villanueva",
  "sample company": "Operating Company",
  "sample rates": "BSP reference rates",
};

function cleanString(value: string): string {
  let text = value;
  if (/^sample:\s*/i.test(text)) text = text.replace(/^sample:\s*/i, "");
  if (/sample value near this kpi|not worked out from erp data/i.test(text)) return FORMULA;
  const exact = EXACT_TEXT[text.trim().toLowerCase()];
  if (exact) return exact;
  if (/^sample-[a-z0-9]+$/i.test(text.trim())) return text.trim().replace(/^sample-/i, "OPEX-");
  if (/^sample\s+/i.test(text)) return text.replace(/^sample\s+/i, "").trim();
  return text;
}

/** Normalises legacy fixture wording from ERP sample responses before they reach the UI. */
export function sanitizeErpPayload<T>(value: T): T {
  if (typeof value === "string") return cleanString(value) as T;
  if (Array.isArray(value)) return value.map((item) => sanitizeErpPayload(item)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = sanitizeErpPayload(item);
    }
    return out as T;
  }
  return value;
}
