"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { subscribeLedgerRefresh } from "./refresh-events";

export function WorkspaceRefresh() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    // A cached navigation must not keep a pre-mutation server projection.
    return subscribeLedgerRefresh(() => router.refresh());
  }, [pathname, router]);
  return null;
}
