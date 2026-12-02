import { useId, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface ChartPoint {
  period: string;
  actual: number | null;
  target: number | null;
}

export interface ChartForecast {
  enoughHistory: boolean;
  points: number[];
  band80: number[];
  band95: number[];
}

function fmtNum(value: number, dp = 1): string {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString("en-PH", {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
}

export type Tone = "success" | "warning" | "danger" | "info" | "primary" | "muted";

export const TONE_TEXT: Record<Tone, string> = {
  success: "text-emerald-700 dark:text-emerald-400",
  warning: "text-amber-700 dark:text-amber-400",
  danger: "text-rose-700 dark:text-rose-400",
  info: "text-sky-700 dark:text-sky-400",
  primary: "text-teal-700 dark:text-teal-400",
  muted: "text-muted-foreground",
};

export const TONE_FILL: Record<Tone, string> = {
  success: "bg-emerald-600 dark:bg-emerald-500",
  warning: "bg-amber-600 dark:bg-amber-500",
  danger: "bg-rose-600 dark:bg-rose-500",
  info: "bg-sky-600 dark:bg-sky-500",
  primary: "bg-teal-700 dark:bg-teal-500",
  muted: "bg-muted-foreground",
};

const shortMonth = (period: string) => {
  const [year, month] = period.split("-");
  const name = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(month) - 1];
  return name ? `${name} ${year.slice(2)}` : period;
};

export function Legend({ items }: { items: Array<{ label: string; className: string; dashed?: boolean }> }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn("inline-block h-0.5 w-3.5", item.className, item.dashed && "opacity-75")}
            style={
              item.dashed
                ? { backgroundImage: "repeating-linear-gradient(to right, currentColor 0 3px, transparent 3px 6px)" }
                : undefined
            }
          />
          {item.label}
        </span>
      ))}
    </div>
  );
}

const TONE_HEX: Record<Tone, string> = {
  success: "#059669",
  info: "#0284c7",
  warning: "#d97706",
  primary: "#0d9488",
  danger: "#e11d48",
  muted: "#64748b",
};

/** Twelve-month trend with gradient area fill and target line. */
export function Sparkline({
  points,
  tone = "primary",
  width = 124,
  height = 40,
  className,
  showLabels = false,
}: {
  points: ChartPoint[];
  tone?: Tone;
  width?: number;
  height?: number;
  className?: string;
  showLabels?: boolean;
}) {
  const gradientId = useId();
  const series = points.slice(-12).filter((point) => point.actual !== null);
  if (series.length === 0) return <span className="font-mono text-[11px] text-muted-foreground">—</span>;

  const color = TONE_HEX[tone];
  const padX = 4;
  const padTop = 5;
  const padBottom = 4;
  const baselineY = height - padBottom;
  const plotHeight = Math.max(1, height - padTop - padBottom);

  if (series.length === 1) {
    const pt = series[0];
    const val = pt.actual as number;
    const tgt = pt.target;
    const hasDiff = tgt !== null && tgt !== val;
    const min = hasDiff ? Math.min(val, tgt) : val;
    const max = hasDiff ? Math.max(val, tgt) : val;
    const span = max - min || 1;
    const ySingle = (v: number) =>
      hasDiff ? baselineY - ((v - min) / span) * plotHeight : padTop + plotHeight / 2;
    const dotX = width - padX - 2;
    const dotY = ySingle(val);
    const tgtY = tgt !== null ? ySingle(tgt) : null;

    return (
      <div className={cn("min-w-0", showLabels ? "w-full" : "inline-block")}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className={cn("overflow-visible", className ?? "h-[40px] w-[124px]")}
          aria-hidden
        >
          {tgtY !== null ? (
            <line
              x1={padX}
              x2={width - padX}
              y1={tgtY}
              y2={tgtY}
              stroke="currentColor"
              strokeWidth={1}
              strokeDasharray="3 2"
              className="text-muted-foreground/50"
            />
          ) : null}
          <circle cx={dotX} cy={dotY} r={5.5} fill={color} fillOpacity={0.2} />
          <circle cx={dotX} cy={dotY} r={2.5} fill={color} />
        </svg>
        {showLabels ? (
          <div className="mt-0.5 flex items-center justify-between font-mono text-[9.5px] tabular-nums text-muted-foreground/80">
            <span>{shortMonth(pt.period)}</span>
            <span>1 mo</span>
          </div>
        ) : null}
      </div>
    );
  }

  const values = series.map((point) => point.actual as number);
  const targets = series.map((point) => point.target).filter((value): value is number => value !== null);
  const all = targets.length > 0 ? [...values, ...targets] : values;
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || Math.abs(max) || 1;
  const x = (index: number) => padX + (index / Math.max(1, series.length - 1)) * (width - padX * 2);
  const y = (value: number) => baselineY - ((value - min) / span) * plotHeight;
  const path = values.map((value, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(" ");
  const area = `${path} L${x(values.length - 1).toFixed(1)} ${baselineY.toFixed(1)} L${x(0).toFixed(1)} ${baselineY.toFixed(1)} Z`;
  const lastX = x(values.length - 1);
  const lastY = y(values[values.length - 1]);
  const firstPeriod = series[0]?.period;
  const lastPeriod = series[series.length - 1]?.period;

  return (
    <div className={cn("min-w-0", showLabels ? "w-full" : "inline-block")}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={cn("overflow-visible", className ?? "h-[40px] w-[124px]")}
        aria-hidden
      >
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="0" y1={padTop} x2="0" y2={baselineY}>
            <stop offset="0%" stopColor={color} stopOpacity={0.18} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gradientId})`} />
        {targets.length > 0 ? (
          <path
            d={series
              .map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(point.target ?? values[index]).toFixed(1)}`)
              .join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={1}
            strokeDasharray="3 2"
            className="text-muted-foreground/50"
          />
        ) : null}
        <path d={path} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={lastX} cy={lastY} r={4.5} fill={color} fillOpacity={0.2} />
        <circle cx={lastX} cy={lastY} r={2.2} fill={color} />
      </svg>
      {showLabels && firstPeriod && lastPeriod ? (
        <div className="mt-0.5 flex items-center justify-between font-mono text-[9.5px] tabular-nums text-muted-foreground/80">
          <span>{shortMonth(firstPeriod)}</span>
          <span>{shortMonth(lastPeriod)}</span>
        </div>
      ) : null}
    </div>
  );
}

