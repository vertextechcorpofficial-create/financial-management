import { NextRequest, NextResponse } from "next/server";
import { loadEntryPrint } from "../../_print-data";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import {
  parseIdParam,
  reversalPreview,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { act } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; action: string }> };

const ACTIONS = new Set(["submit", "reject", "reject-final", "withdraw", "revise", "cancel", "retry"]);
const AUTO_PRINT_SCRIPT =
  '<script>window.addEventListener("load",function(){window.setTimeout(function(){window.print();},250);},{once:true});</script>';

export async function GET(request: NextRequest, { params }: Context) {
  const { id, action } = await params;
  if (action !== "reversal-preview" && action !== "print")
    return NextResponse.json({ message: "Not found" }, { status: 404 });
  if (action === "reversal-preview") {
    try {
      await requireAjeAccess();
      return NextResponse.json(await reversalPreview(parseIdParam(id)));
    } catch (error) {
      return ajeErrorResponse(error);
    }
  }
  if (action === "print" && request.nextUrl.searchParams.get("format") === "pdf") {
    return (await import("../../_print")).ajePdfResponse({ id });
  }
  try {
    const { entryHtml } = await import("../../_print");
    const { entry, actor, generatedAt } = await loadEntryPrint(id);
    const html = entryHtml(entry, actor, generatedAt);
    const hasAutoPrint = /<script\b[^>]*>[\s\S]*?\bwindow\.print\s*\(/i.test(html);
    const printableHtml = hasAutoPrint
      ? html
      : html.replace(/<\/body\s*>/i, `${AUTO_PRINT_SCRIPT}</body>`);
    return new NextResponse(printableHtml, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": "inline",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return ajeErrorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  const { id, action } = await params;
  if (!ACTIONS.has(action)) return NextResponse.json({ message: "Not found" }, { status: 404 });
  try {
    const actor = await requireAjeAccess();
    const body = await request.json().catch(() => null);
    return NextResponse.json(await act(actor, parseIdParam(id), action, body ?? {}));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
