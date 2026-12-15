export const money = (value: number) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value || 0);

export const moneyShort = (value: number) => {
  const amount = Math.abs(value || 0);
  const sign = value < 0 ? "\u2212" : "";
  if (amount >= 1_000_000) return `${sign}\u20B1${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `${sign}\u20B1${(amount / 1_000).toFixed(amount >= 100_000 ? 0 : 1)}k`;
  return `${sign}\u20B1${Math.round(amount)}`;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const formatDate = (value: string | null | undefined) => {
  if (!value) return "\u2014";
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return value;
  return `${day} ${MONTHS[month - 1]} ${year}`;
};

export const formatDateTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

export const percent = (value: number) => `${Number(value.toFixed(2))}%`;
export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

// Amount inputs keep up to 10 whole digits and 2 decimals while the user types,
// then render with US grouping on blur.
export function cleanAmount(value: string) {
  const plain = value.replace(/,/g, "").replace(/[^\d.]/g, "");
  if (!plain) return "";
  const [whole = "", ...fraction] = plain.split(".");
  return `${(whole || "0").slice(0, 10)}${fraction.length ? "." + fraction.join("").slice(0, 2) : ""}`;
}

export function cleanSignedAmount(value: string) {
  const negative = value.trimStart().startsWith("-");
  const cleaned = cleanAmount(value);
  if (!cleaned) return negative ? "-" : "";
  return negative ? "-" + cleaned : cleaned;
}

export function formatAmountInput(value: string) {
  const cleaned = cleanAmount(value);
  if (!cleaned) return "";
  const [whole, fraction = ""] = cleaned.split(".");
  return `${Number(whole || "0").toLocaleString("en-US")}.${(fraction + "00").slice(0, 2)}`;
}

export function formatSignedAmountInput(value: string) {
  const cleaned = cleanSignedAmount(value).replace(/\.$/, "");
  if (!cleaned || cleaned === "-") return "";
  const negative = cleaned.startsWith("-");
  const [whole, fraction = ""] = (negative ? cleaned.slice(1) : cleaned).split(".");
  const formatted = `${Number(whole || "0").toLocaleString("en-US")}.${(fraction + "00").slice(0, 2)}`;
  return negative ? "-" + formatted : formatted;
}

export function amountPayload(value: string) {
  const cleaned = cleanAmount(value).replace(/\.$/, "");
  return cleaned || null;
}

export const today = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return parts;
};

export const addDays = (value: string, days: number) => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export const daysBetween = (from: string, to: string) =>
  Math.round((new Date(`${to}T00:00:00Z`).valueOf() - new Date(`${from}T00:00:00Z`).valueOf()) / 86_400_000);

export const lastDayOfMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

export const nextCutoff = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  const last = lastDayOfMonth(year, month);
  if (day < 15) return `${year}-${String(month).padStart(2, "0")}-15`;
  if (day < last) return `${year}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}-15`;
};

export const nextMonthEnd = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  const last = lastDayOfMonth(year, month);
  if (day < last) return `${year}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const nextLast = lastDayOfMonth(nextYear, nextMonth);
  return `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(nextLast).padStart(2, "0")}`;
};

export const scheduleDates = (start: string, count: number, frequency: "cutoff" | "monthly") => {
  const dates: string[] = [];
  let cursor = start;
  for (let index = 0; index < count; index += 1) {
    cursor = frequency === "cutoff" ? nextCutoff(cursor) : nextMonthEnd(cursor);
    dates.push(cursor);
  }
  return dates;
};

export const cnDate = (value: string) => formatDate(value);
