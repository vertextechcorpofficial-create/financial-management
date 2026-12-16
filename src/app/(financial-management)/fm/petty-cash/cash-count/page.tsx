import { redirect } from "next/navigation";
import PettyCashCashCountModule from "@/modules/financial-management/petty-cash/cash-count/PettyCashCashCountModule";
import { pettyCashPageAccess } from "@/modules/financial-management/petty-cash/server/page-access";
import { PETTY_CASH_ROOT } from "@/modules/financial-management/petty-cash/types";

export default async function Page() {
  const access = await pettyCashPageAccess("cash-count");
  if (access.status === 401) redirect(`/login?next=${encodeURIComponent(`${PETTY_CASH_ROOT}/cash-count`)}`);
  if (access.status !== 200) redirect(PETTY_CASH_ROOT);
  return <PettyCashCashCountModule actorId={access.context.actorId} actorName={access.context.actorName} />;
}
