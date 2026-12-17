"use client";

import * as React from "react";
import {
  AlertTriangle,
  Banknote,
  Info,
  Landmark,
  Wallet,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { DashboardKpiSummary } from "../types";
import {
  formatPercent,
  formatPeso,
  formatPesoCompact,
} from "../utils/formatters";

interface DashboardKpiCardsProps {
  kpis: DashboardKpiSummary;
  currentMonthLabel: string;
}

function RadialShareRing({
  percentage,
  isHighRisk,
}: {
  percentage: number;
  isHighRisk: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percentage) ? percentage : 0));
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (circumference * clamped) / 100;

  return (
    <div
      className="relative flex h-11 w-11 shrink-0 items-center justify-center"
      title={`${formatPercent(clamped)} of Open AR is past due`}
    >
      <svg className="h-full w-full -rotate-90" viewBox="0 0 42 42">
        <circle
          cx="21"
          cy="21"
          r={radius}
          fill="transparent"
          stroke="currentColor"
          strokeWidth="4"
          className="text-muted/50"
        />
        <circle
          cx="21"
          cy="21"
          r={radius}
          fill="transparent"
          stroke="currentColor"
          strokeWidth="4"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          className={`transition-all duration-700 ease-out ${
            isHighRisk
              ? "text-rose-600 dark:text-rose-400"
              : "text-amber-500 dark:text-amber-400"
          }`}
        />
      </svg>
      <span
        className={`absolute text-[9px] font-bold tabular-nums ${
          isHighRisk
            ? "text-rose-700 dark:text-rose-300"
            : "text-amber-700 dark:text-amber-300"
        }`}
      >
        {Math.round(clamped)}%
      </span>
    </div>
  );
}

