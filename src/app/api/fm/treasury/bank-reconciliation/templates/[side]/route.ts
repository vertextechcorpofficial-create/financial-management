import { NextResponse } from "next/server";
import { referenceResponse, requireWorkspace } from "@/app/api/fm/treasury/bank-reconciliation/_references";
import { buildTransactionTemplate } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/services/transactionExcel";
import { IMPORT_LAYOUTS, type TransactionSide } from "@/modules/financial-management/treasury/bank-reconciliation/reconcile/transaction-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ side: string }> }) {
  const { side } = await params;
  if (side !== "BANK" && side !== "LEDGER") {
    return NextResponse.json({ message: "Unknown template side." }, { status: 404 });
  }
  const access = await referenceResponse(async (context) => {
    requireWorkspace(context, "reconcile");
    return null;
  });
  if (!access.ok) return access;

  let response: NextResponse;
  try {
    response = new NextResponse(await buildTransactionTemplate(side as TransactionSide), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${IMPORT_LAYOUTS[side].filename}"`
      }
    });
  } catch {
    response = NextResponse.json({ message: "Unable to generate the template. Please retry." }, { status: 503 });
  }
  response.headers.set("Cache-Control", "no-store");
  for (const cookie of access.headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
  return response;
}
