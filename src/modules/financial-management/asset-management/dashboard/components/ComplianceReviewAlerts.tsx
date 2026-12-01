import React from "react";
import Link from "next/link";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import type { ComplianceAlert } from "../types";

interface ComplianceReviewAlertsProps {
  alerts: ComplianceAlert[];
}

export default function ComplianceReviewAlerts({ alerts }: ComplianceReviewAlertsProps) {
  return (
    <div className="bg-card border rounded-xl p-5 shadow-2xs flex flex-col h-full gap-4">
      <div className="flex items-center justify-between gap-2 shrink-0">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Compliance & Review Alerts
        </h2>
        <Badge variant="secondary" className="text-[10px] font-mono font-normal">
          {alerts.length} {alerts.length === 1 ? "alert" : "alerts"}
        </Badge>
      </div>

      {alerts.length === 0 ? (
        <p className="text-xs text-muted-foreground py-4 text-center">
          No active compliance alerts.
        </p>
      ) : (
        <ScrollArea className="flex-1 [&_[data-slot=scroll-area-viewport]]:max-h-[260px]">
          <div className="space-y-2.5 pr-3">
            {alerts.map((alert) => {
              const isBlue =
                alert.type === "info" ||
                alert.type === "count" ||
                alert.message.includes("Warranty") ||
                alert.message.includes("clearance") ||
                alert.message.includes("physical count");

              const containerClass = `block px-3.5 py-2.5 rounded-lg text-xs leading-relaxed border transition-colors ${
                isBlue
                  ? "bg-primary/10 text-primary border-primary/20 hover:bg-primary/15"
                  : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25 hover:bg-amber-500/15"
              }`;

              const inner = alert.assetTag ? (
                <span>
                  <span className="font-mono underline font-semibold mr-1.5">
                    {alert.assetTag}
                  </span>
                  {alert.message}
                </span>
              ) : (
                <span>{alert.message}</span>
              );

              if (alert.href) {
                return (
                  <Link key={alert.id} href={alert.href} className={containerClass}>
                    {inner}
                  </Link>
                );
              }

              return (
                <div key={alert.id} className={containerClass}>
                  {inner}
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
