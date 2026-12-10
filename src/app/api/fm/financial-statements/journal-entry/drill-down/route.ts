import { NextRequest, NextResponse } from "next/server";
import { pettyCashJournalSource } from "@/modules/financial-management/petty-cash/reports/server/journal-source";
import { readPettyCashSession } from "@/modules/financial-management/petty-cash/server/session";
import { proxySpring, refreshedAccessToken } from "../../adjusting-journal-entries/_spring";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const jeNo = request.nextUrl.searchParams.get("jeNo");
  if (!jeNo || jeNo.length > 255) return NextResponse.json({ message: "A valid journal number is required." }, { status: 400 });
  const upstream = await proxySpring(`/api/journal-entry/drill-down?${new URLSearchParams({ jeNo })}`);
  if (!upstream.ok) return upstream;
  const detail = await upstream.clone().json().catch(() => null);
  if (detail?.sourceDocument?.systemModule !== "PETTY_CASH" && detail?.sourceDocument?.type !== "Petty Cash") return upstream;
  const headers = new Headers(upstream.headers);
  headers.delete("Content-Length");
  try {
    const session = await readPettyCashSession(request.signal, refreshedAccessToken(upstream));
    if (session.setCookies.length) {
      headers.delete("Set-Cookie");
      for (const cookie of session.setCookies) headers.append("Set-Cookie", cookie);
    }
    if (session.status === 401) return NextResponse.json({ message: "Your session expired. Please sign in again." }, { status: 401, headers });
    if (session.status === 503) throw new Error("Petty Cash session verification is unavailable.");
    const reference = detail.sourceDocument.reference ?? null;
    const source = await pettyCashJournalSource(jeNo, session.actorId, reference, request.signal)
      ?? { type: "Petty Cash", id: null, reference, pettyCashFundId: null, state: "MISSING", message: "The linked Petty Cash fund could not be found." };
    return NextResponse.json({ ...detail, sourceDocument: source, referenceLink: `Petty Cash Fund: ${source.reference}` }, { headers });
  } catch {
    return NextResponse.json({ message: "Unable to resolve the journal source. Please retry." }, { status: 503, headers });
  }
}
