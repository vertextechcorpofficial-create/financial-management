import { NextRequest, NextResponse } from "next/server";
import { withDirectusPettyCashAccess } from "../../../../_directus-access";
import { readPrintCompany } from "../../../../_company";
import { voucherPdf } from "../../../_print";
import { voucherPrintRecord } from "@/modules/financial-management/petty-cash/server/voucher-reads";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) return NextResponse.json({ message: "Invalid voucher reference." }, { status: 400 });
  return withDirectusPettyCashAccess(request, "disbursement", async ({ activePersonnel }) => {
    if (!activePersonnel) return NextResponse.json({ message: "Active personnel status is required." }, { status: 403 });
    const data = await voucherPrintRecord(id, request.signal);
    if (!data) return NextResponse.json({ message: "Voucher draft not found." }, { status: 404 });
    const company = await readPrintCompany({ fundId: data.voucher.fundId });
    if (company instanceof Response) return company;
    const name = data.voucher.docNo.replace(/[^a-zA-Z0-9_-]/g, "_");
    return new NextResponse(Buffer.from(voucherPdf({ ...data, company })), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  });
}
