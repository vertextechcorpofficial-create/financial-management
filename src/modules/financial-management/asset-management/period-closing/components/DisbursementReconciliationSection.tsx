"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ExternalLink, Scale } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { DisbursementReconciliationSummary } from "@/app/api/fm/asset-management/_lib/disbursementLinks";

interface DisbursementReconciliationSectionProps {
  reconciliation?: DisbursementReconciliationSummary;
}

const fmtPeso = (val: number) =>
  `₱${Number(val || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function DisbursementReconciliationSection({
  reconciliation,
}: DisbursementReconciliationSectionProps) {
  if (!reconciliation) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-primary" />
            <h2 className="text-base font-bold tracking-tight text-foreground">
              GL vs. Subledger Reconciliation (Disbursement ↔ Asset Register)
            </h2>
            {reconciliation.is_reconciled ? (
              <Badge className="bg-emerald-600 text-white text-[10px] gap-1">
                <CheckCircle2 className="h-3 w-3" />
                Reconciled (₱0.00 variance)
              </Badge>
            ) : (
              <Badge variant="destructive" className="text-[10px] gap-1">
                <AlertTriangle className="h-3 w-3" />
                {reconciliation.open_exception_count} open exception(s)
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Compares Posted PPE Disbursement GL lines against linked Asset Register subledger costs
            by class (target variance: ₱0.00).
          </p>
        </div>
      </div>

      {/* By-Class Reconciliation Table */}
      <div className="bg-card border rounded-xl overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/40 border-b text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
              <tr>
                <th className="py-2.5 px-4">PPE Class</th>
                <th className="py-2.5 px-4 text-right">Disbursement GL (Posted)</th>
                <th className="py-2.5 px-4 text-right">Asset Subledger (Linked)</th>
                <th className="py-2.5 px-4 text-right">Variance</th>
                <th className="py-2.5 px-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {reconciliation.by_class.map((row) => (
                <tr key={row.ppe_class} className="hover:bg-muted/15">
                  <td className="py-2.5 px-4 font-medium text-foreground">
                    {row.ppe_class}
                    <span className="ml-2 text-[10px] text-muted-foreground font-mono">
                      ({row.voucher_line_count} DV line · {row.linked_asset_count} asset)
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono">
                    {fmtPeso(row.disbursement_gl_total)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono">
                    {fmtPeso(row.subledger_linked_total)}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-right font-mono font-bold ${
                      Math.abs(row.variance) < 0.01 ? "text-emerald-700" : "text-destructive"
                    }`}
                  >
                    {fmtPeso(row.variance)}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    {row.status === "Reconciled" ? (
                      <Badge
                        variant="outline"
                        className="text-[10px] border-emerald-300 bg-emerald-50 text-emerald-800"
                      >
                        Reconciled
                      </Badge>
                    ) : (
                      <Badge variant="destructive" className="text-[10px]">
                        Variance
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-muted/30 border-t font-bold">
              <tr>
                <td className="py-2.5 px-4 text-foreground">Total</td>
                <td className="py-2.5 px-4 text-right font-mono">
                  {fmtPeso(reconciliation.total_gl)}
                </td>
                <td className="py-2.5 px-4 text-right font-mono">
                  {fmtPeso(reconciliation.total_subledger)}
                </td>
                <td
                  className={`py-2.5 px-4 text-right font-mono ${
                    Math.abs(reconciliation.total_variance) < 0.01
                      ? "text-emerald-700"
                      : "text-destructive"
                  }`}
                >
                  {fmtPeso(reconciliation.total_variance)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Aged Exceptions List */}
      <div className="bg-card border rounded-xl overflow-hidden shadow-2xs">
        <div className="px-4 py-3 border-b bg-muted/20 flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Aged Reconciliation Exceptions ({reconciliation.exceptions.length})
          </span>
          <span className="text-[11px] text-muted-foreground">
            Sorted oldest first · Admin overrides &amp; relinks require mandatory reason
          </span>
        </div>

        {reconciliation.exceptions.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No open Disbursement-to-Asset exceptions. All posted PPE voucher balances and asset
            links are reconciled.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/40 border-b text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                <tr>
                  <th className="py-2.5 px-4">Exception</th>
                  <th className="py-2.5 px-4">Reference</th>
                  <th className="py-2.5 px-4">Class</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-right">Age</th>
                  <th className="py-2.5 px-4">Details</th>
                  <th className="py-2.5 px-4 text-right">Resolve</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {reconciliation.exceptions.map((ex) => (
                  <tr key={ex.id} className="hover:bg-muted/15">
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <Badge
                        variant={ex.severity === "error" ? "destructive" : "outline"}
                        className={
                          ex.severity === "warning"
                            ? "text-[10px] border-amber-400 bg-amber-50 text-amber-800"
                            : "text-[10px]"
                        }
                      >
                        {ex.type_label}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-foreground whitespace-nowrap">
                      {ex.reference}
                    </td>
                    <td className="py-2.5 px-4 text-muted-foreground whitespace-nowrap">
                      {ex.ppe_class}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold whitespace-nowrap">
                      {fmtPeso(ex.amount)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono whitespace-nowrap">
                      <span
                        className={
                          ex.age_days >= 30
                            ? "font-bold text-destructive"
                            : "text-muted-foreground"
                        }
                      >
                        {ex.age_days}d
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-muted-foreground max-w-md">
                      {ex.description}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {ex.asset_id ? (
                        <Link
                          href={`/fm/asset-management/registration/${ex.asset_id}?tab=cost`}
                          className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                        >
                          Open Asset
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : (
                        <Link
                          href="/fm/asset-management/registration"
                          className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                        >
                          Register Asset
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
