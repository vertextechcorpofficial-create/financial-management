"use client";

import React, { useState } from "react";
import { ArrowRight, Calendar, Eye, History, ShieldCheck, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PolicyRevisionEntry } from "../types";

interface PolicyHistoryCardProps {
  history: PolicyRevisionEntry[];
  closedThrough: string | null;
}

const fmtPeso = (val: number) =>
  `₱${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function PolicyHistoryCard({
  history,
  closedThrough,
}: PolicyHistoryCardProps) {
  const [selected, setSelected] = useState<PolicyRevisionEntry | null>(null);

  return (
    <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <History className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
              POLICY HISTORY &amp; REVISION LOG
            </span>
            <Badge variant="secondary" className="text-[10px] font-mono h-5 px-1.5">
              {history.length} {history.length === 1 ? "version" : "versions"}
            </Badge>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Immutable audit trail of policy revisions. Updates apply prospectively from their
            effective date without restating closed periods
            {closedThrough ? ` (closed through ${closedThrough.slice(0, 10)})` : ""}.
          </p>
        </div>
      </div>

      {history.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/20 p-6 text-center space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            No policy revisions recorded yet.
          </p>
          <p className="text-[11px] text-muted-foreground">
            Clicking <span className="font-semibold text-foreground">Save policies</span> will
            record an immutable versioned entry with its effective date, PHT timestamp, and field
            changes.
          </p>
        </div>
      ) : (
        <div className="border rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                <tr>
                  <th className="py-2.5 px-3">Version</th>
                  <th className="py-2.5 px-3">Effective Date</th>
                  <th className="py-2.5 px-3">Recorded (PHT)</th>
                  <th className="py-2.5 px-3">Updated By</th>
                  <th className="py-2.5 px-3">Changes Summary</th>
                  <th className="py-2.5 px-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {history.map((entry, idx) => (
                  <tr key={entry.id} className="hover:bg-muted/20 transition-colors">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={idx === 0 ? "default" : "outline"}
                          className="font-mono text-[10px] h-5 px-1.5"
                        >
                          v{entry.version}
                        </Badge>
                        {idx === 0 && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                            Active
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap text-foreground">
                      {entry.effective_date}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                      {entry.logged_at_pht}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="font-medium text-foreground">{entry.updated_by}</div>
                      {entry.role_name && (
                        <div className="text-[10px] text-muted-foreground">{entry.role_name}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 max-w-md">
                      {entry.reason && (
                        <p className="text-[11px] font-medium text-foreground mb-0.5 truncate">
                          {entry.reason}
                        </p>
                      )}
                      <div className="text-[11px] text-muted-foreground">
                        {entry.changes.length === 0 ? (
                          <span>Policy snapshot recorded</span>
                        ) : (
                          <span>
                            {entry.changes
                              .slice(0, 2)
                              .map((c) => `${c.field}: ${c.from} → ${c.to}`)
                              .join(" · ")}
                            {entry.changes.length > 2
                              ? ` (+${entry.changes.length - 2} more)`
                              : ""}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelected(entry)}
                        className="h-7 px-2.5 text-xs gap-1"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Revision Snapshot & Diff Modal */}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col p-0 overflow-hidden">
          {selected && (
            <>
              <DialogHeader className="px-6 pt-5 pb-4 border-b shrink-0">
                <div className="flex items-center gap-2">
                  <Badge variant="default" className="font-mono text-xs">
                    v{selected.version}
                  </Badge>
                  <DialogTitle className="text-base">
                    Policy Revision Snapshot
                  </DialogTitle>
                </div>
                <DialogDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-1">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    Effective: <strong className="font-mono text-foreground">{selected.effective_date}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <User className="h-3.5 w-3.5" />
                    By: <strong className="text-foreground">{selected.updated_by}</strong>
                  </span>
                  <span className="font-mono text-[11px]">{selected.logged_at_pht}</span>
                </DialogDescription>
              </DialogHeader>

              <div className="min-h-0 flex-1 overflow-hidden">
                <ScrollArea className="h-full w-full">
                  <div className="space-y-5 px-6 py-4">
                  {selected.reason && (
                    <div className="rounded-lg bg-muted/40 border px-3.5 py-2.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-0.5">
                        Revision Note
                      </span>
                      <p className="text-xs text-foreground">{selected.reason}</p>
                    </div>
                  )}

                  {/* Field-by-field changes */}
                  <div className="space-y-2">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Recorded Changes ({selected.changes.length})
                    </h4>
                    <div className="border rounded-lg divide-y">
                      {selected.changes.map((ch, idx) => (
                        <div
                          key={`${ch.field}-${idx}`}
                          className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium text-foreground">{ch.field}</span>
                          <div className="flex items-center gap-2 font-mono text-[11px] flex-wrap">
                            <span className="px-2 py-0.5 rounded bg-muted text-muted-foreground line-through">
                              {ch.from}
                            </span>
                            <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                            <span className="px-2 py-0.5 rounded bg-primary/10 text-primary font-semibold">
                              {ch.to}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Full frozen policy snapshot */}
                  {selected.snapshot && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
                        <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Frozen Policy State at v{selected.version}
                        </h4>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-muted/20 border rounded-lg p-3.5">
                        <div>
                          <span className="text-[10px] text-muted-foreground uppercase block">
                            Capitalisation Threshold
                          </span>
                          <span className="font-mono font-semibold text-foreground">
                            {fmtPeso(selected.snapshot.capitalisation_threshold)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-muted-foreground uppercase block">
                            Approval Threshold
                          </span>
                          <span className="font-mono font-semibold text-foreground">
                            {selected.snapshot.approval_enabled
                              ? fmtPeso(selected.snapshot.approval_threshold)
                              : "Disabled"}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-muted-foreground uppercase block">
                            Depreciation Convention
                          </span>
                          <span className="text-foreground">
                            {selected.snapshot.depreciation_convention}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-muted-foreground uppercase block">
                            Revaluation Surplus
                          </span>
                          <span className="text-foreground">
                            {selected.snapshot.revaluation_surplus}
                          </span>
                        </div>
                        {selected.snapshot.approval_entry_types.length > 0 && (
                          <div className="sm:col-span-2">
                            <span className="text-[10px] text-muted-foreground uppercase block mb-1">
                              Approval Entry Types
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {selected.snapshot.approval_entry_types.map((t) => (
                                <Badge key={t} variant="secondary" className="text-[10px]">
                                  {t}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      {selected.snapshot.classes.length > 0 && (
                        <div className="border rounded-lg overflow-hidden">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-muted/40 border-b text-[10px] uppercase text-muted-foreground">
                              <tr>
                                <th className="py-2 px-3">Asset Class</th>
                                <th className="py-2 px-3">Model</th>
                                <th className="py-2 px-3">Method</th>
                                <th className="py-2 px-3 text-right">Life (yrs)</th>
                                <th className="py-2 px-3 text-right">Residual %</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y">
                              {selected.snapshot.classes.map((cls) => (
                                <tr key={cls.name}>
                                  <td className="py-2 px-3 font-medium text-foreground">
                                    {cls.name}
                                  </td>
                                  <td className="py-2 px-3 text-muted-foreground">
                                    {cls.measurement_model}
                                  </td>
                                  <td className="py-2 px-3 text-muted-foreground">
                                    {cls.depreciation_method}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono">
                                    {cls.useful_life_years}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono">
                                    {cls.residual_percent}%
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                  </div>
                </ScrollArea>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