export function DashboardKpiCards({
  kpis,
  currentMonthLabel,
}: DashboardKpiCardsProps) {
  const highOverdueRatio = kpis.pastDueSharePct >= 50;

  const cards = [
    {
      key: "open-ar",
      label: "Open AR",
      value: formatPeso(kpis.openAr),
      icon: Wallet,
      cardClass:
        "border-indigo-500/20 bg-gradient-to-br from-indigo-500/[0.07] via-card to-card hover:border-indigo-500/35 hover:shadow-indigo-500/5",
      topAccentClass: "from-indigo-600 to-blue-500",
      iconBoxClass:
        "bg-indigo-500/12 text-indigo-700 ring-1 ring-indigo-500/20 dark:bg-indigo-500/15 dark:text-indigo-300",
      watermarkClass: "text-indigo-500/[0.06] dark:text-indigo-400/[0.07]",
      formulaTitle: "Open AR Basis",
      formulaDesc:
        "Total unpaid balance across all active open invoices and approved debit memos, net of discounts, posted returns, approved credit memos, unfulfilled variances, and posted payments.",
      pills: [
        {
          label: "Open items",
          value: kpis.openInvoiceCount.toLocaleString("en-PH"),
        },
        {
          label: "Debtors",
          value: kpis.activeDebtorCount.toLocaleString("en-PH"),
        },
      ],
      rightVisual: null,
    },
    {
      key: "past-due-ar",
      label: "Past-due AR",
      value: formatPeso(kpis.pastDueAr),
      icon: AlertTriangle,
      cardClass: highOverdueRatio
        ? "border-rose-500/20 bg-gradient-to-br from-rose-500/[0.07] via-card to-card hover:border-rose-500/35 hover:shadow-rose-500/5"
        : "border-amber-500/20 bg-gradient-to-br from-amber-500/[0.07] via-card to-card hover:border-amber-500/35 hover:shadow-amber-500/5",
      topAccentClass: highOverdueRatio
        ? "from-rose-600 to-orange-500"
        : "from-amber-500 to-orange-500",
      iconBoxClass: highOverdueRatio
        ? "bg-rose-500/12 text-rose-700 ring-1 ring-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300"
        : "bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300",
      watermarkClass: highOverdueRatio
        ? "text-rose-500/[0.06] dark:text-rose-400/[0.07]"
        : "text-amber-500/[0.06] dark:text-amber-400/[0.07]",
      formulaTitle: "Past-Due AR Basis",
      formulaDesc:
        "Open AR items whose effective due date (dispatch date + credit terms, or invoice due date) is earlier than today's Manila business date.",
      pills: [
        {
          label: "Overdue",
          value: kpis.overdueInvoiceCount.toLocaleString("en-PH"),
        },
        {
          label: "Accounts",
          value: kpis.overdueCustomerCount.toLocaleString("en-PH"),
        },
      ],
      rightVisual: (
        <RadialShareRing
          percentage={kpis.pastDueSharePct}
          isHighRisk={highOverdueRatio}
        />
      ),
    },
    {
      key: "collections-month",
      label: "Collections this month",
      value: formatPeso(kpis.collectionsThisMonth),
      icon: Banknote,
      cardClass:
        "border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.07] via-card to-card hover:border-emerald-500/35 hover:shadow-emerald-500/5",
      topAccentClass: "from-emerald-600 to-teal-500",
      iconBoxClass:
        "bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300",
      watermarkClass: "text-emerald-500/[0.06] dark:text-emerald-400/[0.07]",
      formulaTitle: "Collections This Month Basis",
      formulaDesc:
        "Sum of all posted, non-cancelled collection receipts dated within the current calendar month, combining cash/bank/check collections plus BIR Form 2307 CWT.",
      pills: [
        {
          label: currentMonthLabel,
          value: `${kpis.monthlyReceiptCount.toLocaleString("en-PH")} rcpt(s)`,
        },
        ...(kpis.collectionsCwtAmount > 0
          ? [
              {
                label: "CWT",
                value: formatPesoCompact(kpis.collectionsCwtAmount),
              },
            ]
          : [
              {
                label: "Cash/Bank",
                value: formatPesoCompact(kpis.collectionsCashBankAmount),
              },
            ]),
      ],
      rightVisual: null,
    },
    {
      key: "checks-on-hand",
      label: "Checks on hand",
      value: formatPeso(kpis.checksOnHandAmount),
      icon: Landmark,
      cardClass:
        "border-sky-500/20 bg-gradient-to-br from-sky-500/[0.07] via-card to-card hover:border-sky-500/35 hover:shadow-sky-500/5",
      topAccentClass: "from-sky-600 to-cyan-500",
      iconBoxClass:
        "bg-sky-500/12 text-sky-700 ring-1 ring-sky-500/20 dark:bg-sky-500/15 dark:text-sky-300",
      watermarkClass: "text-sky-500/[0.06] dark:text-sky-400/[0.07]",
      formulaTitle: "Checks on Hand Basis",
      formulaDesc:
        "Received customer checks currently held in vault/register (Account 1030) and not yet deposited, cleared, bounced, or cancelled — split into Dated and Post-Dated (PDC).",
      pills: [
        {
          label: "Dated",
          value: kpis.datedCheckCount.toLocaleString("en-PH"),
        },
        {
          label: "Post-dated",
          value: kpis.postDatedCheckCount.toLocaleString("en-PH"),
        },
      ],
      rightVisual: null,
    },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((item) => {
        const Icon = item.icon;
        return (
          <Card
            key={item.key}
            className={`group relative gap-0 overflow-hidden py-0 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${item.cardClass}`}
          >
            {/* Top thin gradient accent bar */}
            <div
              className={`h-1 w-full bg-gradient-to-r opacity-85 ${item.topAccentClass}`}
            />

            {/* Decorative watermark icon */}
            <Icon
              className={`pointer-events-none absolute -right-3 -bottom-3 h-20 w-20 transition-transform duration-300 group-hover:scale-105 ${item.watermarkClass}`}
            />

            <CardContent className="relative z-10 space-y-2.5 px-4 py-3.5">
              {/* Top row: Icon + Label + Info Popover */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${item.iconBoxClass}`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="truncate text-[11px] font-bold tracking-wide uppercase text-muted-foreground">
                    {item.label}
                  </span>
                </div>

                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground/60 transition-colors hover:bg-muted hover:text-foreground"
                      title={`How ${item.label} is computed`}
                    >
                      <Info className="h-3.5 w-3.5" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    className="w-72 space-y-1.5 rounded-xl p-3.5 text-xs shadow-lg"
                  >
                    <div className="font-semibold text-foreground">
                      {item.formulaTitle}
                    </div>
                    <p className="leading-relaxed text-muted-foreground">
                      {item.formulaDesc}
                    </p>
                  </PopoverContent>
                </Popover>
              </div>

              {/* Middle row: Hero Value + Optional Radial Ring */}
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xl font-extrabold tracking-tight tabular-nums text-foreground xl:text-2xl">
                    {item.value}
                  </div>
                </div>
                {item.rightVisual}
              </div>

              {/* Bottom row: Crisp Breakdown Pills */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {item.pills.map((pill) => (
                  <span
                    key={pill.label}
                    className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-background/80 px-2 py-0.5 text-[11px] backdrop-blur-xs"
                  >
                    <span className="text-muted-foreground">{pill.label}:</span>
                    <span className="font-semibold tabular-nums text-foreground">
                      {pill.value}
                    </span>
                  </span>
                ))}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
