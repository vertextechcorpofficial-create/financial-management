/** Date-only values are stored as YYYY-MM-DD; display them month-first like Bank Management V2. */
export function displayDate(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return value;
  return `${match[2]}/${match[3]}/${match[1]}`;
}
