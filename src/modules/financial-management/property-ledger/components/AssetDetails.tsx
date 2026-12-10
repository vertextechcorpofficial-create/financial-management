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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function AssetDetails({ asset, portfolio, month, through, saving, readOnly, canRegisterBuilding, onClose, onEdit, onExport, onSave, onRemove, onSavePortfolio, onDuplicate, onOpen, onChangeMonth }: {
  asset: Asset; portfolio: Portfolio; month: string; through: string; saving: boolean; readOnly?: boolean; canRegisterBuilding: boolean;
  onClose: () => void; onEdit: () => void; onExport: () => void; onOpen: (id: string) => void; onChangeMonth: (month: string) => void;
  onSave: (asset: Asset) => Promise<boolean>; onRemove: () => void;
  onSavePortfolio: (portfolio: Portfolio) => Promise<boolean>; onDuplicate: () => void;
}) {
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
  return <><Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-5xl">
     <DialogHeader><DialogTitle>{asset.name}</DialogTitle><DialogDescription>{portfolio.entities.find(e => e.id === asset.entityId)?.name} · {asset.location || "No location recorded"} · {building ? "In service" : "Acquired"} {formatMonth(asset.acquired)}</DialogDescription></DialogHeader>
    <div className="flex flex-wrap gap-2">
       {canEdit && <><Button variant="outline" size="sm" disabled={saving} onClick={onEdit}>Edit details</Button><Button variant="outline" size="sm" disabled={saving || locked(asset.acquired)} onClick={onDuplicate}>Duplicate</Button><Button variant="outline" size="sm" disabled={saving || locked(asset.acquired)} onClick={onRemove}>Remove registration</Button></>}
      <Button variant="outline" size="sm" onClick={onExport}>Asset PDF</Button>
    </div>
    <nav className="flex flex-wrap gap-1 border-b pb-2" aria-label="Asset sections">{tabs.map(([key, title]) => <Button key={key} size="sm" variant={tab === key ? "default" : "ghost"} aria-pressed={tab === key} onClick={() => setTab(key)}>{title}</Button>)}</nav>
    <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3">
      <div><p className="text-xs text-muted-foreground">{building ? "Book value" : "Market value"} · {formatMonth(month)}</p><p className="mt-1 text-xl font-semibold">{money(building ? value.book : value.market)}</p></div>
      <div><p className="text-xs text-muted-foreground">Carrying amount</p><p className="mt-1 text-xl font-semibold">{money(value.carrying)}</p></div>
       <div><p className="text-xs text-muted-foreground">Measurement</p><p className="mt-1 text-sm">{building ? `${portfolio.policies.buildingModel === "reval" ? "Revaluation" : "Cost"} model` : `${portfolio.policies.landModel === "reval" ? "Revaluation" : "Cost"} model`}</p>{building ? <p className="text-xs text-muted-foreground">Method: {METHODS[asset.method]}</p> : <p className="text-xs text-muted-foreground">Growth: {asset.rate}% {asset.growth}</p>}</div>
    </div>
    {tab === "overview" && <section className="space-y-4">
      <h3 className="font-semibold">Property details</h3>
      <div className="grid gap-3 sm:grid-cols-3">{Object.entries(asset.details).filter(([, v]) => v).map(([key, val]) => <div key={key}><p className="text-xs text-muted-foreground">{DETAIL_LABELS[key] ?? key}</p><p className="text-sm">{val}</p></div>)}</div>
      {!Object.values(asset.details).some(Boolean) && <p className="text-sm text-muted-foreground">No optional property details recorded.</p>}
       {asset.notes && <p className="whitespace-pre-wrap text-sm">{asset.notes}</p>}
       {building ? <div className="grid gap-3 sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Cost basis</p><p className="font-semibold">{money(value.cost)}</p></div><div><p className="text-xs text-muted-foreground">Accumulated depreciation</p><p className="font-semibold">{money(value.accumulated)}</p></div><div><p className="text-xs text-muted-foreground">Depreciation this fiscal year</p><p className="font-semibold">{money(fiscalDepreciation({ ...portfolio, assets: [asset] }, month))}</p></div><div><p className="text-xs text-muted-foreground">Remaining useful life</p><p className="font-semibold">{(Math.max(0, ...asset.parts.map(part => part.life * 12 - (monthIndex(month) - monthIndex(part.date) + 1))) / 12).toFixed(1)} years</p></div></div> : <div className="grid gap-3 sm:grid-cols-4"><div><p className="text-xs text-muted-foreground">Unrealized gain</p><p className="font-semibold">{money(value.market - asset.cost)}</p></div><div><p className="text-xs text-muted-foreground">Cost per sq m</p><p className="font-semibold">{asset.details.area && Number(asset.details.area) > 0 ? money(asset.cost / Number(asset.details.area)) : "—"}</p></div><div><p className="text-xs text-muted-foreground">Market value per sq m</p><p className="font-semibold">{asset.details.area && Number(asset.details.area) > 0 ? money(value.market / Number(asset.details.area)) : "—"}</p></div><div><p className="text-xs text-muted-foreground">Basis of estimate</p><p className="font-semibold">{asset.events.filter(event => event.kind === "appraisal" && event.date <= month).sort((a, b) => b.date.localeCompare(a.date))[0] ? `From ${formatMonth(asset.events.filter(event => event.kind === "appraisal" && event.date <= month).sort((a, b) => b.date.localeCompare(a.date))[0].date)} appraisal` : "Projected from cost"}</p></div></div>}
      {!building && value.status === "Held" && asset.cost > 0 && month > asset.acquired && <p className="text-sm">Annualized growth since acquisition: {((Math.pow(value.market / asset.cost, 12 / (monthIndex(month) - monthIndex(asset.acquired))) - 1) * 100).toFixed(2)}%</p>}
       <div className="flex items-end gap-3"><label className="text-sm font-medium">Valuation month<Input type="month" value={month} min={asset.acquired} max={through} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChangeMonth(event.target.value)} /></label></div><AssetValueChart asset={asset} portfolio={portfolio} month={month} through={through} onChangeMonth={onChangeMonth} />
    </section>}
    {tab === "parts" && <section className="space-y-3">
      <div className="flex justify-between gap-2"><h3 className="font-semibold">Components & improvements</h3>{createButton("improvement", "Add improvement")}</div>
       <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Component / improvement</TableHead><TableHead>In service</TableHead><TableHead>Cost</TableHead><TableHead>Life</TableHead><TableHead>Salvage</TableHead><TableHead>Accum. depr.</TableHead><TableHead>Book value</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader><TableBody>{asset.parts.map((part, partIndex) => { const balance = balances.get(part.id); const improvement = part.date > asset.acquired || asset.events.some(e => e.improvementId === part.id); return <TableRow key={`${part.id}-${partIndex}`}><TableCell className="font-medium">{part.name}<div className="text-xs text-muted-foreground">{improvement ? "Improvement" : "Component"}</div></TableCell><TableCell>{formatMonth(part.date)}</TableCell><TableCell>{money(part.cost)}</TableCell><TableCell>{part.life} yrs</TableCell><TableCell>{part.salvage}%</TableCell><TableCell>{money(balance?.accumulated ?? 0)}</TableCell><TableCell>{money(balance?.book ?? 0)}</TableCell><TableCell>{canEdit && improvement && !asset.events.some(e => e.improvementId === part.id) && <div className="flex gap-1"><Button size="sm" variant="outline" disabled={saving || locked(part.date)} onClick={() => setEditingPart(part)}>Edit</Button><Button size="sm" variant="outline" disabled={saving || locked(part.date)} onClick={async () => { if (await confirm("Remove this improvement?")) await onSave({ ...asset, parts: asset.parts.filter(p => p.id !== part.id) }); }}>Remove</Button></div>}</TableCell></TableRow>; })}</TableBody></Table></div>
       <p className="text-xs text-muted-foreground">Depreciation is calculated per component from its in-service month and capped at salvage value.</p>
    </section>}
    {["appraisal", "impairment", "revaluation", "repair"].includes(tab) && <section className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{tabs.find(([key]) => key === tab)?.[1]}</h3>{createButton(tab as LedgerEvent["kind"], `Record ${tab}`)}</div>
      {tab === "revaluation" && portfolio.policies.buildingModel !== "reval" && <p className="text-sm text-muted-foreground">Switch buildings to the revaluation model in Accounting policies to record revaluations. Existing records remain visible.</p>}
      {tab === "repair" && <p className="text-sm">Capitalization threshold: {money(portfolio.policies.capThreshold)}</p>}
       {asset.events.filter(e => e.kind === tab).sort((a, b) => a.date.localeCompare(b.date)).length > 0 ? <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Month</TableHead><TableHead>{tab === "appraisal" || tab === "revaluation" ? "Fair value" : "Amount"}</TableHead><TableHead>Book value before</TableHead><TableHead>Details</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader><TableBody>{asset.events.filter(e => e.kind === tab).sort((a, b) => a.date.localeCompare(b.date)).map((event, eventIndex) => <TableRow key={`${event.id}-${eventIndex}`}><TableCell>{formatMonth(event.date)}</TableCell><TableCell className={event.kind === "impairment" ? "text-destructive" : undefined}>{money(event.amount)}</TableCell><TableCell>{event.kind === "appraisal" ? money(appraisalBefore(asset, portfolio.policies, event.date)) : ["impairment", "revaluation"].includes(event.kind) ? money(bookBefore(asset, portfolio.policies, event.date)) : "—"}</TableCell><TableCell>{event.kind === "repair" && `${event.improvementId ? "Capitalized" : "Expensed"} · `}{event.note}{event.vendor && ` · ${event.vendor}`}</TableCell><TableCell>{canEdit && <div className="flex gap-1"><Button size="sm" variant="outline" disabled={saving || locked(event.date) || (event.kind === "revaluation" && portfolio.policies.buildingModel !== "reval")} onClick={() => setEditingEvent(event)}>Edit</Button><Button size="sm" variant="outline" disabled={saving || locked(event.date)} onClick={async () => { if (await confirm(`Remove this ${event.kind}?`)) await onSave({ ...asset, events: asset.events.filter(e => e.id !== event.id), parts: asset.parts.filter(p => p.id !== event.improvementId) }); }}>Remove</Button></div>}</TableCell></TableRow>)}</TableBody></Table></div> : <p className="text-sm text-muted-foreground">None recorded.</p>}
      {!asset.events.some(e => e.kind === tab) && <p className="text-sm text-muted-foreground">None recorded.</p>}
    </section>}
    {tab === "sale" && <section className="space-y-4">
       {!building && <><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">Buildings on this land</h3><div className="flex flex-wrap gap-2">{canRegisterBuilding && <Button asChild size="sm" variant="outline"><NextLink prefetch={false} href={`${ledgerPath("building-register")}?landId=${encodeURIComponent(asset.id)}`}>Register building on this land</NextLink></Button>}<Button asChild size="sm" variant="outline"><NextLink prefetch={false} href={`${ledgerPath("combined")}?property=${encodeURIComponent(asset.id)}`}>Property schedule</NextLink></Button></div></div>
         {portfolio.assets.filter(a => a.kind === "building" && a.landId === asset.id).map((b, buildingIndex) => <button key={`${b.id}-${buildingIndex}`} className="block w-full rounded-md border p-3 text-left text-sm hover:bg-accent" onClick={() => onOpen(b.id)}>{b.name} · In service {formatMonth(b.acquired)} · Book value {money(snapshot(b, portfolio.policies, month).book)} · {snapshot(b, portfolio.policies, month).status}</button>)}
        {!portfolio.assets.some(a => a.landId === asset.id) && <p className="text-sm">No buildings linked.</p>}</>}
      <h3 className="font-semibold">Sale / disposal</h3>
      {asset.sale && saleValue ? <><p className="text-sm">Sold {formatMonth(asset.sale.date)} · Proceeds {money(asset.sale.price)} − carrying amount {money(round(asset.sale.price - saleValue.gain))} = gain / loss {money(saleValue.gain)}</p><p className="text-sm">{asset.sale.note}</p></> : <p className="text-sm">Not sold. A disposal stops further depreciation or appreciation.</p>}
      {canEdit && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={saving || (!!asset.sale && locked(asset.sale.date))} onClick={() => setEditingSale(true)}>{asset.sale ? "Edit sale" : "Record sale"}</Button>{asset.sale && <Button size="sm" variant="outline" disabled={saving || locked(asset.sale.date)} onClick={async () => { if (await confirm("Undo this disposal? Linked building sales are retained.")) await onSave({ ...asset, sale: null }); }}>Undo sale</Button>}</div>}
    </section>}
    {canEdit && editingSale && <SaleDialog asset={asset} portfolio={portfolio} saving={saving} onSave={onSavePortfolio} onClose={() => setEditingSale(false)} />}
    {canEdit && (creating || editingEvent || editingPart) && <EventDialog key={editingEvent?.id ?? editingPart?.id ?? creating} asset={asset} existing={editingEvent} existingPart={editingPart} initialKind={creating} policies={portfolio.policies} saving={saving} onSave={onSave} onClose={() => { setCreating(undefined); setEditingEvent(undefined); setEditingPart(undefined); }} />}
   </DialogContent></Dialog>{confirmation}</>;
}
