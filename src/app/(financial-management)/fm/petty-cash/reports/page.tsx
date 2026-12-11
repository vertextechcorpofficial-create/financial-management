import { redirect } from "next/navigation";
import PettyCashReportsModule from "@/modules/financial-management/petty-cash/reports/PettyCashReportsModule";
import { pettyCashPageAccess } from "@/modules/financial-management/petty-cash/server/page-access";
import { PETTY_CASH_ROOT } from "@/modules/financial-management/petty-cash/types";

export default async function Page() {
  const access = await pettyCashPageAccess("reports");
  if (access.status === 401) redirect(`/login?next=${encodeURIComponent(`${PETTY_CASH_ROOT}/reports`)}`);
  if (access.status !== 200) redirect(PETTY_CASH_ROOT);
  return <PettyCashReportsModule />;
}
