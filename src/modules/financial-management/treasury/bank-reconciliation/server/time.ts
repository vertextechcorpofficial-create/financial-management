/** Directus stores `datetime` values as literal wall-clock time, so write Manila local time. */
export function manilaNow(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}:${value("second")}`;
}

export function parseManilaTimestamp(value: string): number {
  const normalized = value.trim().replace(" ", "T");
  if (!normalized) return Number.NaN;
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(normalized)) return Date.parse(normalized);
  return Date.parse(`${normalized}+08:00`);
}
