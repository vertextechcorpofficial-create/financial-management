"use client";

import React from "react";
import { SidebarTrigger } from "@/components/ui/sidebar";

export function CreditDebitMemoAppHeader({
  user,
}: {
  user: { name: string; email: string };
}) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b bg-background px-4 lg:px-6">
      <div className="flex items-center gap-3">
        <SidebarTrigger className="-ml-1" />
        <div>
          <h1 className="text-base font-semibold tracking-tight">
            Credit &amp; Debit Memos
          </h1>
          <p className="text-xs text-muted-foreground">
            Collection &amp; Receivables
          </p>
        </div>
      </div>
      <div className="text-right text-xs text-muted-foreground">
        <div className="font-medium text-foreground">{user.name}</div>
        {user.email ? <div>{user.email}</div> : null}
      </div>
    </header>
  );
}
