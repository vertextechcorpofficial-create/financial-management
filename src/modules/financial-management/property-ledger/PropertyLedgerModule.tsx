"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import NextLink from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, Trash2, Upload } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useConfirmation } from "./hooks/useConfirmation";
import { METHODS, type Asset } from "./types";
import { LEDGER_PAGES, ledgerPage, ledgerPath, type LedgerPage } from "./navigation";
import { assetSeries, monthIndex, monthString, portfolioSeries, schedule, snapshot, type Snapshot } from "./utils/engine";
import { fiscalDepreciation, heldValue, linkedPropertyAssets, propertyGroups, reportRows, reviewFlags, type ScheduleRow } from "./utils/reporting";
import { exportExcel, exportPdf } from "./utils/exports";
import { copyText } from "./utils/clipboard";
import { AssetDialog, Field, newAsset, selectClass } from "./components/AssetDialog";
import { AssetDetails } from "./components/AssetDetails";
import { PoliciesPanel } from "./components/PoliciesPanel";
import { ImportDialog } from "./components/ImportDialog";
import { newLedgerId as duplicateId } from "./utils/id";
import { LedgerTable } from "./components/LedgerTable";
import { PortfolioToolbar } from "./components/PortfolioToolbar";
import { MetricGrid, ValuationControls } from "./components/ReportPrimitives";
import { usePropertyLedgerContext } from "./providers/PropertyLedgerProvider";
import { formatMonth } from "./utils/dates";
import { formatMoney, reduction } from "./utils/format";
import { ScheduleAssetPicker } from "./components/ScheduleAssetPicker";

const flowKeys = ["additions", "depreciation", "impairment", "appreciation", "revaluation", "repairs", "proceeds", "gain", "buildingDisposals", "landDisposals", "disposals"] as const;
function fiscalYear(month: string, start: number) { return Math.floor((monthIndex(month) - start + 1) / 12) + (start === 1 ? 0 : 1); }
function fiscalStart(year: number, start: number) { return monthString((year - (start === 1 ? 0 : 1)) * 12 + start - 1); }
const csv = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;

function Link(props: React.ComponentProps<typeof NextLink>) {
  const { state } = usePropertyLedgerContext();
  if (!state?.allowedPages?.includes(ledgerPage(String(props.href)))) return null;
  return <NextLink {...props} prefetch={false} />;
}

