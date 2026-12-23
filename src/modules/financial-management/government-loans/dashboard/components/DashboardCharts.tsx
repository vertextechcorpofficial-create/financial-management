"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, Tooltip, XAxis, YAxis } from "recharts";
import {
  ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig,
} from "@/components/ui/chart";

export type AgencyLoanCount = { agency: string; count: number };
export type AgencyWithheldRow = { agency: string; code: string; withheld: string };
export type LoanTrendPoint = { month: string; amortization: string; withheld: string; remitted: string };

const palette = ["#0ea5e9", "#10b981", "#8b5cf6", "#f59e0b", "#f43f5e", "#14b8a6", "#94a3b8"];
const pesoFormat = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactFormat = new Intl.NumberFormat("en-PH", { notation: "compact", maximumFractionDigits: 1 });
const monthFormat = new Intl.DateTimeFormat("en-PH", { month: "short", year: "numeric", timeZone: "Asia/Manila" });
const monthLabel = (month: string) => monthFormat.format(new Date(`${month}-01T00:00:00Z`));
const peso = (value: number) => pesoFormat.format(value);

const trendConfig = {
  amortization: { label: "Expected amortizations", color: palette[0] },
  withheld: { label: "Withholdings", color: palette[1] },
  remitted: { label: "Remittances", color: palette[3] },
} satisfies ChartConfig;

function EmptyChart({ label }: { label: string }) {
  return <div className="grid h-52 place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">{label}</div>;
}

function TooltipCard({ title, lines }: { title: string; lines: string[] }) {
  return <div className="rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg">
    <p className="font-medium">{title}</p>
    {lines.map(line => <p key={line} className="tabular-nums text-muted-foreground">{line}</p>)}
  </div>;
}

export function AgencyLoansChart({ rows }: { rows: AgencyLoanCount[] }) {
  const data = useMemo(() => {
    const sorted = [...rows].sort((left, right) => right.count - left.count);
    const top = sorted.slice(0, 6);
    const rest = sorted.slice(6);
    if (rest.length) top.push({ agency: "Other agencies", count: rest.reduce((sum, row) => sum + row.count, 0) });
    return top;
  }, [rows]);
  const total = data.reduce((sum, row) => sum + row.count, 0);
  if (!data.length) return <EmptyChart label="No active loans to chart." />;
  return <div className="space-y-3">
    <div className="h-52" role="img" aria-label={`Active loans by agency: ${data.map(row => `${row.agency} ${row.count}`).join("; ")}`}>
      <ChartContainer config={{}} className="aspect-auto h-full w-full">
        <PieChart>
          <Tooltip content={({ active, payload }) => {
            const row = payload?.[0]?.payload as AgencyLoanCount | undefined;
            return active && row
              ? <TooltipCard title={row.agency} lines={[`${row.count} loans · ${total ? Math.round((row.count / total) * 100) : 0}%`]} />
              : null;
          }} />
          <Pie data={data} dataKey="count" nameKey="agency" innerRadius="58%" outerRadius="88%" strokeWidth={2} paddingAngle={1}>
            {data.map((row, index) => <Cell key={row.agency} fill={palette[index % palette.length]} />)}
          </Pie>
        </PieChart>
      </ChartContainer>
    </div>
    <ul className="grid gap-1 sm:grid-cols-2" aria-label="Active loans by agency values">
      {data.map((row, index) => <li key={row.agency} className="flex items-baseline justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: palette[index % palette.length] }} aria-hidden="true" />
          <span className="truncate">{row.agency}</span>
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{row.count} · {total ? Math.round((row.count / total) * 100) : 0}%</span>
      </li>)}
    </ul>
  </div>;
}

export function AgencyWithheldChart({ rows }: { rows: AgencyWithheldRow[] }) {
  const data = useMemo(() => {
    const sorted = rows
      .map(row => ({ ...row, label: row.code || row.agency, value: Number(row.withheld) }))
      .filter(row => Number.isFinite(row.value) && row.value > 0)
      .sort((left, right) => right.value - left.value);
    const top = sorted.slice(0, 6);
    const rest = sorted.slice(6);
    if (rest.length) {
      top.push({ agency: "Other agencies", code: "Other", label: "Other", withheld: "0", value: rest.reduce((sum, row) => sum + row.value, 0) });
    }
    return top;
  }, [rows]);
  if (!data.length) return <EmptyChart label="Nothing withheld for this month yet." />;
  return <div className="h-56" role="img" aria-label={`Withheld balance by agency: ${data.map(row => `${row.agency} ${peso(row.value)}`).join("; ")}`}>
    <ChartContainer config={{}} className="aspect-auto h-full w-full">
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 12, top: 4, bottom: 4 }}>
        <CartesianGrid horizontal={false} strokeDasharray="3 3" />
        <XAxis type="number" tickFormatter={value => compactFormat.format(Number(value))} tickLine={false} axisLine={false} />
        <YAxis type="category" dataKey="label" width={148} tick={{ fontSize: 10 }} tickLine={false} axisLine={false} />
        <Tooltip cursor={{ fill: "transparent" }} content={({ active, payload }) => {
          const row = payload?.[0]?.payload as (typeof data)[number] | undefined;
          return active && row ? <TooltipCard title={row.agency} lines={[`Withheld ${peso(row.value)}`]} /> : null;
        }} />
        <Bar dataKey="value" name="Withheld balance" radius={[0, 4, 4, 0]}>
          {data.map(row => <Cell key={row.agency} fill={row.code === "Other" ? palette[6] : palette[0]} />)}
        </Bar>
      </BarChart>
    </ChartContainer>
  </div>;
}

export function MonthlyTrendChart({ points }: { points: LoanTrendPoint[] }) {
  const data = useMemo(() => points.map(point => ({
    label: monthLabel(point.month),
    amortization: Number(point.amortization),
    withheld: Number(point.withheld),
    remitted: Number(point.remitted),
  })), [points]);
  if (!data.length) return <EmptyChart label="No payroll months are recorded yet." />;
  return <div className="h-64" role="img" aria-label={`Monthly amortizations, withholdings, and remittances: ${data.map(row =>
    `${row.label} amortization ${peso(row.amortization)}, withholding ${peso(row.withheld)}, remittance ${peso(row.remitted)}`).join("; ")}`}>
    <ChartContainer config={trendConfig} className="aspect-auto h-full w-full">
      <BarChart data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} />
        <YAxis tickFormatter={value => compactFormat.format(Number(value))} tickLine={false} axisLine={false} width={52} />
        <ChartTooltip content={
          <ChartTooltipContent formatter={(value, _name, item) => {
            const series = trendConfig[item.dataKey as keyof typeof trendConfig];
            return (
              <>
                <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: series.color }} />
                <span className="text-muted-foreground">{series.label}:</span>
                <span className="ml-auto font-mono font-medium tabular-nums">{peso(Number(value))}</span>
              </>
            );
          }} />
        } />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="amortization" fill="var(--color-amortization)" radius={[4, 4, 0, 0]} />
        <Bar dataKey="withheld" fill="var(--color-withheld)" radius={[4, 4, 0, 0]} />
        <Bar dataKey="remitted" fill="var(--color-remitted)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ChartContainer>
  </div>;
}
