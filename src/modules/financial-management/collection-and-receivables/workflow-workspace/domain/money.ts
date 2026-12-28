export function requireValue(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}
export function cents(value: number, label = "Amount"): number {
  requireValue(
    Number.isSafeInteger(value) && value >= 0,
    `${label} must be nonnegative whole centavos within the safe range.`,
  );
  return value;
}
export function sum(values: number[]): number {
  const value = values.reduce((total, n) => total + n, 0);
  requireValue(
    Number.isSafeInteger(value),
    "Monetary total exceeds the safe integer range.",
  );
  return value;
}
export function ratio(
  amount: number,
  numerator: number,
  denominator: number,
): number {
  cents(amount);
  requireValue(
    Number.isSafeInteger(numerator) &&
      numerator >= 0 &&
      Number.isSafeInteger(denominator) &&
      denominator > 0,
    "Invalid ratio.",
  );
  const value =
    (BigInt(amount) * BigInt(numerator) + BigInt(Math.floor(denominator / 2))) /
    BigInt(denominator);
  return cents(Number(value));
}
export function parseMoney(text: string): number {
  requireValue(
    /^\d+(\.\d{1,2})?$/.test(text.trim()),
    "Enter a nonnegative amount with at most two decimal places.",
  );
  const [whole, fraction = ""] = text.trim().split(".");
  return cents(Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))));
}
export const money = (amount: number) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(
    amount / 100,
  );
export function dateValue(date: string): number {
  requireValue(
    /^\d{4}-\d{2}-\d{2}$/.test(date),
    "A valid YYYY-MM-DD date is required.",
  );
  const value = Date.parse(`${date}T00:00:00Z`);
  requireValue(
    Number.isFinite(value) &&
      new Date(value).toISOString().slice(0, 10) === date,
    "Invalid calendar date.",
  );
  return value;
}
export const addDays = (date: string, count: number) =>
  new Date(dateValue(date) + count * 86400000).toISOString().slice(0, 10);
export const daysBetween = (later: string, earlier: string) =>
  Math.round((dateValue(later) - dateValue(earlier)) / 86400000);
export function addMonths(date: string, months: number): string {
  dateValue(date);
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}
export const monthEnd = (month: string) =>
  addDays(addMonths(`${month}-01`, 1), -1);
