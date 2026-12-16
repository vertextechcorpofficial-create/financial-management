import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { toneClass, type Tone } from "./StatusBadge";

const ACCENT_CLASS: Record<Tone, string> = {
  success: "border-l-emerald-500 from-emerald-50/70 dark:from-emerald-950/40",
  warning: "border-l-amber-500 from-amber-50/70 dark:from-amber-950/40",
  danger: "border-l-red-500 from-red-50/70 dark:from-red-950/40",
  info: "border-l-blue-500 from-blue-50/70 dark:from-blue-950/40",
  neutral: "border-l-border from-muted/40",
};

export function MetricCard({ label, value, sub, icon: Icon, tone = "neutral", className }: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  className?: string;
}) {
  return (
    <Card className={cn("overflow-hidden border-border/50 border-l-[3px] bg-gradient-to-br to-transparent shadow-none", ACCENT_CLASS[tone], className)}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
          {Icon ? (
            <span className={cn("shrink-0 rounded-lg border p-1.5", toneClass(tone))} aria-hidden="true">
              <Icon className="h-4 w-4" />
            </span>
          ) : null}
        </div>
        <p className="mt-1 truncate text-xl font-semibold tabular-nums" title={typeof value === "string" ? value : undefined}>
          {value}
        </p>
        {sub ? <p className="mt-1 truncate text-xs text-muted-foreground" title={typeof sub === "string" ? sub : undefined}>{sub}</p> : null}
      </CardContent>
    </Card>
  );
}

export function MetricGrid({ children, columns = 4, className }: { children: ReactNode; columns?: 4 | 5; className?: string }) {
  return <div className={cn("grid gap-4 sm:grid-cols-2", columns === 5 ? "xl:grid-cols-5" : "xl:grid-cols-4", className)}>{children}</div>;
}
