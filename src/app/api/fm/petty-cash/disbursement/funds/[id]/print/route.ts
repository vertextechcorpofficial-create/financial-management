import { NextRequest, NextResponse } from "next/server";
import { withDirectusPettyCashAccess } from "../../../../_directus-access";
import { readPrintCompany } from "../../../../_company";
import { voucherListPdf } from "../../../_print";
import { openVoucherPrintList } from "@/modules/financial-management/petty-cash/server/voucher-reads";
import { reportNow } from "@/modules/financial-management/petty-cash/server/report-filters";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return NextResponse.json({ message: "Invalid fund reference." }, { status: 400 });
  return withDirectusPettyCashAccess(request, "disbursement", async ({ activePersonnel, context }) => {
    if (!activePersonnel) return NextResponse.json({ message: "Active personnel status is required." }, { status: 403 });
    const data = await openVoucherPrintList(Number(id), request.signal);
    if (!data) return NextResponse.json({ message: "Active fund not found." }, { status: 404 });
    const company = await readPrintCompany({ fundId: Number(id) });
    if (company instanceof Response) return company;
    const name = data.fund.docNo.replace(/[^a-zA-Z0-9_-]/g, "_");
    return new NextResponse(Buffer.from(voucherListPdf({ ...data, company, asOf: reportNow().slice(0, 10), preparedBy: context.actorName })), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}-voucher-list.pdf"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  });
}
