"use client";

import { useMemo, useState } from "react";

import { cn, formatCurrency, formatNumber } from "@/lib/utils";

import type { ScatterPoint } from "../types";

const BUCKETS = [
  { key: "same-day", label: "Same day", maxDays: 0 },
  { key: "1-2-days", label: "1–2 days", maxDays: 2 },
  { key: "3-5-days", label: "3–5 days", maxDays: 5 },
  { key: "6-10-days", label: "6–10 days", maxDays: 10 },
  { key: "11-20-days", label: "11–20 days", maxDays: 20 },
  { key: "21-plus-days", label: "21+ days", maxDays: Number.POSITIVE_INFINITY },
] as const;

type BucketKey = (typeof BUCKETS)[number]["key"];

type Bucket = {
  key: BucketKey;
  label: string;
  issued: number;
  received: number;
  issuedAmount: number;
  receivedAmount: number;
  total: number;
  amount: number;
};

function bucketFor(days: number): BucketKey {
  const safeDays = Number.isFinite(days) ? Math.max(0, Math.floor(days)) : 0;
  const found = BUCKETS.find((bucket) => safeDays <= bucket.maxDays);
  return (found ?? BUCKETS[0]).key;
}

function niceScale(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const rawStep = Math.max(1, Math.ceil(max / 4));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((candidate) => candidate >= rawStep) ?? rawStep;
  const top = step * 4;
  return { top, ticks: [0, step, step * 2, step * 3, top] };
}

/**
 * Cleared checks grouped by days to clear and split by Issued / Received.
 * Histogram replaces the old amount-vs-days scatter so overlap, zero-day rows and
 * slow outliers stay readable; hover/focus shows the bucket details and click pins it.
 */
