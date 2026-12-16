import { redirect } from "next/navigation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bank Transfers was folded into Bank Management V2 Cash & Bank Transactions. */
export default function BankTransfersRedirectPage() {
  redirect("/fm/treasury/bank-management-v2/cash-bank-transactions");
}
