"use client";
import { useId, useState, type ReactNode } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Choice, Page } from "../onboarding-types";
import { useVoucherRead } from "../hooks/useVouchers";

export function VoucherChoice({ label, path, selected, disabled, onSelect, error, placeholder, eligibleOnly = false, required = false, footerAction }: {
  label: string; path: string; selected: Choice | null; disabled?: boolean; onSelect: (choice: Choice | null) => void;
  error?: string; placeholder?: string; eligibleOnly?: boolean; required?: boolean; footerAction?: (close: () => void) => ReactNode;
}) {
  const id = useId(), errorId = error ? `${id}-error` : undefined, [open, setOpen] = useState(false);
  return <div className="min-w-0 space-y-2"><label id={id} className="text-sm font-medium">{label}{required && <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>}</label><Popover modal open={open} onOpenChange={setOpen}><PopoverTrigger asChild>
    <Button type="button" variant="outline" role="combobox" aria-labelledby={id} aria-expanded={open} aria-required={required} aria-invalid={Boolean(error)} aria-describedby={errorId} disabled={disabled} className="w-full min-w-0 justify-between font-normal"><span className="truncate">{selected ? `${selected.code} · ${selected.name}` : placeholder || `Select ${label.toLowerCase()}`}</span><ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" /></Button>
  </PopoverTrigger><PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] p-0">{open && <Choices label={label} path={path} selected={selected} eligibleOnly={eligibleOnly} footerAction={footerAction} onClose={() => setOpen(false)} onSelect={choice => { onSelect(choice); setOpen(false); }} />}</PopoverContent></Popover>{error && <p id={errorId} className="text-xs font-medium text-destructive">{error}</p>}{selected?.reason && <p className="text-xs text-amber-800 dark:text-amber-300">{selected.reason}</p>}</div>;
}
function Choices({ label, path, selected, eligibleOnly, footerAction, onClose, onSelect }: { label: string; path: string; selected: Choice | null; eligibleOnly: boolean; footerAction?: (close: () => void) => ReactNode; onClose: () => void; onSelect: (choice: Choice | null) => void }) {
  const [search, setSearch] = useState(""), [page, setPage] = useState(1);
  const { data, error, loading, refresh } = useVoucherRead<Page<Choice>>(`${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams({ search, page: String(page), pageSize: "25" })}`, 250);
  const items = data?.items.filter(choice => !eligibleOnly || choice.eligible);
  return <Command label={`Search ${label}`} shouldFilter={false} className="h-auto max-h-[var(--radix-popover-content-available-height)]"><CommandInput aria-label={`Search ${label}`} placeholder="Search by code or name..." value={search} onValueChange={value => { setSearch(value); setPage(1); }} />
    <CommandList aria-busy={loading} className="min-h-0 max-h-64 overflow-y-auto overscroll-contain"><CommandEmpty>{loading ? "Loading choices..." : error?.message || (eligibleOnly ? "No eligible choices match this search." : "No matching choices.")}</CommandEmpty><CommandGroup>
      {!loading && !error && items?.map(choice => <CommandItem key={choice.id} value={String(choice.id)} disabled={!choice.eligible} onSelect={() => onSelect(choice)}><Check className={`mr-2 size-4 shrink-0 ${selected?.id === choice.id ? "opacity-100" : "opacity-0"}`} /><span className="min-w-0 whitespace-normal break-words">{choice.code} · {choice.name}<small className="block text-muted-foreground">{choice.reason || [choice.classification, choice.status].filter(Boolean).join(" · ")}</small></span></CommandItem>)}
    </CommandGroup></CommandList><div className="flex shrink-0 flex-wrap items-center gap-2 border-t p-2">{footerAction?.(onClose)}<Button type="button" size="sm" variant="ghost" onClick={() => onSelect(null)}>Clear selection</Button>
      {error ? <Button type="button" size="sm" variant="outline" onClick={refresh}>Retry choices</Button> : <div className="flex shrink-0 items-center gap-2 whitespace-nowrap"><Button type="button" aria-label="Previous choices" size="sm" variant="outline" disabled={loading || page === 1} onClick={() => setPage(value => value - 1)}>Previous</Button><span className="text-xs">Page {page}</span><Button type="button" aria-label="Next choices" size="sm" variant="outline" disabled={loading || !data || page * data.pageSize >= data.total} onClick={() => setPage(value => value + 1)}>Next</Button></div>}
    </div></Command>;
}
