"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Asset, Portfolio } from "../types";
import { saveSale } from "../utils/sales";
import { Field, todayMonth } from "./AssetDialog";
import { monthIndex, monthString, snapshot } from "../utils/engine";
import { formatMoney } from "../utils/format";

export function SaleDialog({ asset, portfolio, saving, onSave, onClose }: {
  asset: Asset; portfolio: Portfolio; saving: boolean; onSave: (portfolio: Portfolio) => Promise<boolean>; onClose: () => void;
}) {
  const [date, setDate] = useState(asset.sale?.date ?? todayMonth());
  const [price, setPrice] = useState(asset.sale ? String(asset.sale.price) : "");
  const [priceFocused, setPriceFocused] = useState(false);
  const [note, setNote] = useState(asset.sale?.note ?? "");
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const buildings = asset.kind === "land" ? portfolio.assets.filter(a => a.kind === "building" && a.landId === asset.id && !a.sale && a.acquired <= date) : [];
  const conflicts = [...(asset.kind === "building" ? asset.parts.filter(part => part.date >= date && !(part.date === asset.acquired && date === asset.acquired)).map(part => `Improvement '${part.name}' (${part.date})`) : []), ...asset.events.filter(event => event.date >= date).map(event => `${event.kind} '${event.note || event.id}' (${event.date})`)];
  const carrying = date ? monthIndex(date) === monthIndex(asset.acquired) ? (asset.kind === "building" ? asset.parts.filter(part => part.date === asset.acquired).reduce((sum, part) => sum + part.cost, 0) : asset.cost) : snapshot(asset, portfolio.policies, monthString(monthIndex(date) - 1)).carrying : 0;
  const salePrice = Number(price.replace(/,/g, "")) || 0;
  const formattedPrice = salePrice.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>{asset.sale ? "Edit sale" : "Record sale"} · {asset.name}</DialogTitle></DialogHeader>
      <form className="space-y-3" onSubmit={async e => {
        e.preventDefault();
        setError("");
        try {
          const allocations = Object.fromEntries(buildings.filter(b => !excluded[b.id]).map(b => [b.id, Number(prices[b.id] || 0)]));
          if (await onSave(saveSale(portfolio, asset, { date, price: Number(price), note: note.trim() }, allocations))) onClose();
        } catch (e) {
          const message = e instanceof Error ? e.message : "Sale could not be recorded.";
          try {
            const details = JSON.parse(message) as Array<{ message?: string }>;
            setError(Array.isArray(details) ? details.map(detail => detail.message).filter(Boolean).join(" ") || "Sale could not be recorded." : message);
          } catch { setError(message); }
        }
      }}>
        <Field label="Sale month"><Input required type="month" min={asset.acquired} value={date} onChange={e => setDate(e.target.value)} /></Field>
         <Field label="Sale price"><Input required inputMode="decimal" value={priceFocused ? price : (price ? formattedPrice : "")} onFocus={() => setPriceFocused(true)} onBlur={() => { setPriceFocused(false); setPrice(Number(price.replace(/,/g, "")).toString()); }} onChange={e => setPrice(e.target.value)} /></Field>
         {date && <div className="rounded-md border bg-muted/30 p-3 text-sm"><p>Carrying amount at end of {monthString(monthIndex(date) - 1)}: <strong>{formatMoney(carrying, portfolio.policies.currency)}</strong></p><p>{salePrice >= carrying ? "Gain" : "Loss"} on sale: <strong>{formatMoney(Math.abs(salePrice - carrying), portfolio.policies.currency)}</strong></p></div>}
         {conflicts.length > 0 && <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><p>Resolve these records before selling:</p><ul className="list-disc pl-5">{conflicts.map(conflict => <li key={conflict}>{conflict} is in or after the sale month.</li>)}</ul></div>}
        <Field label="Buyer or note"><Input maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></Field>
         {buildings.map((b, buildingIndex) => <div key={`${b.id}-${buildingIndex}`} className="flex items-center gap-3">
          <label className="flex items-center gap-2"><input type="checkbox" checked={!excluded[b.id]} onChange={e => setExcluded({ ...excluded, [b.id]: !e.target.checked })} />{b.name}</label>
          <Input aria-label={`Sale price for ${b.name}`} type="number" min={0} step="0.01" placeholder="0" disabled={excluded[b.id]} value={prices[b.id] ?? ""} onChange={e => setPrices({ ...prices, [b.id]: e.target.value })} />
        </div>)}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={saving}>Save sale</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
