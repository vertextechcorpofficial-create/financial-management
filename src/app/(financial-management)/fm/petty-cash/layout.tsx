import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";
import { PettyCashLayout } from "@/modules/financial-management/petty-cash/components/PettyCashLayout";
import { pettyCashPageAccess } from "@/modules/financial-management/petty-cash/server/page-access";
import { pettyCashHeaderUser } from "@/modules/financial-management/petty-cash/utils/headerUser";
import { PETTY_CASH_ROOT } from "@/modules/financial-management/petty-cash/types";

export const dynamic = "force-dynamic";
export default async function Layout({ children }: { children: ReactNode }) {
  const access = await pettyCashPageAccess();
  if (access.status === 401) redirect(`/login?next=${encodeURIComponent(PETTY_CASH_ROOT)}`);
  if (access.status !== 200) {
    return <main className="flex min-h-dvh items-center justify-center p-6"><div role="alert" className="rounded-xl border p-6"><h1 className="text-xl font-semibold">Access denied</h1><p className="mt-2 text-sm">You do not have access to Petty Cash. Ask your administrator to assign the required submodules.</p></div></main>;
  }
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const headerUser = pettyCashHeaderUser(token ? decodeJwtPayload(token) : null);
  return <PettyCashLayout headerUser={headerUser}>{children}</PettyCashLayout>;
}
