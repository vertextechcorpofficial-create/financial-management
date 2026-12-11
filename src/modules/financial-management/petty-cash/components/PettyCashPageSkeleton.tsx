// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

function SkeletonRegion({ label, children }: { label: string; children: ReactNode }) {
  return <div role="status" aria-live="polite"><span className="sr-only">{label}</span><div aria-hidden>{children}</div></div>;
}
export function PageSkeleton({ label, workspace = "" }: { label: string; workspace?: string }) {
  const onboarding = workspace === "onboarding", approval = workspace === "onboarding-approval", columns = approval ? 7 : 8;
  const tableCard = (key: number) => <div key={key} className="space-y-4 rounded-xl border p-4 md:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><Skeleton className="h-5 w-36" /><Skeleton className="h-9 w-32" /></div><div className="overflow-hidden rounded-lg border"><div className="flex gap-3 bg-muted/40 p-3">{Array.from({ length: columns }, (_, index) => <Skeleton key={index} className="h-3 flex-1" />)}</div>{Array.from({ length: 5 }, (_, row) => <div key={row} className="flex gap-3 border-t p-3">{Array.from({ length: columns }, (_, index) => <Skeleton key={index} className="h-4 flex-1" />)}</div>)}</div></div>;
  return <SkeletonRegion label={label}><div className="space-y-5"><div className="space-y-3"><Skeleton className="h-7 w-48 max-w-full" /><Skeleton className="h-4 w-full max-w-2xl" /></div>{onboarding && <div className="flex gap-2 overflow-hidden">{[96, 80, 112, 96, 80].map((width, index) => <Skeleton key={index} className="h-9 shrink-0" style={{ width: `${width}px` }} />)}</div>}<div className="space-y-5">{approval ? [0, 1].map(tableCard) : tableCard(0)}</div></div></SkeletonRegion>;
}
