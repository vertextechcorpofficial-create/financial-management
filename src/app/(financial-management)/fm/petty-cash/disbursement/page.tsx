import { redirect } from "next/navigation";
import PettyCashDisbursementModule from "@/modules/financial-management/petty-cash/disbursement/PettyCashDisbursementModule";
import { pettyCashPageAccess } from "@/modules/financial-management/petty-cash/server/page-access";
import { PETTY_CASH_ROOT } from "@/modules/financial-management/petty-cash/types";

export default async function Page() {
  const access = await pettyCashPageAccess("disbursement");
  if (access.status === 401) redirect(`/login?next=${encodeURIComponent(`${PETTY_CASH_ROOT}/disbursement`)}`);
  if (access.status !== 200) redirect(PETTY_CASH_ROOT);
  return <PettyCashDisbursementModule />;
}
