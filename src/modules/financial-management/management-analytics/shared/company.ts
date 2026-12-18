/** Canonical company selector value: "ALL" or the lower-case company code used by ma_company. */
export function normalizeCompanyCode(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed || trimmed.toUpperCase() === "ALL") return "ALL";
  return trimmed.toLowerCase();
}
