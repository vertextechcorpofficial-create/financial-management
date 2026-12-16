import { redirect } from "next/navigation";
import { pettyCashPageAccess } from "@/modules/financial-management/petty-cash/server/page-access";
import { PETTY_CASH_ROOT, PETTY_CASH_WORKSPACES } from "@/modules/financial-management/petty-cash/types";

export default async function Page() {
  const access = await pettyCashPageAccess();
  if (access.status === 401) redirect(`/login?next=${encodeURIComponent(PETTY_CASH_ROOT)}`);
  if (access.status !== 200) return <div className="rounded-xl border p-6"><h1 className="text-2xl font-semibold">Petty Cash</h1><p className="mt-2 text-muted-foreground" role="status">No Petty Cash submodules assigned. Ask your administrator to assign the required child modules.</p></div>;
  const first = Object.keys(PETTY_CASH_WORKSPACES).find(key => access.context.workspaces.some(item => item.key === key));
  if (first) redirect(`${PETTY_CASH_ROOT}/${first}`);
  return <div className="rounded-xl border p-6"><h1 className="text-2xl font-semibold">Petty Cash</h1><p className="mt-2 text-muted-foreground" role="status">No Petty Cash submodules assigned. Ask your administrator to assign the required child modules.</p></div>;
}
