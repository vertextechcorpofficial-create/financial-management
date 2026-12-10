import { getSavingsDepositReceipt } from "../../../../../../../../modules/financial-management/cooperative/transactions/members/server/savings-deposits";
import { cooperativeReceiptPdf } from "../../../../_receipt-pdf";
import { withLoans } from "../../../../loans/_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withLoans(async () => {
    const receipt = await getSavingsDepositReceipt(Number((await params).id));
    return cooperativeReceiptPdf({
      orNo: receipt.orNo,
      memberName: receipt.memberName,
      memberNo: receipt.employeeNo,
      referenceLabel: "Reference",
      reference: receipt.reference || receipt.employeeNo,
      receiptDate: receipt.receiptDate,
      postingDate: receipt.businessDate,
      journalNo: receipt.journalNo,
      channel: "Over the counter",
      receivedBy: receipt.cashier,
      particulars: [{ label: "Savings deposit", amount: receipt.amount }],
      total: receipt.amount,
    });
  }, "transactions");
}