export function ClearingTimeChart({
  points,
  average,
}: {
  points: ScatterPoint[];
  average: number | null;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);

  const buckets = useMemo<Bucket[]>(() => {
    const byKey = new Map(
      BUCKETS.map((bucket) => [
        bucket.key,
        { key: bucket.key, label: bucket.label, issued: 0, received: 0, issuedAmount: 0, receivedAmount: 0 },
      ]),
    );
    for (const point of points) {
      const bucket = byKey.get(bucketFor(point.days));
      if (!bucket) continue;
      const amount = Number.isFinite(point.amount) ? point.amount : 0;
      if (point.direction === "ISSUED") {
        bucket.issued += 1;
        bucket.issuedAmount += amount;
      } else {
        bucket.received += 1;
        bucket.receivedAmount += amount;
      }
    }
    return BUCKETS.map((definition) => {
      const bucket = byKey.get(definition.key)!;
      return {
        ...bucket,
        total: bucket.issued + bucket.received,
        amount: bucket.issuedAmount + bucket.receivedAmount,
      };
    });
  }, [points]);

  const totalChecks = points.length;
  const maxCount = Math.max(...buckets.map((bucket) => bucket.total), 0);
  const { top, ticks } = niceScale(maxCount);
  const sameDay = buckets[0]?.total ?? 0;
  const overTen = (buckets[4]?.total ?? 0) + (buckets[5]?.total ?? 0);
  const slowest = [...buckets].reverse().find((bucket) => bucket.total > 0) ?? buckets[0];
  const shownIndex = activeIndex ?? pinnedIndex;
  const shown = shownIndex !== null ? buckets[shownIndex] ?? null : null;

  const defaultInsight = (
    <>
      <strong className="font-semibold text-foreground">
        {formatNumber(sameDay)} of {formatNumber(totalChecks)} checks cleared the same day.
      </strong>{" "}
      The slowest bucket is {slowest.label} ({formatNumber(slowest.total)}{" "}
      {slowest.total === 1 ? "check" : "checks"}, {formatCurrency(slowest.amount)}).
    </>
  );

  const selectedInsight = shown ? (
    shown.total === 0 ? (
      <>
        <strong className="font-semibold text-foreground">{shown.label}: no cleared checks.</strong> Nothing cleared in this
        bucket during the selected period.
      </>
    ) : (
      <>
        <strong className="font-semibold text-foreground">
          {shown.label}: {formatNumber(shown.total)} {shown.total === 1 ? "check" : "checks"} · {formatCurrency(shown.amount)}.
        </strong>{" "}
        Issued {formatNumber(shown.issued)} ({formatCurrency(shown.issuedAmount)}) · Received {formatNumber(shown.received)} (
        {formatCurrency(shown.receivedAmount)}). Click again to clear.
      </>
    )
  ) : null;

  const averageLabel =
    average === null ? null : Number.isInteger(average) ? average.toFixed(0) : average.toFixed(1);

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-[3px] bg-primary" aria-hidden="true" />
            Issued
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-[3px] bg-info" aria-hidden="true" />
            Received
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
          {averageLabel !== null ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 tabular-nums">
              Avg <strong className="font-semibold text-foreground">{averageLabel} days</strong>
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 tabular-nums">
            <strong className="font-semibold text-foreground">{formatNumber(totalChecks)}</strong> cleared
          </span>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div className="grid h-full min-h-0 grid-cols-[24px_minmax(0,1fr)] gap-1.5">
          <div className="relative mt-4" aria-hidden="true">
            {ticks.map((tick) => (
              <span
                key={tick}
                className="absolute right-0 translate-y-1/2 text-[10px] leading-none tabular-nums text-muted-foreground"
                style={{ bottom: `${(tick / top) * 100}%` }}
              >
                {tick}
              </span>
            ))}
          </div>

          <div
            className="relative mt-4 border-b border-border"
            role="img"
            aria-label={`Cleared checks by time to clear: ${buckets
              .map((bucket) => `${bucket.label}: ${bucket.total}`)
              .join(", ")}.`}
          >
            {ticks.slice(1, -1).map((tick) => (
              <span
                key={tick}
                className="pointer-events-none absolute left-0 right-0 border-t border-dashed border-border/70"
                style={{ bottom: `${(tick / top) * 100}%` }}
                aria-hidden="true"
              />
            ))}

            <div className="absolute inset-0 grid grid-cols-6 gap-1.5 sm:gap-2.5">
              {buckets.map((bucket, index) => {
                const heightPercent = maxCount > 0 ? (bucket.total / top) * 100 : 0;
                const selected = pinnedIndex === index;
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    className={cn(
                      "relative flex h-full min-w-0 flex-col items-center justify-end rounded-md px-0.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                      selected && "bg-muted/45",
                    )}
                    aria-label={`${bucket.label}: ${bucket.total} cleared ${bucket.total === 1 ? "check" : "checks"}, ${formatCurrency(bucket.amount)}. Issued ${bucket.issued}, received ${bucket.received}.`}
                    aria-pressed={selected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseLeave={() => setActiveIndex(null)}
                    onFocus={() => setActiveIndex(index)}
                    onBlur={() => setActiveIndex(null)}
                    onClick={() => setPinnedIndex((current) => (current === index ? null : index))}
                  >
                    <span
                      className={cn(
                        "pointer-events-none absolute left-1/2 -translate-x-1/2 text-[10px] font-semibold leading-none tabular-nums",
                        bucket.total === 0 ? "text-muted-foreground/80" : "text-foreground",
                        selected && "text-primary",
                      )}
                      style={{ bottom: bucket.total === 0 ? "3px" : `calc(${heightPercent}% + 4px)` }}
                    >
                      {bucket.total}
                    </span>
                    {bucket.total > 0 ? (
                      <span
                        className="flex w-[min(38px,78%)] flex-col-reverse overflow-hidden rounded-t-[5px] ring-1 ring-inset ring-border/60 transition-[transform,filter] duration-150 hover:brightness-105"
                        style={{ height: `${heightPercent}%` }}
                      >
                        {bucket.issued > 0 ? (
                          <span
                            className="w-full shrink-0 bg-primary"
                            style={{ height: `${(bucket.issued / bucket.total) * 100}%` }}
                          />
                        ) : null}
                        {bucket.received > 0 ? (
                          <span
                            className="w-full shrink-0 bg-info shadow-[inset_0_1px_0_hsl(var(--card)/0.55)]"
                            style={{ height: `${(bucket.received / bucket.total) * 100}%` }}
                          />
                        ) : null}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="ml-[30px] mt-1 grid grid-cols-6 gap-1.5 text-center text-[9.5px] leading-tight text-muted-foreground sm:gap-2.5 sm:text-[10.5px]">
          {buckets.map((bucket) => (
            <span key={bucket.key} className="min-w-0">
              {bucket.label}
            </span>
          ))}
        </div>

        {shown ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute right-1 top-0 z-20 w-[190px] max-w-[78%] rounded-lg border border-border bg-popover px-2.5 py-2 text-[10.5px] leading-snug text-popover-foreground shadow-lg"
          >
            <p className="text-[9.5px] font-semibold uppercase tracking-wide text-muted-foreground">{shown.label}</p>
            <p className="mt-0.5 tabular-nums">
              <strong className="font-semibold">{formatNumber(shown.total)}</strong>{" "}
              {shown.total === 1 ? "check" : "checks"} · {formatCurrency(shown.amount)}
            </p>
            <div className="mt-1.5 space-y-0.5 border-t border-border/70 pt-1.5 text-[10px] text-muted-foreground">
              <p className="flex items-center gap-1.5 tabular-nums">
                <span className="size-1.5 rounded-[2px] bg-primary" aria-hidden="true" />
                Issued <strong className="font-semibold text-foreground">{formatNumber(shown.issued)}</strong> ·{" "}
                {formatCurrency(shown.issuedAmount)}
              </p>
              <p className="flex items-center gap-1.5 tabular-nums">
                <span className="size-1.5 rounded-[2px] bg-info" aria-hidden="true" />
                Received <strong className="font-semibold text-foreground">{formatNumber(shown.received)}</strong> ·{" "}
                {formatCurrency(shown.receivedAmount)}
              </p>
            </div>
            <p className="mt-1 text-[9.5px] text-muted-foreground">
              {totalChecks > 0 ? Math.round((shown.total / totalChecks) * 100) : 0}% of cleared checks
            </p>
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[10px] leading-snug text-muted-foreground">
        <span
          className="hidden size-5 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary sm:inline-flex"
          aria-hidden="true"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 3v18h18" />
            <path d="m7 14 4-4 3 2 5-6" />
          </svg>
        </span>
        <p className="line-clamp-2 min-w-0 flex-1" title={shown ? undefined : `Slowest: ${slowest.label}`}>
          {selectedInsight ?? defaultInsight}
        </p>
        <span
          className={cn(
            "hidden shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold tabular-nums sm:inline-flex",
            overTen === 0
              ? "border-success/30 bg-success/10 text-success"
              : "border-warning/30 bg-warning/10 text-warning",
          )}
        >
          {overTen === 0 ? "No checks over 10 days" : `${formatNumber(overTen)} over 10 days`}
        </span>
      </div>
    </div>
  );
}