/** Full trend chart with tolerance band, target dashed rule, actual line, and 3-month forecast cone. */
export function TrendChart({
  points,
  dp = 1,
  height = 208,
  tone = "primary",
  bandPct,
  forecast,
}: {
  points: ChartPoint[];
  dp?: number;
  height?: number;
  tone?: Tone;
  bandPct?: number;
  forecast?: ChartForecast | null;
}) {
  const history = points.filter((point) => point.actual !== null || point.target !== null).slice(-18);
  if (history.length < 2) {
    return <p className="px-1 py-6 text-center text-sm text-muted-foreground">Not enough readings to draw a trend.</p>;
  }

  const forward = forecast?.enoughHistory ? forecast.points : [];
  const width = 600;
  const left = 52;
  const right = 24;
  const top = 12;
  const bottom = 26;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const total = history.length + forward.length;

  const values: number[] = [];
  for (const point of history) {
    if (point.actual !== null) values.push(point.actual);
    if (point.target !== null) values.push(point.target);
  }
  if (bandPct && history.some((point) => point.target !== null)) {
    for (const point of history) if (point.target !== null) values.push(point.target * (1 + bandPct), point.target * (1 - bandPct));
  }
  if (forecast?.enoughHistory) {
    forecast.points.forEach((value, index) => {
      values.push(value, value + (forecast.band95[index] ?? 0), value - (forecast.band95[index] ?? 0));
    });
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min || Math.abs(max) || 1) * 0.08;
  const lo = min - pad;
  const hi = max + pad;

  const x = (index: number) => left + (total <= 1 ? 0 : (index / (total - 1)) * plotWidth);
  const y = (value: number) => top + plotHeight - ((value - lo) / (hi - lo)) * plotHeight;
  const line = (series: Array<number | null>, from: number) =>
    series
      .map((value, index) => (value === null ? null : `${from + index === 0 ? "M" : "L"}${x(from + index).toFixed(1)} ${y(value).toFixed(1)}`))
      .filter(Boolean)
      .join(" ");

  const actualPath = line(
    history.map((point) => point.actual),
    0,
  );
  const targetPath = line(
    history.map((point) => point.target),
    0,
  );
  const forecastPath =
    forward.length > 0 ? line([history[history.length - 1]?.actual ?? null, ...forward], history.length - 1) : "";

  const band = bandPct
    ? (() => {
        const upper = history
          .map((point, index) => (point.target === null ? null : `${x(index).toFixed(1)} ${y(point.target * (1 + bandPct)).toFixed(1)}`))
          .filter(Boolean);
        const lower = history
          .map((point, index) => (point.target === null ? null : `${x(index).toFixed(1)} ${y(point.target * (1 - bandPct)).toFixed(1)}`))
          .filter(Boolean)
          .reverse();
        return upper.length > 1 && lower.length > 1 ? `${upper.join(" L")} L${lower.join(" L")} Z` : "";
      })()
    : "";

  const cone = (bands: number[]) => {
    if (!forecast || bands.length === 0) return "";
    const upper = forward.map((value, index) => `${x(history.length - 1 + index + 1).toFixed(1)} ${y(value + (bands[index] ?? 0)).toFixed(1)}`);
    const lower = forward
      .map((value, index) => `${x(history.length - 1 + index + 1).toFixed(1)} ${y(value - (bands[index] ?? 0)).toFixed(1)}`)
      .reverse();
    const start = `${x(history.length - 1).toFixed(1)} ${y(history[history.length - 1]?.actual ?? forward[0]).toFixed(1)}`;
    return `${start} L${upper.join(" L")} L${lower.join(" L")} Z`;
  };

  const cone95 = forecast ? cone(forecast.band95) : "";
  const cone80 = forecast ? cone(forecast.band80) : "";
  const gridlines = 4;

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }} role="img" aria-label="Reading against target by month">
        {Array.from({ length: gridlines + 1 }, (_, index) => {
          const value = lo + ((hi - lo) * index) / gridlines;
          const gy = y(value);
          return (
            <g key={index}>
              <line x1={left} x2={width - right} y1={gy} y2={gy} stroke="currentColor" strokeWidth={0.5} className="text-border" />
              <text x={left - 6} y={gy + 3} textAnchor="end" fontSize={9} fill="currentColor" className="font-mono text-muted-foreground tabular-nums">
                {fmtNum(value, dp)}
              </text>
            </g>
          );
        })}

        {band ? <path d={band} fill="currentColor" className="text-teal-700/10 dark:text-teal-400/10" /> : null}
        {cone95 ? <path d={cone95} fill="currentColor" className="text-amber-600/10 dark:text-amber-400/10" /> : null}
        {cone80 ? <path d={cone80} fill="currentColor" className="text-amber-600/20 dark:text-amber-400/20" /> : null}

        {targetPath ? (
          <path d={targetPath} fill="none" stroke="currentColor" strokeWidth={1.1} strokeDasharray="5 4" className="text-teal-700/80 dark:text-teal-400/80" />
        ) : null}
        {actualPath ? <path d={actualPath} fill="none" stroke="currentColor" strokeWidth={2} className="text-foreground" /> : null}
        {forecastPath ? (
          <path d={forecastPath} fill="none" stroke="currentColor" strokeWidth={1.8} strokeDasharray="4 3" className="text-amber-600 dark:text-amber-400" />
        ) : null}

        {history.map((point, index) =>
          point.actual === null ? null : (
            <circle key={point.period} cx={x(index)} cy={y(point.actual)} r={2.6} fill="currentColor" className={TONE_TEXT[index === history.length - 1 ? tone : "muted"]}>
              <title>{`${shortMonth(point.period)}: ${fmtNum(point.actual, dp)}${point.target !== null ? ` · target ${fmtNum(point.target, dp)}` : ""}`}</title>
            </circle>
          ),
        )}
        {forward.map((value, index) => (
          <circle key={`f${index}`} cx={x(history.length + index)} cy={y(value)} r={2.2} fill="none" stroke="currentColor" strokeWidth={1.4} className="text-amber-600 dark:text-amber-400">
            <title>{`Forecast +${index + 1}: ${fmtNum(value, dp)}`}</title>
          </circle>
        ))}

        {history.map((point, index) =>
          index % 2 === 0 || index === history.length - 1 ? (
            <text key={`l${point.period}`} x={x(index)} y={height - 8} textAnchor="middle" fontSize={9} fill="currentColor" className="text-muted-foreground">
              {shortMonth(point.period)}
            </text>
          ) : null,
        )}
        {forward.map((_, index) =>
          index === forward.length - 1 ? (
            <text key={`fl${index}`} x={x(history.length + index)} y={height - 8} textAnchor="middle" fontSize={9} fill="currentColor" className="text-amber-600 dark:text-amber-400">
              {`+${index + 1}`}
            </text>
          ) : null,
        )}
      </svg>
      <Legend
        items={[
          { label: "Reading", className: "bg-foreground" },
          ...(targetPath ? [{ label: "Target", className: "bg-teal-700 dark:bg-teal-400", dashed: true }] : []),
          ...(band ? [{ label: "Tolerance", className: "bg-teal-700/25 dark:bg-teal-400/25" }] : []),
          ...(forecastPath ? [{ label: "Forecast", className: "bg-amber-600 dark:bg-amber-400", dashed: true }] : []),
          ...(forecast?.band95.length ? [{ label: "80-95% range", className: "bg-amber-600/30 dark:bg-amber-400/30" }] : []),
        ]}
      />
    </div>
  );
}

