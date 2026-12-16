import React from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import type { ClassCarryingAmount } from "../types";

const formatNumber = (val?: number | null) => {
  if (val === null || val === undefined) return "—";
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

interface CarryingAmountByClassProps {
  data: ClassCarryingAmount[];
}

export default function CarryingAmountByClass({ data }: CarryingAmountByClassProps) {
  return (
    <div className="bg-card border rounded-xl p-5 shadow-2xs flex flex-col h-full gap-4">
      <div className="flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Carrying Amount by Class
        </h2>
        <Badge variant="secondary" className="text-[10px] font-mono font-normal">
          {data.length} {data.length === 1 ? "class" : "classes"}
        </Badge>
      </div>

      {data.length === 0 ? (
        <p className="text-xs text-muted-foreground py-4 text-center">
          No asset classes configured in Settings yet.
        </p>
      ) : (
        <ScrollArea className="flex-1 [&_[data-slot=scroll-area-viewport]]:max-h-[260px]">
          <div className="space-y-3.5 pr-3">
            {data.map((item, idx) => (
              <div key={idx} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-foreground truncate">{item.className}</span>
                  <span className="font-mono text-foreground shrink-0">
                    {formatNumber(item.carryingAmount)}
                  </span>
                </div>
                {/* Horizontal progress bar aligned with System Theme Primary */}
                <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(item.carryingAmount > 0 ? 4 : 0, item.percentage))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
