"use client";

import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { useAuditHistory } from "../hooks/useAuditHistory";
import { ClearFiltersButton, FilterBar, FilterField, SearchInput } from "../../components/ui/FilterBar";

export function AuditHistoryFilters({ report }: { report: ReturnType<typeof useAuditHistory> }) {
  const [open, setOpen] = useState(false), { filters, options } = report;
  const actor = options.actors.find(actor => String(actor.id) === filters.actorId);
  const action = options.actions.find(action => action.code === filters.action);
  return <div className="space-y-3">
    <FilterBar label="Audit filters" className="rounded-xl border border-border/50 bg-muted/10 px-3 xl:grid-cols-5">
      <FilterField label="Reference or JE" htmlFor="audit-search"><SearchInput id="audit-search" maxLength={200} value={filters.search} onChange={search => report.change({ search })} placeholder="Search activity references" /></FilterField>
      <FilterField label="Action" htmlFor="audit-action"><select id="audit-action" value={filters.action} onChange={e => report.change({ action: e.target.value })} className="h-9 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-sm"><option value="">All actions</option>{options.actions.map(action => <option key={action.code} value={action.code}>{action.label}</option>)}</select></FilterField>
      <FilterField label="User">
        <Popover open={open} onOpenChange={setOpen} modal>
          <PopoverTrigger asChild><Button type="button" variant="outline" role="combobox" aria-label="Audit user" aria-expanded={open} title={actor?.name} className="h-9 w-full min-w-0 justify-between font-normal"><span className="truncate">{actor?.name || (filters.actorId ? `User #${filters.actorId}` : "All users")}</span><ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" /></Button></PopoverTrigger>
          <PopoverContent align="start" className="w-[max(18rem,var(--radix-popover-trigger-width))] max-w-[calc(100vw-2rem)] p-0"><Command label="Search audit users"><CommandInput aria-label="Search audit users" placeholder="Search users in this history..." /><CommandList><CommandEmpty>No matching users.</CommandEmpty><CommandGroup>{[{ id: "", name: "All users" }, ...options.actors.map(actor => ({ id: String(actor.id), name: actor.name }))].map(actor => <CommandItem key={actor.id} value={`${actor.id} ${actor.name}`} onSelect={() => { report.change({ actorId: actor.id }); setOpen(false); }}><Check className={`mr-2 size-4 shrink-0 ${filters.actorId === actor.id ? "opacity-100" : "opacity-0"}`} /><span className="whitespace-normal break-words">{actor.name}</span></CommandItem>)}</CommandGroup></CommandList></Command></PopoverContent>
        </Popover>
      </FilterField>
      {(["fromDate", "toDate"] as const).map(field => <FilterField key={field} label={field === "fromDate" ? "From date (PHT)" : "To date (PHT)"} htmlFor={`audit-${field}`}><Input id={`audit-${field}`} type="date" min="0001-01-01" max="9999-12-31" value={filters[field]} aria-invalid={Boolean(report.validation)} aria-describedby={report.validation ? "audit-date-error" : undefined} onChange={e => report.changeDate(field, e.target.value, e.target.validity.badInput)} onInput={e => { if (!e.currentTarget.value) report.changeDate(field, "", e.currentTarget.validity.badInput); }} /></FilterField>)}
    </FilterBar>
    {report.validation ? <p id="audit-date-error" role="alert" className="text-sm text-destructive">{report.validation}</p> : null}
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="break-words text-sm text-muted-foreground">{report.active ? `Filters: ${[filters.search.trim() && `“${filters.search.trim()}”`, filters.action && (action?.label || filters.action), filters.actorId && (actor?.name || `User #${filters.actorId}`), filters.fromDate && `from ${filters.fromDate} PHT`, filters.toDate && `through ${filters.toDate} PHT`].filter(Boolean).join(" · ")}` : "All activity in this history"}</p><ClearFiltersButton disabled={!report.active} onClick={report.clear}>Clear audit filters</ClearFiltersButton></div>
  </div>;
}