/** Horizontal bars with label and right-aligned tabular figure. */
export function BarList({
  rows,
  dp = 1,
  unit,
  className,
}: {
  rows: Array<{ label: string; value: number; note?: string; tone?: Tone; emphasis?: boolean }>;
  dp?: number;
  unit?: string;
  className?: string;
}) {
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((row) => Math.abs(row.value)), 1e-9);

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {rows.map((row) => (
        <div key={row.label} className="grid grid-cols-[minmax(72px,1.1fr)_minmax(0,1fr)_auto] items-center gap-2 text-xs sm:grid-cols-[minmax(96px,150px)_minmax(0,1fr)_96px]">
          <span className={cn("truncate", row.emphasis ? "font-semibold text-foreground" : "text-muted-foreground")} title={row.label}>
            {row.label}
          </span>
          <span className="relative h-4 overflow-hidden rounded-sm bg-muted/60">
            <span
              className={cn("absolute inset-y-1 left-0 rounded-sm", TONE_FILL[row.tone ?? "primary"])}
              style={{ width: `${Math.max(1.5, (Math.abs(row.value) / max) * 100)}%` }}
            />
          </span>
          <span className={cn("text-right font-mono tabular-nums", row.emphasis ? "font-semibold text-foreground" : "text-muted-foreground")}>
            {fmtNum(row.value, dp)}
            {unit ? <span className="ml-0.5 text-[11px] text-muted-foreground">{unit}</span> : null}
            {row.note ? <span className="ml-1 text-[11px] text-muted-foreground">{row.note}</span> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Vertical bridge columns with optional scale-break indicator (`⫽`) on total bars. */
export function BridgeBars({
  steps,
  dp = 1,
  unit,
  showBreak = false,
}: {
  steps: Array<{ label: string; value: number; tone?: Tone; total?: boolean }>;
  dp?: number;
  unit?: string;
  showBreak?: boolean;
}) {
  if (steps.length === 0) return null;
  const max = Math.max(...steps.map((step) => Math.abs(step.value)), 1e-9);

  return (
    <div className="flex h-[182px] items-stretch gap-1.5 pt-1">
      {steps.map((step) => (
        <div key={step.label} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {fmtNum(step.value, dp)}
            {unit ?? ""}
          </span>
          <span
            className={cn("relative w-full max-w-14 rounded-t-sm", TONE_FILL[step.tone ?? "primary"], !step.total && "opacity-80")}
            style={{ height: `${Math.max(2, (Math.abs(step.value) / max) * 108)}px` }}
            title={`${step.label}: ${fmtNum(step.value, dp)}${unit ?? ""}`}
          >
            {showBreak && step.total ? (
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-2 text-center font-mono text-[9px] font-bold leading-none text-background/90"
              >
                ⫽
              </span>
            ) : null}
          </span>
          <span className="h-7 text-center text-[11px] leading-tight text-muted-foreground">{step.label}</span>
        </div>
      ))}
    </div>
  );
}

export function StackBar({
  segments,
  height = 8,
  legend = false,
}: {
  segments: Array<{ label: string; value: number; tone: Tone }>;
  height?: number;
  legend?: boolean;
}) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return <span className="font-mono text-[11px] text-muted-foreground">—</span>;

  return (
    <div className="space-y-1.5">
      <div
        className="flex w-full overflow-hidden rounded-sm bg-muted"
        style={{ height }}
        role="img"
        aria-label={segments
          .filter((segment) => segment.value > 0)
          .map((segment) => `${segment.label} ${segment.value}`)
          .join(", ")}
      >
        {segments.map((segment) =>
          segment.value === 0 ? null : (
            <span
              key={segment.label}
              className={TONE_FILL[segment.tone]}
              style={{ width: `${(segment.value / total) * 100}%` }}
              title={`${segment.label}: ${segment.value}`}
            />
          ),
        )}
      </div>
      {legend ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {segments.map((segment) => (
            <span key={segment.label} className="flex items-center gap-1.5">
              <span aria-hidden className={cn("h-2 w-2 rounded-full", TONE_FILL[segment.tone])} />
              {segment.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Meter({ value, tone = "primary", height = 6 }: { value: number; tone?: Tone; height?: number }) {
  return (
    <span className="block w-full overflow-hidden rounded-sm bg-muted" style={{ height }}>
      <span className={cn("block h-full rounded-sm", TONE_FILL[tone])} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </span>
  );
}

export function HeatCell({ tone, children, strong }: { tone: Tone; children?: ReactNode; strong?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-full w-full items-center justify-center rounded-sm px-1.5 py-1 font-mono text-[11px] tabular-nums",
        TONE_TEXT[tone],
        strong ? "bg-muted font-semibold" : "bg-muted/50",
      )}
    >
      {children}
    </span>
  );
}
