import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CooperativeFilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mb-4 rounded-xl border bg-muted/20 p-3", className)}>{children}</div>;
}

export function CooperativeFilterField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("min-w-0 space-y-1.5", className)}>
      <span className="block text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function CooperativeFilterSummary({
  count,
  noun = "rows",
  hasFilters = false,
  onClear,
}: {
  count?: number;
  noun?: string;
  hasFilters?: boolean;
  onClear?: () => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>{count === undefined ? "" : `${count} ${count === 1 ? noun.replace(/s$/, "") : noun} match`}</span>
      {hasFilters && onClear && (
        <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={onClear}>
          <X className="size-3.5" /> Clear filters
        </Button>
      )}
    </div>
  );
}
