// Trusted shared company helper (Rule 2 exception, documented decision): stays in the Petty
// Cash API folder — do not promote app-wide; workspace routes may import this file.
import { pettyCashCompany } from "@/modules/financial-management/petty-cash/server/company-identity";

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
 * Print callers authorize and load the report or source document before resolving its header.
 */
export async function readPrintCompany(input: { fundId?: number | null; companyId?: number | null; allowDefault?: boolean }): Promise<PrintCompany | Response> {
  try {
    const { company, message } = await pettyCashCompany(input);
    if (!company) return Response.json({ code: "CONFLICT", message }, { status: 409, headers: { "Cache-Control": "no-store" } });
    if (company.logo) {
      const logo = await logoDataUrl(company.logo);
      if (logo) company.logoDataUrl = logo;
    }
    return company;
  } catch {
    return Response.json({ code: "FOUNDATION_UNAVAILABLE", message: "The company print details are temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
