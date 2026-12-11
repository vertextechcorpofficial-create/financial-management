import type { LucideIcon } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import { accentClass, toneClass } from "../../check-clearing-management/constants";
import type { Tone } from "../../check-clearing-management/constants";

export type Kpi = {
  key: string;
  label: string;
  /** Already formatted: counts go through `formatNumber`, money through `formatCurrency`. */
  value: string;
  subtext: string;
  icon: LucideIcon;
  tone: Tone;
};

/**
 * The KPI strip, in the same tile language as the rest of the group: a coloured left edge,
 * an uppercase label, the number, and its glyph. A zero printed before the first read is a
 * claim, not a fact, so every value renders a dash until the summary arrives.
 */
export function KpiCards({ items, isLoading }: { items: Kpi[]; isLoading?: boolean }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {items.map((item) => (
          <Card
            key={item.key}
            className={cn(
              "overflow-hidden border-border/50 border-l-[3px] bg-gradient-to-br to-transparent shadow-none",
              accentClass(item.tone),
            )}
          >
            <CardContent className="p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{item.label}</p>
                <span className={cn("shrink-0 rounded-lg border p-1.5", toneClass(item.tone))} aria-hidden="true">
                  <item.icon className="h-4 w-4" />
                </span>
              </div>
              <p className="mt-1 text-lg font-semibold tabular-nums">{isLoading ? "\u2014" : item.value}</p>
              <p className="mt-0.5 truncate text-[11px] leading-snug text-muted-foreground">
                {isLoading ? "Loading" : item.subtext}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
