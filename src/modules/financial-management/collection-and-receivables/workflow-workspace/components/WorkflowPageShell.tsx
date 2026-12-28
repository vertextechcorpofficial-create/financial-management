import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { COOKIE_NAME, decodeJwtPayload } from "@/lib/auth-utils";
import { NavUser } from "@/components/shared/app-sidebar/nav-user";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

export async function WorkflowPageShell({ title, children }: { title: string; children: ReactNode }) {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  // Display identity only. Simulated preview roles never authorize server writes.
  const claims = token ? decodeJwtPayload(token) : null;
  const email = typeof claims?.email === "string" ? claims.email : "";
  const name = [claims?.FirstName, claims?.LastName]
    .filter((value) => typeof value === "string" && value.trim()).join(" ") || email || "User";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="relative z-10 flex h-14 shrink-0 items-center justify-between overflow-hidden border-b bg-background shadow-sm sm:h-16">
        <div className="flex h-full min-w-0 items-center gap-2 overflow-hidden px-3 sm:px-4">
          <SidebarTrigger className="-ml-1 shrink-0" />
          <Separator orientation="vertical" className="mr-2 hidden shrink-0 data-[orientation=vertical]:h-4 sm:block" />
          <Breadcrumb className="min-w-0 overflow-hidden">
            <BreadcrumbList className="min-w-0 flex-nowrap overflow-hidden">
              <BreadcrumbItem className="hidden shrink-0 md:block">FM</BreadcrumbItem>
              <BreadcrumbSeparator className="hidden shrink-0 md:block" />
              <BreadcrumbItem className="hidden shrink-0 md:block">Collection &amp; Receivables</BreadcrumbItem>
              <BreadcrumbSeparator className="hidden shrink-0 md:block" />
              <BreadcrumbItem className="min-w-0 overflow-hidden"><BreadcrumbPage className="truncate">{title}</BreadcrumbPage></BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
        <div className="flex h-full max-w-[48vw] shrink-0 items-center overflow-hidden px-2 sm:max-w-none sm:px-4">
          <NavUser user={{ name, email }} />
        </div>
      </header>
      <ScrollArea className="min-h-0 flex-1"><div className="p-4">{children}</div></ScrollArea>
    </div>
  );
}
