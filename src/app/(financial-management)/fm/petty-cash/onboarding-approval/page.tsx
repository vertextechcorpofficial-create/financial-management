import { redirect } from "next/navigation";
import PettyCashOnboardingApprovalModule from "@/modules/financial-management/petty-cash/onboarding-approval/PettyCashOnboardingApprovalModule";
import { pettyCashPageAccess } from "@/modules/financial-management/petty-cash/server/page-access";
import { PETTY_CASH_ROOT } from "@/modules/financial-management/petty-cash/types";

export default async function Page() {
  const access = await pettyCashPageAccess("onboarding-approval");
  if (access.status === 401) redirect(`/login?next=${encodeURIComponent(`${PETTY_CASH_ROOT}/onboarding-approval`)}`);
  if (access.status !== 200) redirect(PETTY_CASH_ROOT);
  return <PettyCashOnboardingApprovalModule />;
}
