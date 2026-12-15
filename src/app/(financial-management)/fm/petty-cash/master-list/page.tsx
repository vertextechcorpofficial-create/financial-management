import { Suspense } from "react";
import { redirect } from "next/navigation";
import PettyCashFundsModule from "@/modules/financial-management/petty-cash/master-list/PettyCashFundsModule";
import { PageSkeleton } from "@/modules/financial-management/petty-cash/components/PettyCashPageSkeleton";
import { pettyCashPageAccess } from "@/modules/financial-management/petty-cash/server/page-access";
import { PETTY_CASH_ROOT } from "@/modules/financial-management/petty-cash/types";

export default async function Page() {
  const access = await pettyCashPageAccess("master-list");
  if (access.status === 401) redirect(`/login?next=${encodeURIComponent(`${PETTY_CASH_ROOT}/master-list`)}`);
  if (access.status !== 200) redirect(PETTY_CASH_ROOT);
  return <Suspense fallback={<PageSkeleton label="Loading Master List" workspace="master-list" />}><PettyCashFundsModule /></Suspense>;
}
