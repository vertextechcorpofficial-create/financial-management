"use client";

import * as React from "react";
import { AlertTriangle, Boxes, Building2, Coins, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import styles from "../../shared/affordance.module.css";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useLguDashboard } from "../hooks/useLguDashboard";
import type { LguDashboardAlert, LguDashboardBucket } from "../types";

const peso = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  maximumFractionDigits: 2,
});

function pesoShort(value: number): string {
  if (Math.abs(value) >= 1_000_000) return "PHP " + (value / 1_000_000).toFixed(2) + "M";
  if (Math.abs(value) >= 1_000) return "PHP " + (value / 1_000).toFixed(1) + "K";
  return peso.format(value);
}

const TONE: Record<LguDashboardAlert["tone"], string> = {
  urgent: "border-rose-500/40 bg-rose-500/5",
  warning: "border-amber-500/40 bg-amber-500/5",
  info: "border-sky-500/40 bg-sky-500/5",
  count: "border-slate-500/40 bg-slate-500/5",
};

function Bars({ rows, empty }: { rows: LguDashboardBucket[]; empty: string }) {
  const max = rows.reduce((m, r) => Math.max(m, r.count), 0);
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.slice(0, 8).map((row) => (
        <li key={row.label} className="flex items-center gap-3">
          <span className="w-32 shrink-0 truncate text-sm" title={row.label}>
            {row.label}
          </span>
          <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: max ? Math.max(4, (row.count / max) * 100) + "%" : "4%" }}
            />
          </span>
          <span className="w-10 shrink-0 text-right text-sm tabular-nums">{row.count}</span>
        </li>
      ))}
    </ul>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <Card>
      <CardHeader className="gap-1 pb-2">
        <div className="flex items-center justify-between">
          <CardDescription className="text-xs uppercase tracking-wide">{label}</CardDescription>
          <Icon className="h-4 w-4 text-muted-foreground" />
        </div>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

