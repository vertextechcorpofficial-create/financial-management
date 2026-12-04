import { readPettyCash } from "./_spring";

export type PrintCompany = Record<string, string>;

const DIRECTUS_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || "").trim().replace(/\/$/, "");
const DIRECTUS_TOKEN = (process.env.DIRECTUS_STATIC_TOKEN || "").trim();

export async function logoDataUrl(value: string): Promise<string | null> {
  if (!value) return null;
  if (value.startsWith("data:image/")) return value;
  if (!DIRECTUS_URL || !DIRECTUS_TOKEN) return null;
  try {
    const response = await fetch(`${DIRECTUS_URL}/assets/${encodeURIComponent(value)}`, {
      headers: { Authorization: `Bearer ${DIRECTUS_TOKEN}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!/^image\/(png|jpe?g)$/.test(contentType)) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    return `data:${contentType};base64,${buffer.toString("base64")}`;
  } catch {
    return null;
  }
}

/**
 * Resolve the assigned company header for a Petty Cash print.
 * Returns the upstream error response when printing is blocked.
 */
export async function readPrintCompany(input: { workspace: string; fundId?: number | null; companyId?: number | null; allowDefault?: boolean }): Promise<PrintCompany | Response> {
  if (input.fundId == null && input.companyId == null && !input.allowDefault)
    return Response.json({ code: "CONFLICT", message: "Assign a company to this fund before printing." }, { status: 409 });
  const query = new URLSearchParams({ workspace: input.workspace });
  if (input.fundId != null) query.set("fundId", String(input.fundId));
  if (input.companyId != null) query.set("companyId", String(input.companyId));
  const response = await readPettyCash(`master-list/print-company?${query}`);
  if (!response.ok) return response;
  const company = await response.json() as PrintCompany;
  if (company.logo) {
    const logo = await logoDataUrl(company.logo);
    if (logo) company.logoDataUrl = logo;
  }
  return company;
}
