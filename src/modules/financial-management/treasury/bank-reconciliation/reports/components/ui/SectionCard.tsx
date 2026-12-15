import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SectionAccent = "blue" | "emerald" | "amber" | "red" | "none";

const ACCENT_CLASS: Record<SectionAccent, string> = {
  blue: "border-t-[3px] border-t-blue-500/70",
  emerald: "border-t-[3px] border-t-emerald-500/70",
  amber: "border-t-[3px] border-t-amber-500/70",
  red: "border-t-[3px] border-t-red-500/70",
  none: "",
};

export function SectionCard({ id, ariaLabel, title, description, badge, actions, accent = "none", className, headerClassName, bodyClassName, children }: {
  id?: string;
  ariaLabel?: string;
  title?: ReactNode;
  description?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  accent?: SectionAccent;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  children?: ReactNode;
}) {
  const hasHeader = title != null || description != null || badge != null || actions != null;
  return (
    <section id={id} aria-label={ariaLabel} className={cn("overflow-hidden rounded-2xl border border-border/50 bg-card shadow-sm", ACCENT_CLASS[accent], className)}>
      {hasHeader ? (
        <header className={cn("flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between", headerClassName)}>
          <div className="min-w-0">
            {title ? <h2 className="text-sm font-semibold">{title}</h2> : null}
            {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
          </div>
          {badge || actions ? <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">{badge}{actions}</div> : null}
        </header>
      ) : null}
      {children != null ? <div className={cn("px-4 py-3", bodyClassName)}>{children}</div> : null}
    </section>
  );
}
