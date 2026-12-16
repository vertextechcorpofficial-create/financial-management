"use client";

import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import type { RecentAccountingEvent } from "../types";

const formatNumber = (val?: number | null) => {
  if (val === null || val === undefined) return "—";
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

const formatCurrency = (val?: number | null) => {
  if (val === null || val === undefined) return "—";
  return `₱${formatNumber(val)}`;
};

interface RecentAccountingEventsTableProps {
  events: RecentAccountingEvent[];
}

export default function RecentAccountingEventsTable({ events }: RecentAccountingEventsTableProps) {
  const [selectedEvent, setSelectedEvent] = useState<RecentAccountingEvent | null>(null);

  return (
    <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Recent Accounting Events
        </h2>
        <Badge variant="secondary" className="text-[10px] font-mono font-normal">
          {events.length} {events.length === 1 ? "event" : "events"}
        </Badge>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b font-semibold text-muted-foreground">
            <tr>
              <th className="py-2.5 px-3">DATE</th>
              <th className="py-2.5 px-3">ASSET</th>
              <th className="py-2.5 px-3">EVENT</th>
              <th className="py-2.5 px-3">BASIS</th>
              <th className="py-2.5 px-3 text-right">AMOUNT</th>
            </tr>
          </thead>
          <tbody className="divide-y font-mono">
            {events.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center font-sans text-muted-foreground">
                  No recent accounting events recorded.
                </td>
              </tr>
            ) : (
              events.map((ev, idx) => (
                <tr key={ev.id ?? idx} className="hover:bg-muted/20 transition-colors">
                  <td className="py-3 px-3 font-sans text-muted-foreground whitespace-nowrap">
                    {ev.date}
                  </td>
                  <td className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => setSelectedEvent(ev)}
                      className="text-primary hover:text-primary/80 underline font-semibold font-mono cursor-pointer text-left"
                    >
                      {ev.assetTag}
                    </button>
                  </td>
                  <td className="py-3 px-3 font-sans text-foreground">
                    {ev.event}
                  </td>
                  <td className="py-3 px-3 font-sans text-muted-foreground whitespace-nowrap">
                    {ev.basis}
                  </td>
                  <td className="py-3 px-3 text-right font-bold text-foreground whitespace-nowrap">
                    {formatNumber(ev.amount)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Read-only Asset & Accounting Event Details Modal */}
      <Dialog
        open={selectedEvent !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedEvent(null);
        }}
      >
        <DialogContent className="sm:max-w-[540px]">
          {selectedEvent && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2">
                  <DialogTitle className="text-base font-bold font-mono">
                    {selectedEvent.assetTag}
                  </DialogTitle>
                  {selectedEvent.assetDetails?.status && (
                    <Badge variant="secondary" className="text-[11px] font-medium">
                      {selectedEvent.assetDetails.status}
                    </Badge>
                  )}
                </div>
                <DialogDescription className="text-xs">
                  Read-only asset and accounting event summary.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-1 text-xs">
                {/* Accounting Event Section */}
                <div className="space-y-2.5">
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Accounting Event Details
                  </h3>
                  <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3.5">
                    <div>
                      <span className="text-[11px] text-muted-foreground block">Event Date</span>
                      <span className="font-mono font-medium text-foreground">
                        {selectedEvent.date}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground block">Accounting Basis</span>
                      <span className="font-medium text-foreground">{selectedEvent.basis}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground block">Event Type</span>
                      <span className="font-medium text-foreground">
                        {selectedEvent.eventType || selectedEvent.event}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-muted-foreground block">Impact / Amount</span>
                      <span className="font-mono font-bold text-foreground">
                        {formatCurrency(selectedEvent.amount)}
                      </span>
                    </div>
                    {selectedEvent.remarks && (
                      <div className="col-span-2 pt-1 border-t border-border/60">
                        <span className="text-[11px] text-muted-foreground block">Remarks</span>
                        <span className="text-foreground leading-relaxed">
                          {selectedEvent.remarks}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <Separator />

                {/* Asset Details Section */}
                <div className="space-y-2.5">
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Asset Details
                  </h3>
                  {selectedEvent.assetDetails ? (
                    <div className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-3.5">
                      <div className="col-span-2">
                        <span className="text-[11px] text-muted-foreground block">Asset Name</span>
                        <span className="font-semibold text-foreground text-sm">
                          {selectedEvent.assetDetails.itemName}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground block">Classification</span>
                        <span className="font-medium text-foreground">
                          {selectedEvent.assetDetails.classification}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground block">Condition</span>
                        <span className="font-medium text-foreground">
                          {selectedEvent.assetDetails.condition}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground block">Date Acquired</span>
                        <span className="font-mono text-foreground">
                          {selectedEvent.assetDetails.dateAcquired || "—"}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground block">Useful Life</span>
                        <span className="font-mono text-foreground">
                          {selectedEvent.assetDetails.usefulLifeMonths} months
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground block">Acquisition Cost</span>
                        <span className="font-mono font-medium text-foreground">
                          {formatCurrency(selectedEvent.assetDetails.acquisitionCost)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground block">
                          Accum. Dep. &amp; Impairment
                        </span>
                        <span className="font-mono text-foreground">
                          {formatCurrency(selectedEvent.assetDetails.accumulatedDepAndImp)}
                        </span>
                      </div>
                      <div className="col-span-2 pt-2 border-t border-border/60 flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Carrying Amount
                        </span>
                        <span className="font-mono text-sm font-bold text-primary">
                          {formatCurrency(selectedEvent.assetDetails.carryingAmount)}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-muted-foreground text-xs py-2">
                      Asset details are unavailable for this record.
                    </p>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedEvent(null)}
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