export default function LguDashboardModule() {
  const { data, isLoading, error, refresh } = useLguDashboard();

  const k = data?.kpis;

  return (
    <div className={styles.scope + " flex flex-col gap-5 p-6"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl border bg-muted">
            <Boxes className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Executive asset dashboard</h1>
            <p className="text-sm text-muted-foreground">
              One view of municipal property: what is registered, who holds it, its condition, and what it is worth.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {data ? <Badge variant="secondary">As of {data.asOfDate}</Badge> : null}
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
          >
            <RefreshCw className={isLoading ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <Card className="border-rose-500/40 bg-rose-500/5">
          <CardContent className="flex items-start gap-3 pt-6">
            <TriangleAlert className="mt-0.5 h-5 w-5 text-rose-600" />
            <div>
              <p className="font-medium">The dashboard could not be loaded.</p>
              <p className="text-sm text-muted-foreground">{error}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          icon={Boxes}
          label="Registered assets"
          value={isLoading && !k ? "..." : String(k?.totalAssets ?? 0)}
          hint="Live records, excluding disposed and transferred out"
        />
        <Kpi
          icon={Building2}
          label="Offices with assets"
          value={isLoading && !k ? "..." : String(k?.officesWithAssets ?? 0)}
          hint="Offices that currently hold at least one record"
        />
        <Kpi
          icon={Coins}
          label="Projected value"
          value={isLoading && !k ? "..." : pesoShort(k?.projectedValue ?? 0)}
          hint="Cost decayed by elapsed life, per the proposal"
        />
        <Kpi
          icon={ShieldCheck}
          label="In good condition"
          value={isLoading && !k ? "..." : (k?.goodPercent ?? 0) + "%"}
          hint="Share of live records whose condition is serviceable"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Total cost</p>
          <p className="text-lg font-medium tabular-nums">{pesoShort(k?.totalCost ?? 0)}</p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Book value (GAM)</p>
          <p className="text-lg font-medium tabular-nums">{pesoShort(k?.bookValue ?? 0)}</p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">No accountable officer</p>
          <p className="text-lg font-medium tabular-nums">{k?.unassigned ?? 0}</p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Disposed</p>
          <p className="text-lg font-medium tabular-nums">{k?.disposed ?? 0}</p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Assets by office</CardTitle>
            <CardDescription>Records per office, which is where the annual count starts.</CardDescription>
          </CardHeader>
          <CardContent>
            <Bars rows={data?.byOffice ?? []} empty="No assets recorded yet." />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Condition and custody</CardTitle>
            <CardDescription>Condition mix, and who holds the most records.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              {(data?.byCondition ?? []).map((c) => (
                <span
                  key={c.label}
                  className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs"
                >
                  {c.label}
                  <span className="font-medium tabular-nums">{c.count}</span>
                </span>
              ))}
              {data && !data.byCondition.length ? (
                <p className="text-sm text-muted-foreground">No condition recorded yet.</p>
              ) : null}
            </div>
            <div>
              <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">Top custodians</p>
              {(data?.custodians ?? []).length ? (
                <ul className="flex flex-col gap-1.5">
                  {(data?.custodians ?? []).map((c) => (
                    <li key={c.name} className="flex items-center justify-between text-sm">
                      <span className="truncate">{c.name}</span>
                      <span className="tabular-nums text-muted-foreground">{c.count}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Nobody holds a record yet.</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {(data?.alerts ?? []).length ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="h-4 w-4" />
              Needs attention
            </CardTitle>
            <CardDescription>Each line opens the screen where the work is done.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {(data?.alerts ?? []).map((alert) => (
              <a
                key={alert.message}
                href={alert.href}
                className={"flex items-center justify-between rounded-md border px-3 py-2 text-sm hover:bg-muted " + TONE[alert.tone]}
              >
                <span>{alert.message}</span>
                <span className="text-xs text-muted-foreground">Open</span>
              </a>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Newest acquisitions</CardTitle>
            <CardDescription>The five most recently acquired live records.</CardDescription>
          </CardHeader>
          <CardContent>
            {(data?.newest ?? []).length ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">Property no.</th>
                    <th className="py-2 pr-2 font-medium">Description</th>
                    <th className="py-2 pr-2 font-medium">Acquired</th>
                    <th className="py-2 text-right font-medium">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.newest ?? []).map((row) => (
                    <tr key={row.id} className="border-b last:border-0">
                      <td className="py-2 pr-2 font-mono text-xs">{row.property_no}</td>
                      <td className="max-w-[16rem] truncate py-2 pr-2" title={row.description}>
                        {row.description}
                      </td>
                      <td className="py-2 pr-2 text-muted-foreground">{row.acquiredAt?.slice(0, 10) ?? "n/a"}</td>
                      <td className="py-2 text-right tabular-nums">{peso.format(row.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-muted-foreground">No acquisitions recorded yet.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Nearing the end of useful life</CardTitle>
            <CardDescription>Twelve months or less left, so replacement can be planned.</CardDescription>
          </CardHeader>
          <CardContent>
            {(data?.nearingEndOfLife ?? []).length ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">Property no.</th>
                    <th className="py-2 pr-2 font-medium">Description</th>
                    <th className="py-2 pr-2 font-medium">Office</th>
                    <th className="py-2 text-right font-medium">Months left</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.nearingEndOfLife ?? []).map((row) => (
                    <tr key={row.id} className="border-b last:border-0">
                      <td className="py-2 pr-2 font-mono text-xs">{row.property_no}</td>
                      <td className="max-w-[14rem] truncate py-2 pr-2" title={row.description}>
                        {row.description}
                      </td>
                      <td className="max-w-[9rem] truncate py-2 pr-2 text-muted-foreground">{row.office}</td>
                      <td className="py-2 text-right tabular-nums">
                        {row.monthsLeft !== null && row.monthsLeft < 0 ? (
                          <span className="text-rose-600">{Math.abs(row.monthsLeft)} past</span>
                        ) : (
                          row.monthsLeft ?? "n/a"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-muted-foreground">Nothing is within twelve months of its life span.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
