"use client";
import { useState } from "react";
import NextLink from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DETAIL_LABELS } from "../constants";
import { METHODS, type Asset, type LedgerEvent, type Part, type Portfolio } from "../types";
import { EventDialog } from "./EventDialog";
import { SaleDialog } from "./SaleDialog";
import { AssetValueChart } from "./AssetValueChart";
import { appraisalBefore, assetSeries, bookBefore, monthIndex, monthString, round, snapshot } from "../utils/engine";
import { formatMonth } from "../utils/dates";
import { formatMoney } from "../utils/format";
import { fiscalDepreciation } from "../utils/reporting";
import { ledgerPath } from "../navigation";
import { useConfirmation } from "../hooks/useConfirmation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableFooter } from "@/components/ui/table";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { LedgerTable } from "./LedgerTable";
import type { ColumnDef } from "@tanstack/react-table";

export function AssetDetails({ asset, portfolio, month, through, saving, readOnly, canRegisterBuilding, onClose, onExport, onSave, onRemove, onSavePortfolio, onDuplicate, onOpen, onChangeMonth }: {
  asset: Asset; portfolio: Portfolio; month: string; through: string; saving: boolean; readOnly?: boolean; canRegisterBuilding: boolean;
  onClose: () => void; onExport: () => void; onOpen: (id: string) => void; onChangeMonth: (month: string) => void;
  onSave: (asset: Asset) => Promise<boolean>; onRemove: () => void;
  onSavePortfolio: (portfolio: Portfolio) => Promise<boolean>; onDuplicate: () => void;
}) {
  void onRemove;
  const { confirm, confirmation } = useConfirmation();
  const [editingEvent, setEditingEvent] = useState<LedgerEvent>();
  const [editingPart, setEditingPart] = useState<Part>();
  const [creating, setCreating] = useState<LedgerEvent["kind"] | "improvement">();
  const [tab, setTab] = useState("overview");
  const [editingSale, setEditingSale] = useState(false);
  const value = snapshot(asset, portfolio.policies, month);
  const money = (n: number) => formatMoney(n, portfolio.policies.currency);
  const locked = (date: string) => !!portfolio.policies.lockThrough && date <= portfolio.policies.lockThrough;
  const canEdit = !readOnly;
  const building = asset.kind === "building";
  const tabs = building ? [["overview", "Overview"], ["parts", "Components & improvements"], ["impairment", "Impairments"], ["revaluation", "Revaluations"], ["repair", "Repairs & maintenance"], ["sale", "Sale / disposal"]]
    : [["overview", "Overview"], ["appraisal", "Appraisals"], ["sale", "Buildings & sale"]];
  const balances = new Map<string, { book: number; accumulated: number }>();
  assetSeries(asset, portfolio.policies, asset.sale && asset.sale.date <= month ? monthString(monthIndex(asset.sale.date) - 1) : month, balances);
  const saleValue = asset.sale ? snapshot(asset, portfolio.policies, asset.sale.date) : null;
  const createButton = (kind: NonNullable<typeof creating>, label: string) => canEdit && <Button size="sm" variant="outline" disabled={saving || !!asset.sale || (kind === "revaluation" && portfolio.policies.buildingModel !== "reval")} onClick={() => setCreating(kind)}>{label}</Button>;
  const linkedBuildings = portfolio.assets.filter(candidate => candidate.kind === "building" && candidate.landId === asset.id);
  const buildingColumns: ColumnDef<Asset>[] = [
    { accessorKey: "name", header: "Building", cell: ({ row }) => <button className="font-medium text-primary hover:underline" onClick={() => onOpen(row.original.id)}>{row.original.name}</button> },
    { accessorKey: "acquired", header: "In service", cell: ({ row }) => formatMonth(row.original.acquired) },
    { id: "book", accessorFn: row => snapshot(row, portfolio.policies, month).book, header: `Book value at ${formatMonth(month)}`, cell: ({ getValue }) => money(Number(getValue())) },
    { id: "status", accessorFn: row => snapshot(row, portfolio.policies, month).status, header: "Status", cell: ({ getValue }) => <Badge variant="outline">{String(getValue())}</Badge> },
  ];
  const appraisalRows = asset.events.filter(event => event.kind === "appraisal").sort((a, b) => a.date.localeCompare(b.date));
  const appraisalColumns: ColumnDef<LedgerEvent>[] = [
    { accessorKey: "date", header: "Month", cell: ({ row }) => formatMonth(row.original.date) },
    { accessorKey: "amount", header: "Fair value", cell: ({ row }) => money(row.original.amount) },
    { id: "before", header: "Market value before", cell: ({ row }) => money(appraisalBefore(asset, portfolio.policies, row.original.date)) },
    { id: "details", header: "Details", cell: ({ row }) => row.original.note || "—" },
    { id: "actions", header: "Actions", enableSorting: false, cell: ({ row }) => { const appraisal = row.original; const isLocked = locked(appraisal.date); return <div className="flex gap-1">{isLocked && <span className="text-xs text-muted-foreground">Locked through {formatMonth(portfolio.policies.lockThrough!)}</span>}<Button size="sm" variant="outline" disabled={saving || isLocked} onClick={() => setEditingEvent(appraisal)}>Edit</Button><Button size="sm" variant="outline" disabled={saving || isLocked} onClick={async () => { if (await confirm("Remove this appraisal?")) await onSave({ ...asset, events: asset.events.filter(event => event.id !== appraisal.id) }); }}>Remove</Button></div>; } },
  ];
  return <><Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-5xl">
     <DialogHeader><DialogTitle>{asset.name}</DialogTitle><DialogDescription>{portfolio.entities.find(e => e.id === asset.entityId)?.name} · {asset.location || "No location recorded"} · {building ? "In service" : "Acquired"} {formatMonth(asset.acquired)}</DialogDescription></DialogHeader>
     <div className="flex flex-wrap gap-2">
        {canEdit && <Button variant="outline" size="sm" disabled={saving || locked(asset.acquired)} onClick={onDuplicate}>Duplicate</Button>}
       <Button variant="outline" size="sm" onClick={onExport}>Asset PDF</Button>
     </div>
     <nav className="flex flex-wrap gap-1 border-b pb-2" aria-label="Asset sections">{tabs.map(([key, title]) => <Button key={key} size="sm" variant={tab === key ? "default" : "ghost"} aria-pressed={tab === key} onClick={() => setTab(key)}>{title}</Button>)}</nav>
     <div className="flex items-end gap-3"><label className="text-sm font-medium">Valuation month<Input aria-label="Valuation month" type="month" value={month} min={asset.acquired} max={through} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChangeMonth(event.target.value)} /></label></div>
     <div className={`grid gap-3 rounded-lg border p-4 ${building ? "sm:grid-cols-4 lg:grid-cols-6" : "sm:grid-cols-3"}`}>
       <div><p className="text-xs text-muted-foreground">{building ? "Book value" : "Market value"} · {formatMonth(month)}</p><p className="mt-1 text-xl font-semibold">{money(building ? value.book : value.market)}</p></div>
       {building && <><div><p className="text-xs text-muted-foreground">Cost basis</p><p className="mt-1 text-xl font-semibold">{money(value.cost)}</p></div><div><p className="text-xs text-muted-foreground">Accumulated depreciation</p><p className="mt-1 text-xl font-semibold">{money(value.accumulated)}</p></div><div><p className="text-xs text-muted-foreground">Depreciation this fiscal year</p><p className="mt-1 text-xl font-semibold">{money(fiscalDepreciation({ ...portfolio, assets: [asset] }, month))}</p></div><div><p className="text-xs text-muted-foreground">Remaining life</p><p className="mt-1 text-xl font-semibold">{(Math.max(0, ...asset.parts.map(part => part.life * 12 - (monthIndex(month) - monthIndex(part.date) + 1))) / 12).toFixed(1)} years</p></div></>}
       <div><p className="text-xs text-muted-foreground">{building ? "Measurement" : "Carrying amount"}</p><p className="mt-1 text-xl font-semibold">{building ? (portfolio.policies.buildingModel === "reval" ? "Revaluation" : "Cost") : money(value.carrying)}</p>{building ? <p className="text-xs text-muted-foreground">{METHODS[asset.method]} method</p> : null}</div>
       {!building && <div><p className="text-xs text-muted-foreground">Measurement</p><p className="mt-1 text-sm">{portfolio.policies.landModel === "reval" ? "Revaluation" : "Cost"} model</p><p className="text-xs text-muted-foreground">Growth: {asset.rate}% {asset.growth}</p></div>}
     </div>
    {tab === "overview" && <section className="space-y-4">
      <h3 className="font-semibold">Property details</h3>
      <div className="grid gap-3 sm:grid-cols-3">{Object.entries(asset.details).filter(([, v]) => v).map(([key, val]) => <div key={key}><p className="text-xs text-muted-foreground">{DETAIL_LABELS[key] ?? key}</p><p className="text-sm">{val}</p></div>)}</div>
      {!Object.values(asset.details).some(Boolean) && <p className="text-sm text-muted-foreground">No optional property details recorded.</p>}
        {asset.notes && <p className="whitespace-pre-wrap text-sm">{asset.notes}</p>}
        {!building && <div className="grid gap-3 sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Unrealized gain</p><p className="font-semibold">{money(value.market - asset.cost)}</p></div><div><p className="text-xs text-muted-foreground">Cost per sq m</p><p className="font-semibold">{asset.details.area && Number(asset.details.area) > 0 ? money(asset.cost / Number(asset.details.area)) : "—"}</p></div><div><p className="text-xs text-muted-foreground">Market value per sq m</p><p className="font-semibold">{asset.details.area && Number(asset.details.area) > 0 ? money(value.market / Number(asset.details.area)) : "—"}</p></div><div><p className="text-xs text-muted-foreground">Basis of estimate</p><p className="font-semibold">{asset.events.filter(event => event.kind === "appraisal" && event.date <= month).sort((a, b) => b.date.localeCompare(a.date))[0] ? `From ${formatMonth(asset.events.filter(event => event.kind === "appraisal" && event.date <= month).sort((a, b) => b.date.localeCompare(a.date))[0].date)} appraisal` : "Projected from cost"}</p></div></div>}
       {!building && value.status === "Held" && asset.cost > 0 && month > asset.acquired && asset.events.some(event => event.kind === "appraisal" && event.date <= month) && <p className="text-sm">Annualized growth since acquisition: {((Math.pow(value.market / asset.cost, 12 / (monthIndex(month) - monthIndex(asset.acquired))) - 1) * 100).toFixed(2)}%</p>}
       {!building && Number(asset.details.zonal) > 0 && Number(asset.details.area) > 0 && <div className="grid gap-3 sm:grid-cols-2"><div><p className="text-xs text-muted-foreground">Total zonal value</p><p className="font-semibold">{money(Number(asset.details.zonal) * Number(asset.details.area))}</p></div><div><p className="text-xs text-muted-foreground">Market estimate variance</p><p className="font-semibold">{money(value.market - Number(asset.details.zonal) * Number(asset.details.area))}</p></div></div>}
       <AssetValueChart asset={asset} portfolio={portfolio} month={month} through={through} onChangeMonth={onChangeMonth} />
    </section>}
    {tab === "parts" && <section className="space-y-3">
      <div className="flex justify-between gap-2"><h3 className="font-semibold">Components & improvements</h3>{createButton("improvement", "Add improvement")}</div>
        <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Component / improvement</TableHead><TableHead>In service</TableHead><TableHead>Cost</TableHead><TableHead>Life</TableHead><TableHead>Salvage</TableHead><TableHead>Accum. depr.</TableHead><TableHead>Book value</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader><TableBody>{asset.parts.map((part, partIndex) => { const balance = balances.get(part.id); const improvement = part.date > asset.acquired || asset.events.some(e => e.improvementId === part.id); const isLocked = locked(part.date); return <TableRow key={`${part.id}-${partIndex}`} className={isLocked ? "opacity-60" : undefined}><TableCell className="font-medium">{part.name}<div className="text-xs text-muted-foreground">{improvement ? "Improvement" : "Component"}{isLocked && ` · Locked through ${formatMonth(portfolio.policies.lockThrough!)}`}</div></TableCell><TableCell>{formatMonth(part.date)}</TableCell><TableCell>{money(part.cost)}</TableCell><TableCell>{part.life} yrs</TableCell><TableCell>{part.salvage}%</TableCell><TableCell>{money(balance?.accumulated ?? 0)}</TableCell><TableCell>{money(balance?.book ?? 0)}</TableCell><TableCell>{canEdit && improvement && !asset.events.some(e => e.improvementId === part.id) && <div className="flex gap-1"><Button size="sm" variant="outline" disabled={saving || isLocked} onClick={() => setEditingPart(part)}>Edit</Button><Button size="sm" variant="outline" disabled={saving || isLocked} onClick={async () => { if (await confirm("Remove this improvement?")) await onSave({ ...asset, parts: asset.parts.filter(p => p.id !== part.id) }); }}>Remove</Button></div>}</TableCell></TableRow>; })}</TableBody><TableFooter><TableRow><TableCell colSpan={2}>Totals</TableCell><TableCell>{money(asset.parts.reduce((sum, part) => sum + part.cost, 0))}</TableCell><TableCell colSpan={3} /><TableCell>{money([...balances.values()].reduce((sum, balance) => sum + balance.book, 0))}</TableCell><TableCell /></TableRow></TableFooter></Table></div>
       <p className="text-xs text-muted-foreground">Depreciation is calculated per component from its in-service month and capped at salvage value.</p>
    </section>}
    {["appraisal", "impairment", "revaluation", "repair"].includes(tab) && <section className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{tabs.find(([key]) => key === tab)?.[1]}</h3>{createButton(tab as LedgerEvent["kind"], `Record ${tab}`)}</div>
      {tab === "revaluation" && portfolio.policies.buildingModel !== "reval" && <p className="text-sm text-muted-foreground">Switch buildings to the revaluation model in Accounting policies to record revaluations. Existing records remain visible.</p>}
      {tab === "repair" && <p className="text-sm">Capitalization threshold: {money(portfolio.policies.capThreshold)}</p>}
         {tab === "appraisal" ? (appraisalRows.length ? <LedgerTable rows={appraisalRows} columns={appraisalColumns} label="Land appraisals" footer={{ date: "Totals", amount: money(appraisalRows.reduce((sum, row) => sum + row.amount, 0)) }} rowClassName={row => locked(row.date) ? "opacity-60" : undefined} /> : <p className="text-sm text-muted-foreground">None recorded.</p>) : asset.events.filter(e => e.kind === tab).sort((a, b) => a.date.localeCompare(b.date)).length > 0 ? <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Month</TableHead><TableHead>Amount</TableHead><TableHead>Book value before</TableHead><TableHead>Details</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader><TableBody>{asset.events.filter(e => e.kind === tab).sort((a, b) => a.date.localeCompare(b.date)).map((event, eventIndex) => { const isLocked = locked(event.date); return <TableRow key={`${event.id}-${eventIndex}`} className={isLocked ? "opacity-60" : undefined}><TableCell>{formatMonth(event.date)}</TableCell><TableCell className={event.kind === "impairment" ? "text-destructive" : undefined}>{event.kind === "impairment" ? money(-event.amount) : money(event.amount)}</TableCell><TableCell>{["impairment", "revaluation"].includes(event.kind) ? money(bookBefore(asset, portfolio.policies, event.date)) : "—"}</TableCell><TableCell>{event.kind === "repair" && <Badge variant="outline">{event.improvementId ? "Capitalized" : "Expensed"}</Badge>} {event.note}{event.vendor && ` · ${event.vendor}`}{isLocked && <span className="ml-2 text-xs text-muted-foreground">Locked through {formatMonth(portfolio.policies.lockThrough!)}</span>}</TableCell><TableCell>{canEdit && <div className="flex gap-1"><Button size="sm" variant="outline" disabled={saving || isLocked || (event.kind === "revaluation" && portfolio.policies.buildingModel !== "reval")} onClick={() => setEditingEvent(event)}>Edit</Button><Button size="sm" variant="outline" disabled={saving || isLocked} onClick={async () => { if (await confirm(`Remove this ${event.kind}?`)) await onSave({ ...asset, events: asset.events.filter(e => e.id !== event.id), parts: asset.parts.filter(p => p.id !== event.improvementId) }); }}>Remove</Button></div>}</TableCell></TableRow>; })}</TableBody><TableFooter><TableRow><TableCell>Totals</TableCell><TableCell>{money(asset.events.filter(e => e.kind === tab).reduce((sum, event) => sum + (event.kind === "impairment" ? -event.amount : event.amount), 0))}</TableCell><TableCell colSpan={3} /></TableRow></TableFooter></Table></div> : <p className="text-sm text-muted-foreground">None recorded.</p>}
    </section>}
    {tab === "sale" && <section className="space-y-4">
       {!building && <><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">Buildings on this land</h3><div className="flex flex-wrap gap-2">{canRegisterBuilding && <Button asChild size="sm" variant="outline"><NextLink prefetch={false} href={`${ledgerPath("building-register")}?landId=${encodeURIComponent(asset.id)}`}>Register building on this land</NextLink></Button>}<Button asChild size="sm" variant="outline"><NextLink prefetch={false} href={`${ledgerPath("combined")}?property=${encodeURIComponent(asset.id)}`}>Property schedule</NextLink></Button></div></div>
          {linkedBuildings.length ? <LedgerTable rows={linkedBuildings} columns={buildingColumns} label="Buildings on land" footer={{ name: "Totals", book: money(linkedBuildings.reduce((sum, building) => sum + snapshot(building, portfolio.policies, month).book, 0)) }} /> : <p className="text-sm text-muted-foreground">No buildings linked.</p>}</>}
      <h3 className="font-semibold">Sale / disposal</h3>
       {asset.sale && saleValue ? <Card><CardContent className="space-y-2 p-4"><p className="font-medium">Disposed in {formatMonth(asset.sale.date)}</p><p className="text-sm">Proceeds {money(asset.sale.price)} · Carrying amount {money(round(asset.sale.price - saleValue.gain))} · Gain / loss {money(saleValue.gain)}</p><p className="text-sm text-muted-foreground">{asset.sale.note}</p></CardContent></Card> : <p className="text-sm">Not sold. A sale stops further {building ? "depreciation" : "appreciation"}.</p>}
      {canEdit && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={saving || (!!asset.sale && locked(asset.sale.date))} onClick={() => setEditingSale(true)}>{asset.sale ? "Edit sale" : "Record sale"}</Button>{asset.sale && <Button size="sm" variant="outline" disabled={saving || locked(asset.sale.date)} onClick={async () => { if (await confirm("Undo this disposal? Linked building sales are retained.")) await onSave({ ...asset, sale: null }); }}>Undo sale</Button>}</div>}
    </section>}
    {canEdit && editingSale && <SaleDialog asset={asset} portfolio={portfolio} saving={saving} onSave={onSavePortfolio} onClose={() => setEditingSale(false)} />}
    {canEdit && (creating || editingEvent || editingPart) && <EventDialog key={editingEvent?.id ?? editingPart?.id ?? creating} asset={asset} existing={editingEvent} existingPart={editingPart} initialKind={creating} policies={portfolio.policies} saving={saving} onSave={onSave} onClose={() => { setCreating(undefined); setEditingEvent(undefined); setEditingPart(undefined); }} />}
   </DialogContent></Dialog>{confirmation}</>;
}