export function PropertyLedgerModule({ view = "dashboard" }: { view?: LedgerPage }) {
  return <Suspense fallback={<Skeleton className="h-72" />}><LedgerWorkspace view={view} /></Suspense>;
}
function LedgerWorkspace({ view }: { view: LedgerPage }) {
  const router = useRouter();
  const params = useSearchParams();
  const { state, loading, saving, error, refresh, save, month, setMonth, through, entity, tag, setTag } = usePropertyLedgerContext();
  const { confirm, confirmation } = useConfirmation();
  const [query, setQuery] = useState("");
  const [granularity, setGranularity] = useState<"monthly" | "quarterly" | "annual" | "custom">("annual");
  const [selectedScheduleAsset, setScheduleAsset] = useState(() => params.get("property") ? `property:${params.get("property")}` : "");
  const [periodMonth, setPeriodMonth] = useState(() => Number(month.slice(5)) || 1);
  const [periodYear, setPeriodYear] = useState(() => Number(month.slice(0, 4)) || new Date().getFullYear());
  const [periodQuarter, setPeriodQuarter] = useState(1);
  const [customFrom, setCustomFrom] = useState(month);
  const [customTo, setCustomTo] = useState(through);
  const [breakdown, setBreakdown] = useState<"totals" | "asset">(() => params.get("property") ? "asset" : "totals");
  const [editing, setEditing] = useState<Asset | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const portfolio = state?.portfolio;
  useEffect(() => { if (view === "combined" && !params.get("property")) setScheduleAsset(""); }, [entity, view, params]);
  const linkedLandId = params.get("landId");
  const linkedDraft = useMemo(() => {
    const land = portfolio?.assets.find(a => a.id === linkedLandId && a.kind === "land");
    return view === "building-register" && land ? { ...newAsset("building", land.entityId), landId: land.id, tags: [...land.tags], location: land.location } : null;
  }, [portfolio, linkedLandId, view]);
  const filtered = useMemo(() => portfolio ? { ...portfolio, assets: portfolio.assets.filter(a => (!entity || a.entityId === entity) && (!tag || a.tags.includes(tag))) } : null, [portfolio, entity, tag]);
  const kind = view === "building-depreciation" ? "building" : view === "land-appreciation" ? "land" : "all";
  const propertyShortcut = view === "combined" && selectedScheduleAsset.startsWith("property:");
  const schedulePortfolioBase = propertyShortcut ? portfolio : filtered;
  const schedulePortfolio = useMemo(() => view === "combined" && schedulePortfolioBase ? { ...schedulePortfolioBase, assets: linkedPropertyAssets(schedulePortfolioBase.assets) } : schedulePortfolioBase, [view, schedulePortfolioBase]);
  const scheduleAssets = schedulePortfolio?.assets.filter(asset => kind === "all" || asset.kind === kind) ?? [];
  const scheduleGroups = kind === "all" ? propertyGroups(scheduleAssets) : undefined;
  const scheduleAsset = scheduleGroups?.some(group => group.id === selectedScheduleAsset) || scheduleAssets.some(asset => asset.id === selectedScheduleAsset) ? selectedScheduleAsset : "";
  const selectedGroup = scheduleGroups?.find(group => group.id === scheduleAsset);
  const earliest = (schedulePortfolio ?? filtered)?.assets.map(a => a.acquired).sort()[0] ?? month;
  const startYear = fiscalYear(earliest, portfolio?.policies.fyStart ?? 1);
  const endYear = Math.max(startYear, fiscalYear(through, portfolio?.policies.fyStart ?? 1));
  const years = Array.from({ length: endYear - startYear + 1 }, (_, index) => startYear + index);
  const period = useMemo(() => {
    const fyStart = portfolio?.policies.fyStart ?? 1;
    if (granularity === "monthly") { const selected = `${periodYear}-${String(periodMonth).padStart(2, "0")}`; return { from: selected, to: selected }; }
    if (granularity === "quarterly") { const first = monthIndex(fiscalStart(periodYear, fyStart)) + (periodQuarter - 1) * 3; return { from: monthString(first), to: monthString(first + 2) }; }
    if (granularity === "annual") { const from = fiscalStart(periodYear, fyStart); return { from, to: monthString(monthIndex(from) + 11) }; }
    return { from: customFrom <= customTo ? customFrom : customTo, to: customFrom <= customTo ? customTo : customFrom };
  }, [customFrom, customTo, granularity, periodMonth, periodQuarter, periodYear, portfolio?.policies.fyStart]);
  const from = period.from;
  const to = period.to;
  const calculationThrough = monthIndex(through) >= monthIndex(to) ? through : to;
  const rows = useMemo(() => schedulePortfolio ? reportRows(schedulePortfolio, kind, calculationThrough, granularity === "custom" ? "monthly" : granularity, from, scheduleAsset, breakdown) : [], [schedulePortfolio, kind, calculationThrough, granularity, from, scheduleAsset, breakdown]);
  const totals = useMemo(() => schedulePortfolio ? reportRows(schedulePortfolio, kind, calculationThrough, granularity === "custom" ? "monthly" : granularity, from, scheduleAsset, "totals") : [], [schedulePortfolio, kind, calculationThrough, granularity, from, scheduleAsset]);
  const chartData = useMemo(() => filtered ? portfolioSeries(filtered, through).map(row => ({ ...row, total: row.book + row.market })) : [], [filtered, through]);
  if (loading && !state) return <div className="space-y-4" aria-busy="true"><Skeleton className="h-10" /><Skeleton className="h-20" /><Skeleton className="h-72" /></div>;
  if (error) return <Alert variant="destructive"><AlertTitle>Property Ledger unavailable</AlertTitle><AlertDescription><p>{error}</p><Button className="mt-3" variant="outline" onClick={refresh} disabled={loading}>Retry connection</Button></AlertDescription></Alert>;
  if (!state || !portfolio || !filtered) return null;

  const money = (n: number) => formatMoney(n, portfolio.policies.currency);
  const compact = (n: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: portfolio.policies.currency, notation: "compact", maximumFractionDigits: 1 }).format(n);
  const area = (n: number) => `${n.toLocaleString("en-PH", { maximumFractionDigits: 2 })} sq m`;
  const percent = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
  const entityName = (id: string) => portfolio.entities.find(e => e.id === id)?.name ?? "Unknown entity";
  const values = filtered.assets.map(asset => ({ asset, value: snapshot(asset, portfolio.policies, month) }));
  const sum = (key: keyof Pick<Snapshot, "book" | "market" | "accumulated" | "cost" | "carrying">) => values.reduce((s, item) => s + item.value[key], 0);
  const held = values.filter(item => item.value.status === "Held");
  const flags = reviewFlags(filtered, month);
  const lockMonth = portfolio.policies.lockThrough;
  const today = new Date().toISOString().slice(0, 7);
  const staleLock = !!lockMonth && monthIndex(today) - monthIndex(lockMonth) > 2;
  const selected = portfolio.assets.find(a => a.id === selectedId);
  const isSchedule = ["building-depreciation", "land-appreciation", "combined"].includes(view);
  const registerKind = view === "land-register" ? "land" : "building";
  const readOnly = view !== "land-register" && view !== "building-register";
  const canRegister = !readOnly && (state.canManage || state.editPages?.includes(view) === true);
  const registerAssets = filtered.assets.filter(a => a.kind === registerKind);
  const matchingAssets = registerAssets.filter(a => `${a.name} ${a.location} ${a.tags.join(" ")} ${Object.values(a.details).join(" ")} ${portfolio.assets.find(l => l.id === a.landId)?.name ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const registerHeld = registerAssets.filter(a => snapshot(a, portfolio.policies, month).status === "Held");
  const registerCost = registerHeld.reduce((s, a) => s + snapshot(a, portfolio.policies, month).cost, 0);
  const registerValue = registerHeld.reduce((s, a) => s + heldValue(a, portfolio, month), 0);
  const register = (assetKind: Asset["kind"]) => setEditing(newAsset(assetKind, entity || portfolio.entities[0].id));

  async function saveAsset(asset: Asset) {
    return save({ ...portfolio!, assets: portfolio!.assets.some(a => a.id === asset.id) ? portfolio!.assets.map(a => a.id === asset.id ? asset : a) : [...portfolio!.assets, asset] });
  }
  async function removeAsset(asset: Asset) {
    if (asset.sale) { toast.error("Sold assets cannot be deleted."); return; }
    if (portfolio!.policies.lockThrough && (asset.acquired <= portfolio!.policies.lockThrough || asset.parts.some(part => part.date <= portfolio!.policies.lockThrough!) || asset.events.some(event => event.date <= portfolio!.policies.lockThrough!))) {
      toast.error(`Books are locked through ${formatMonth(portfolio!.policies.lockThrough)}. Unlock before deleting this registration.`);
      return;
    }
    if (portfolio!.assets.some(a => a.landId === asset.id)) { toast.error("Unlink buildings on this land before removing it"); return; }
    if (await confirm(`Delete ${asset.name}? This registration will be removed, and the deletion will remain in change history.`)) if (await save({ ...portfolio!, assets: portfolio!.assets.filter(a => a.id !== asset.id) })) setSelectedId("");
  }
  async function download(format: "xlsx" | "pdf", asset?: Asset) {
    setExporting(true);
    try {
      // Asset PDFs need access to linked buildings, independent of the group filter.
      const selectedExportIds = selectedGroup?.assetIds ?? (scheduleAsset ? [scheduleAsset] : null);
      const exported = asset ? portfolio! : isSchedule && selectedExportIds ? { ...schedulePortfolio!, assets: schedulePortfolio!.assets.filter(item => selectedExportIds.includes(item.id)) } : isSchedule ? schedulePortfolio! : filtered!;
      const report = asset ? schedule(assetSeries(asset, portfolio!.policies, through), "annual", portfolio!.policies.fyStart) : isSchedule ? rows : schedule(portfolioSeries(exported, through), "annual", portfolio!.policies.fyStart);
      const fields = scheduleFields();
      const exportedSchedule = isSchedule && !asset ? {
          headers: fields.map(c => c.title),
          body: [...rows.map(row => fields.map(c => scheduleValue(row, c.id))), ...(rows.length ? [fields.map(c => {
            if (c.id === "month") return "Total / closing";
            if (c.id === "assetName") return "";
            if (c.id === "total") return (closing?.book ?? 0) + (closing?.market ?? 0);
            const key = c.id as keyof Snapshot;
            const raw = (flowKeys as readonly string[]).includes(key)
              ? totals.reduce((sum, row) => sum + Number(row[key]), 0)
              : Number((key.startsWith("opening") ? opening : closing)?.[key] ?? 0);
            return ["depreciation", "impairment", "buildingDisposals", "landDisposals"].includes(key) ? reduction(raw) : raw;
          })] : [])],
        } : undefined;
      if (format === "xlsx") await exportExcel(exported, month, report, exportedSchedule);
      else await exportPdf(exported, month, report, asset, exportedSchedule);
    } catch { toast.error("Export failed. Please retry."); }
    finally { setExporting(false); }
  }
  const title = LEDGER_PAGES.find(p => p.slug === view)!.heading;
  function scheduleValue(row: ScheduleRow, key: string) {
    if (kind === "all" && ((row.assetKind === "land" && ["depreciation", "impairment", "accumulated", "book"].includes(key)) ||
      (row.assetKind === "building" && ["market", "appreciation"].includes(key)))) return undefined;
    const value = row[key as keyof ScheduleRow];
    if (key === "month" && typeof value === "string") return formatMonth(value);
    return typeof value === "number" && ["depreciation", "impairment", "buildingDisposals", "landDisposals"].includes(key) ? reduction(value) : value;
  }
  const valueColumn = (key: keyof Snapshot | "total", heading: string, negative = false): ColumnDef<ScheduleRow> => ({ id: key, accessorFn: row => scheduleValue(row, key), header: heading, cell: cell => {
    const value = cell.getValue<number | undefined>();
    return value === undefined ? "" : money(negative ? reduction(value) : value);
  } });
  const scheduleColumns: ColumnDef<ScheduleRow>[] = [{ accessorKey: "month", header: "Period", cell: cell => formatMonth(cell.getValue<string>()) }, ...(breakdown === "asset" ? [{ accessorKey: "assetName", header: "Asset" }] : []), ...(breakdown === "totals" ? [{ accessorKey: "count", header: kind === "building" ? "Buildings held" : kind === "land" ? "Parcels held" : "Assets held" }] : [])];
  if (kind === "building") scheduleColumns.push(valueColumn("openingBook", "Opening book value"), valueColumn("additions", "Additions"), valueColumn("depreciation", "Depreciation", true), valueColumn("impairment", "Impairment", true), ...(portfolio.policies.buildingModel === "reval" ? [valueColumn("revaluation", "Revaluation")] : []), valueColumn("buildingDisposals", "Disposals (book value)", true), valueColumn("book", "Closing book value"), valueColumn("accumulated", "Accumulated depreciation"), ...(portfolio.policies.buildingModel === "reval" ? [valueColumn("surplus", "Revaluation surplus")] : []), valueColumn("proceeds", "Sale proceeds"), valueColumn("gain", "Gain / loss on sale"), valueColumn("repairs", "Repairs expensed"));
  else if (kind === "land") scheduleColumns.push(valueColumn("openingMarket", "Opening market value"), valueColumn("additions", "Additions (cost)"), valueColumn("appreciation", "Appreciation"), valueColumn("landDisposals", "Disposals (value)", true), valueColumn("market", "Closing market value"), valueColumn("landCost", "Cost basis"), valueColumn("carrying", portfolio.policies.landModel === "reval" ? "Carrying amount (revalued)" : "Carrying amount (cost)"), ...(portfolio.policies.landModel === "reval" ? [valueColumn("surplus", "Revaluation surplus / deficit")] : []), valueColumn("proceeds", "Sale proceeds"), valueColumn("gain", "Gain / loss on sale"));
  else scheduleColumns.push(valueColumn("additions", "Additions"), valueColumn("depreciation", "Depreciation", true), valueColumn("impairment", "Impairment", true), valueColumn("accumulated", "Accumulated depreciation"), valueColumn("book", "Building book value"), valueColumn("appreciation", "Land appreciation"), valueColumn("market", "Land market value"), valueColumn("proceeds", "Sale proceeds"), valueColumn("gain", "Gain / loss on sale"), valueColumn("total", "Total value"));
  const closing = totals.at(-1), opening = totals[0];
  const footer: Record<string, React.ReactNode> = { month: "Total / closing", count: closing?.count ?? 0 };
  if (closing && opening) {
    for (const [key, n] of Object.entries(closing)) if (typeof n === "number") footer[key] = money(n);
    footer.count = closing.count; footer.openingBook = money(opening.openingBook); footer.openingMarket = money(opening.openingMarket);
    for (const key of flowKeys) footer[key] = money(totals.reduce((s, row) => s + row[key], 0) * (["depreciation", "impairment", "buildingDisposals", "landDisposals"].includes(key) ? -1 : 1));
  }
  function scheduleFields() {
    return scheduleColumns.map(column => ({ id: "id" in column && column.id ? column.id : "accessorKey" in column ? String(column.accessorKey) : "", title: String(column.header) }));
  }
  async function copySchedule() {
    const keys = scheduleFields();
    try { await copyText([keys.map(c => csv(c.title)).join(","), ...rows.map(row => keys.map(c => csv(scheduleValue(row, c.id))).join(",")), ...(rows.length ? [keys.map(c => csv(footer[c.id])).join(",")] : [])].join("\r\n")); toast.success("Schedule copied as CSV"); } catch { toast.error("Clipboard unavailable"); }
  }
  const nameColumn: ColumnDef<Asset> = { accessorKey: "name", header: registerKind === "land" ? "Land" : "Building", cell: ({ row }) => <div className="min-w-40"><button className="text-left font-medium text-primary hover:underline" onClick={() => setSelectedId(row.original.id)}>{row.original.name}</button><p className="mt-1 text-xs text-muted-foreground">{[entity ? "" : entityName(row.original.entityId), row.original.tags.join(", ")].filter(Boolean).join(" · ")}</p></div> };
  const statusColumn: ColumnDef<Asset> = { id: "status", accessorFn: asset => snapshot(asset, portfolio.policies, month).status, header: "Status", cell: cell => <Badge variant="outline">{cell.getValue<string>()}</Badge> };
   const actionsColumn: ColumnDef<Asset> = { id: "actions", header: "Actions", enableSorting: false, cell: ({ row }) => { const asset = row.original; const locked = !!portfolio.policies.lockThrough && (asset.acquired <= portfolio.policies.lockThrough || asset.parts.some(part => part.date <= portfolio.policies.lockThrough!) || asset.events.some(event => event.date <= portfolio.policies.lockThrough!)); const blocked = !!asset.sale || locked; return <div className="flex gap-1"><Button variant="outline" size="sm" disabled={saving || !canRegister} onClick={() => setEditing(asset)}>Edit</Button><Button variant="outline" size="sm" aria-label={`Delete ${asset.name}`} title={asset.sale ? "Sold assets cannot be deleted" : locked ? `Books are locked through ${formatMonth(portfolio.policies.lockThrough!)}` : "Delete registration"} disabled={saving || !canRegister || blocked} onClick={() => void removeAsset(asset)}><Trash2 className="size-4" /><span className="sr-only">Delete</span></Button></div>; } };
  const registerColumns: ColumnDef<Asset>[] = registerKind === "land" ? [nameColumn, { accessorKey: "location", header: "Location" }, { accessorKey: "acquired", header: "Acquired", cell: cell => formatMonth(cell.getValue<string>()) }, { id: "area", accessorFn: a => Number(a.details.area || 0), header: "Lot area", cell: cell => area(cell.getValue<number>()) }, { id: "title", accessorFn: a => a.details.titleNo || "—", header: "Title no." }, { accessorKey: "cost", header: "Cost", cell: cell => money(cell.getValue<number>()) }, { id: "rate", accessorFn: a => a.rate, header: "Rate / yr", cell: cell => `${cell.getValue<number>()}%` }, { id: "market", accessorFn: a => snapshot(a, portfolio.policies, month).market, header: "Market value", cell: cell => money(cell.getValue<number>()) }, statusColumn, actionsColumn] : [nameColumn, { id: "land", accessorFn: a => portfolio.assets.find(l => l.id === a.landId)?.name || "—", header: "Land" }, { accessorKey: "acquired", header: "In service", cell: cell => formatMonth(cell.getValue<string>()) }, { id: "area", accessorFn: a => Number(a.details.floorArea || 0), header: "Floor area", cell: cell => area(cell.getValue<number>()) }, { id: "method", accessorFn: a => METHODS[a.method], header: "Method" }, { id: "parts", accessorFn: a => a.parts.length, header: "Parts" }, { id: "cost", accessorFn: a => snapshot(a, portfolio.policies, month).cost, header: "Cost basis", cell: cell => money(cell.getValue<number>()) }, { id: "book", accessorFn: a => snapshot(a, portfolio.policies, month).book, header: "Book value", cell: cell => money(cell.getValue<number>()) }, statusColumn, actionsColumn];
  return <div className="mx-auto max-w-[1280px] space-y-4" data-ledger-page={view}>
      <PortfolioToolbar portfolio={portfolio} assets={filtered.assets} onOpen={setSelectedId} showAssetPickers={view === "dashboard"} singleEntity={view === "accounting-policies"} readOnly={view !== "accounting-policies"} exporting={exporting} onExport={format => void download(format)} />
     <header className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold tracking-tight">{title}</h1>{tag && <Badge variant="secondary">Group: {tag}</Badge>}{portfolio.policies.lockThrough && <Badge variant="outline">Locked through {formatMonth(portfolio.policies.lockThrough)}</Badge>}</div>
       {view === "dashboard" && <Button asChild variant="outline"><Link href={ledgerPath("combined")}>Open schedule</Link></Button>}
        {(view === "land-register" || view === "building-register") && <div className="flex gap-2"><Button disabled={saving || !canRegister} onClick={() => register(registerKind)}><Plus className="size-4" />Register {registerKind}</Button><Button variant="outline" disabled={saving || !canRegister} onClick={() => setImporting(true)}><Upload className="size-4" />Paste from Excel</Button></div>}
        {isSchedule && <Button variant="outline" disabled={!rows.length} onClick={() => void copySchedule()}>Copy as CSV</Button>}
      </header>

    {view === "dashboard" && <section className="space-y-4" aria-label="Portfolio overview" data-testid="dashboard-sections">
       <Card data-section="attention"><CardHeader className="py-4"><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle className="text-sm">Needs attention</CardTitle><CardDescription>As of {formatMonth(month)}</CardDescription></div></CardHeader>{(flags.length > 0 || staleLock) && <CardContent className="space-y-2 pt-0">
        {[...flags.filter(f => f.level !== "Missing info"), ...(staleLock ? [{ asset: undefined, level: "Review", note: `Books are locked only through ${formatMonth(lockMonth)}` }] : []), ...flags.filter(f => f.level === "Missing info")].slice(0, 8).map((flag, index) => flag.asset ? <button key={index} className="flex w-full flex-wrap items-center gap-3 rounded-md border p-2 text-left text-sm hover:bg-accent" onClick={() => setSelectedId(flag.asset!.id)}><Badge variant="outline">{flag.level}</Badge><span><b>{flag.asset.name}</b> — {flag.note}</span></button> : <p key={index} className="rounded-md border p-2 text-sm"><Badge variant="outline">Review</Badge> {flag.note}</p>)}
        {flags.length + Number(staleLock) > 8 && <p className="text-sm text-muted-foreground">and {flags.length + Number(staleLock) - 8} more</p>}
      </CardContent>}</Card>
       <MetricGrid metrics={[{ label: "Building book value", value: money(sum("book")), hint: `As of ${formatMonth(month)} · ${held.filter(a => a.asset.kind === "building").length} buildings held` }, { label: "Accumulated depreciation", value: money(sum("accumulated")), hint: `${compact(fiscalDepreciation(filtered, month))} depreciation in the fiscal year` }, { label: "Land value", value: money(sum("market")), hint: "Market projection, separate from carrying amount" }, { label: "Total value", value: money(sum("book") + sum("market")), hint: `${held.length} assets held · ${sum("cost") ? percent((sum("book") + sum("market") - sum("cost")) / sum("cost") * 100) : "0%"} vs. cost` }]} />
       {!portfolio.assets.length && <Card><CardHeader><CardTitle>Register your land and buildings</CardTitle><CardDescription>Open the dedicated register to add land parcels and buildings.</CardDescription></CardHeader><CardContent className="flex flex-wrap gap-2"><Button asChild><Link href={ledgerPath("land-register")}>Open land register</Link></Button><Button asChild variant="outline"><Link href={ledgerPath("building-register")}>Open building register</Link></Button></CardContent></Card>}
       <Card data-section="value-chart"><CardHeader><CardTitle className="text-sm">Value over time</CardTitle></CardHeader><CardContent><div className="h-72" role="img" aria-label="Portfolio building book value, land value and total value by month" data-testid="property-value-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" /><XAxis dataKey="month" minTickGap={45} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} tickFormatter={value => value.slice(0, 4)} /><YAxis width={60} tickFormatter={n => new Intl.NumberFormat("en", { notation: "compact" }).format(n)} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} /><Tooltip labelFormatter={value => formatMonth(String(value))} formatter={n => money(Number(n))} contentStyle={{ backgroundColor: "hsl(var(--popover))", borderColor: "hsl(var(--border))", borderRadius: 8 }} /><Legend iconType="plainline" /><ReferenceLine x={month} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" /><Line dataKey="book" name="Building book value" stroke="hsl(var(--primary))" dot={false} strokeWidth={2} isAnimationActive={false} /><Line dataKey="market" name="Land value" stroke="hsl(var(--warning))" dot={false} strokeWidth={2} isAnimationActive={false} /><Line dataKey="total" name="Total" stroke="hsl(var(--success))" dot={false} strokeWidth={2} isAnimationActive={false} /></LineChart></ResponsiveContainer></div><ValuationControls earliest={earliest} /></CardContent></Card>
       <Card data-section="asset-values"><CardHeader><CardTitle className="text-sm">Value by asset · {formatMonth(month)}</CardTitle><CardDescription>Buildings at book value · Land at projected market value</CardDescription></CardHeader><CardContent className="space-y-3">{[...held].sort((a, b) => heldValue(b.asset, portfolio, month) - heldValue(a.asset, portfolio, month)).map(({ asset, value }, assetIndex) => { const n = asset.kind === "land" ? value.market : value.book; const max = Math.max(1, ...held.map(v => v.asset.kind === "land" ? v.value.market : v.value.book)); return <button key={`${asset.id}-${assetIndex}`} className="grid w-full min-w-0 grid-cols-[minmax(90px,180px)_minmax(0,1fr)] items-center gap-3 text-left" onClick={() => setSelectedId(asset.id)}><span className="truncate text-sm" title={asset.name}>{asset.name}</span><span className="flex min-w-0 items-center gap-2"><span className={asset.kind === "land" ? "h-4 min-w-0 rounded-sm bg-warning" : "h-4 min-w-0 rounded-sm bg-primary"} style={{ width: `${Math.max(1, n / max * 70)}%` }} /><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{compact(n)}</span></span></button>; })}{!held.length && <p className="text-sm text-muted-foreground">No assets held on this date.</p>}</CardContent></Card>
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2" data-section="register-summaries">{(["land", "building"] as const).map(assetKind => { const list = values.filter(a => a.asset.kind === assetKind && a.value.status === "Held"); return <Card key={assetKind} className="min-w-0"><CardHeader><div className="flex items-center justify-between gap-2"><CardTitle className="text-sm">{assetKind === "land" ? "Land register" : "Building register"}</CardTitle><Link className="text-sm text-primary hover:underline" href={ledgerPath(assetKind === "land" ? "land-register" : "building-register")}>Open →</Link></div></CardHeader><CardContent className="grid grid-cols-2 gap-4 text-sm">{[[assetKind === "land" ? "Parcels held" : "Buildings held", `${list.length} of ${filtered.assets.filter(a => a.kind === assetKind).length}`], [assetKind === "land" ? "Market value" : "Book value", money(list.reduce((s, item) => s + (assetKind === "land" ? item.value.market : item.value.book), 0))], [assetKind === "land" ? "Cost" : "Cost basis", money(list.reduce((s, item) => s + item.value.cost, 0))], [assetKind === "land" ? "Lot area" : "Floor area", area(list.reduce((s, item) => s + Number(item.asset.details[assetKind === "land" ? "area" : "floorArea"] || 0), 0))]].map(([label, value]) => <div key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 font-semibold">{value}</p></div>)}</CardContent></Card>; })}</div>
       <Card data-section="groups"><CardHeader><CardTitle className="text-sm">Groups · {formatMonth(month)}</CardTitle><CardDescription>Click a group to filter the portfolio. Assets with several tags count in each group.</CardDescription></CardHeader><CardContent><Table aria-label="Property groups"><TableHeader><TableRow>{["Group", "Land", "Buildings", "Building book value", "Land value", "Total value"].map(h => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader><TableBody>{[...new Set(portfolio.assets.filter(a => !entity || a.entityId === entity).flatMap(a => a.tags))].sort().map(group => { const list = portfolio.assets.filter(a => (!entity || a.entityId === entity) && a.tags.includes(group)); const bv = list.filter(a => a.kind === "building").reduce((s, a) => s + heldValue(a, portfolio, month), 0); const lv = list.filter(a => a.kind === "land").reduce((s, a) => s + heldValue(a, portfolio, month), 0); return <TableRow key={group} data-state={tag === group ? "selected" : undefined}><TableCell><button className="font-medium text-primary hover:underline" onClick={() => setTag(tag === group ? "" : group)}>{group}</button></TableCell><TableCell>{list.filter(a => a.kind === "land").length}</TableCell><TableCell>{list.filter(a => a.kind === "building").length}</TableCell><TableCell>{money(bv)}</TableCell><TableCell>{money(lv)}</TableCell><TableCell>{money(bv + lv)}</TableCell></TableRow>; })}</TableBody></Table></CardContent></Card>
    </section>}

    {(view === "land-register" || view === "building-register") && <section className="space-y-4" aria-label={title}>
       <MetricGrid metrics={[{ label: registerKind === "land" ? "Parcels registered" : "Buildings registered", value: String(registerAssets.length), hint: `${registerHeld.length} held · ${registerAssets.filter(a => a.sale && a.sale.date <= month).length} sold · as of ${formatMonth(month)}` }, { label: registerKind === "land" ? "Total cost" : "Total cost basis", value: money(registerCost), hint: `Assets held on ${formatMonth(month)}` }, { label: registerKind === "land" ? "Market value" : "Book value", value: money(registerValue), hint: registerCost ? `${percent((registerValue - registerCost) / registerCost * 100)} vs. cost` : "No cost recorded" }, { label: registerKind === "land" ? "Total lot area" : "Total floor area", value: area(registerHeld.reduce((s, a) => s + Number(a.details[registerKind === "land" ? "area" : "floorArea"] || 0), 0)), hint: registerKind === "land" ? `${registerAssets.reduce((s, a) => s + a.events.length, 0)} appraisals recorded` : `${registerAssets.reduce((s, a) => s + a.parts.filter(p => p.date > a.acquired).length, 0)} improvements recorded` }]} />
       <Card><CardHeader><div className="flex flex-wrap items-center justify-between gap-3"><CardTitle className="text-sm">{matchingAssets.length} {registerKind === "land" ? "parcels" : "buildings"} · values as of {formatMonth(month)}</CardTitle><Input aria-label={registerKind === "land" ? "Search land register" : "Search building register"} placeholder={`Search ${registerKind === "land" ? "land" : "buildings"}`} className="w-60" value={query} onChange={e => setQuery(e.target.value)} /></div></CardHeader><CardContent><LedgerTable key={`${view}:${query}:${entity}:${tag}`} rows={matchingAssets} columns={registerColumns} label={`${registerKind} register`} /><ValuationControls earliest={earliest} /></CardContent></Card>
    </section>}

    {isSchedule && <section className="space-y-4" aria-label={title}>
       <Card><CardContent className="flex flex-wrap items-end gap-5 pt-5"><div><p className="mb-2 text-sm font-medium">Period</p><div role="group" aria-label="Period" className="flex flex-wrap gap-1">{(["monthly", "quarterly", "annual", "custom"] as const).map(g => <Button key={g} size="sm" variant={granularity === g ? "default" : "outline"} aria-pressed={granularity === g} onClick={() => setGranularity(g)}>{g === "annual" ? "Annually" : g === "monthly" ? "Monthly" : g === "quarterly" ? "Quarterly" : "Custom"}</Button>)}</div></div>{granularity === "monthly" && <><Field label="Month"><select className={`${selectClass} w-32`} value={periodMonth} onChange={e => setPeriodMonth(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{new Date(2024, i, 1).toLocaleString("en", { month: "long" })}</option>)}</select></Field><Field label="Year"><select className={`${selectClass} w-24`} value={periodYear} onChange={e => setPeriodYear(Number(e.target.value))}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></Field></>}{granularity === "quarterly" && <><Field label="Quarter"><select className={`${selectClass} w-32`} value={periodQuarter} onChange={e => setPeriodQuarter(Number(e.target.value))}>{["Q1 (Jan–Mar)", "Q2 (Apr–Jun)", "Q3 (Jul–Sep)", "Q4 (Oct–Dec)"].map((label, i) => <option key={label} value={i + 1}>{label}</option>)}</select></Field><Field label="Fiscal year"><select className={`${selectClass} w-24`} value={periodYear} onChange={e => setPeriodYear(Number(e.target.value))}>{years.map(y => <option key={y} value={y}>FY {y}</option>)}</select></Field></>}{granularity === "annual" && <Field label="Fiscal year"><select className={`${selectClass} w-24`} value={periodYear} onChange={e => setPeriodYear(Number(e.target.value))}>{years.map(y => <option key={y} value={y}>FY {y}</option>)}</select></Field>}{granularity === "custom" && <><Field label="From"><Input type="month" value={customFrom} onChange={e => setCustomFrom(e.target.value)} /></Field><Field label="To"><Input type="month" value={customTo} onChange={e => setCustomTo(e.target.value)} /></Field></>}<Field label="Asset"><ScheduleAssetPicker assets={scheduleAssets} groups={scheduleGroups} kind={kind} value={scheduleAsset} onChange={setScheduleAsset} /></Field><div><p className="mb-2 text-sm font-medium">Breakdown</p><div role="group" aria-label="Breakdown" className="flex gap-1"><Button size="sm" variant={breakdown === "totals" ? "default" : "outline"} aria-pressed={breakdown === "totals"} onClick={() => setBreakdown("totals")}>Totals</Button><Button size="sm" variant={breakdown === "asset" ? "default" : "outline"} aria-pressed={breakdown === "asset"} onClick={() => setBreakdown("asset")}>By asset</Button></div></div></CardContent></Card>
         <Card><CardHeader><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle className="text-sm">{title} · {granularity === "annual" ? "Annual" : granularity === "monthly" ? "Monthly" : granularity === "quarterly" ? "Quarterly" : "Custom"} · {selectedGroup?.label ?? (scheduleAsset ? schedulePortfolio?.assets.find(a => a.id === scheduleAsset)?.name : `All ${kind === "all" ? "properties" : kind === "land" ? "land" : "buildings"}`)}</CardTitle><CardDescription>{rows.length} rows · {formatMonth(from)} – {formatMonth(to)}</CardDescription></div></CardHeader><CardContent><LedgerTable key={`${view}:${granularity}:${breakdown}:${scheduleAsset}:${entity}:${tag}:${from}:${to}`} rows={breakdown === "asset" ? rows.slice(0, 2000) : rows} columns={scheduleColumns} label={title} footer={footer} />{breakdown === "asset" && rows.length > 2000 && <p className="text-xs text-muted-foreground">Showing the first 2,000 rows. CSV and Excel include all {rows.length} rows.</p>}<p className="mt-4 text-xs leading-relaxed text-muted-foreground">Flows (additions, depreciation, appreciation and sales) are period totals. Balances are the period’s last month. Opening values are the preceding month’s close. Depreciation starts in each component’s in-service month. Estimates only — not an appraisal or tax advice; no general-ledger entries are posted.</p></CardContent></Card>
      </section>}
      {view === "accounting-policies" && <PoliciesPanel key={`${state.revision}:${entity}:${tag}`} portfolio={portfolio} canManage={state.canManage} saving={saving} scopeLabel={`${entityName(entity)} · ${tag || "All groups"}`} onSave={save} />}
       {selected && <AssetDetails key={selected.id} asset={selected} portfolio={portfolio} month={month} through={through} saving={saving} readOnly={!canRegister || selected.kind !== registerKind} canRegisterBuilding={state.canManage || state.editPages?.includes("building-register") === true} onOpen={setSelectedId} onChangeMonth={setMonth} onClose={() => setSelectedId("")} onExport={() => void download("pdf", selected)} onSave={saveAsset} onSavePortfolio={save} onRemove={() => void removeAsset(selected)} onDuplicate={() => {
      const partIds = new Map(selected.parts.map(p => [p.id, duplicateId()]));
      setEditing({ ...selected, id: duplicateId(), version: 1, name: `${selected.name.slice(0, 113)} (copy)`, sale: null,
        parts: selected.parts.map(p => ({ ...p, id: partIds.get(p.id)! })),
        events: selected.events.map(e => ({ ...e, id: duplicateId(), improvementId: e.improvementId ? partIds.get(e.improvementId) : undefined })),
      });
     }} />}
    {canRegister && (editing || linkedDraft) && <AssetDialog key={(editing || linkedDraft)!.id} initial={(editing || linkedDraft)!} portfolio={portfolio} saving={saving} onClose={() => { setEditing(null); if (linkedLandId) router.replace(ledgerPath("building-register")); }} onSave={saveAsset} />}
    {canRegister && importing && <ImportDialog kind={registerKind} entityId={entity || portfolio.entities[0].id} existing={portfolio.assets} lockThrough={portfolio.policies.lockThrough} saving={saving} onClose={() => setImporting(false)} onSave={assets => save({ ...portfolio, assets: [...portfolio.assets, ...assets] })} />}
    {confirmation}
  </div>;
}
