"use client";

import { useEffect, useState } from "react";
import { Search, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CooperativeFilterBar, CooperativeFilterField, CooperativeFilterSummary } from "../../components/CooperativeFilterBar";
import { CooperativePager } from "../../components/CooperativePager";
import { Panel } from "../../console/components/ui";
import { policiesApi, policyRequest } from "../policy-client";
import { policyFieldLabel, policyValue } from "../policy-labels";
import { policyAreas, type HistoryEntry } from "../policy-types";

type History = { items: HistoryEntry[]; hasMore: boolean; page: number };
type Result = { query: string; data: History } | { query: string; error: string };

function ChangedFields({ entry }: { entry: HistoryEntry }) {
  const keys = [...new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})])];
  return <div className="mt-2 max-w-[36rem] rounded-lg border">
    <Table aria-label="Changed values">
      <TableHeader><TableRow className="bg-muted/40 hover:bg-muted/40"><TableHead>Field</TableHead><TableHead>Before</TableHead><TableHead>After</TableHead></TableRow></TableHeader>
      <TableBody>{keys.map(key => <TableRow key={key}>
        <TableCell className="whitespace-normal">{policyFieldLabel(key)}</TableCell>
        <TableCell className="whitespace-pre-wrap break-words">{policyValue(key, entry.before?.[key])}</TableCell>
        <TableCell className="whitespace-pre-wrap break-words">{policyValue(key, entry.after?.[key])}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </div>;
}

export function PolicyHistory() {
  const [search, setSearch] = useState("");
  const [area, setArea] = useState("");
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  const params = new URLSearchParams({ q: search.trim(), area, page: String(page) }).toString();
  const key = `${params}:${attempt}`;
  const current = result?.query === key ? result : null;
  const hasFilters = Boolean(search.trim() || area);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void policyRequest<History>(`${policiesApi}/history?${params}`, { signal: controller.signal }).then(data => {
        if (!controller.signal.aborted) setResult({ query: key, data });
      }).catch(error => {
        if (!controller.signal.aborted) setResult({ query: key, error: error.message });
      });
    }, 250);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [key, params]);

  return <Panel
    title="Policy change history"
    description="Every policy save is recorded with the person, area, and changed values."
  >
    <CooperativeFilterBar>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <CooperativeFilterField label="Search by person or change">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input maxLength={200} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }}
              placeholder="Name or change" className="h-9 pl-8" />
          </div>
        </CooperativeFilterField>
        <CooperativeFilterField label="Policy area">
          <NativeSelect value={area} onChange={event => { setArea(event.target.value); setPage(1); }} className="h-9 w-full">
            <option value="">All areas</option>
            {[...new Set(Object.values(policyAreas))].map(label => <option key={label}>{label}</option>)}
          </NativeSelect>
        </CooperativeFilterField>
      </div>
      <CooperativeFilterSummary hasFilters={hasFilters}
        onClear={() => { setSearch(""); setArea(""); setPage(1); }} />
    </CooperativeFilterBar>

    {!current && <p className="text-sm text-muted-foreground" role="status">Loading policy changes…</p>}
    {current && "error" in current && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3">
      <p className="min-w-0 flex-1 text-sm text-destructive">{current.error}</p>
      <Button variant="outline" size="sm" onClick={() => setAttempt(value => value + 1)}>Retry</Button>
    </div>}
    {current && "data" in current && <>
      {current.data.items.length ? <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <Table className="min-w-[760px]">
          <TableHeader><TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead>When (PHT)</TableHead><TableHead>Changed by</TableHead><TableHead>Policy area</TableHead><TableHead>Change</TableHead>
          </TableRow></TableHeader>
          <TableBody>{current.data.items.map(entry => <TableRow key={entry.id} className="align-top">
            <TableCell className="whitespace-nowrap">{entry.occurredAt}</TableCell>
            <TableCell className="whitespace-normal">{entry.actorName}</TableCell>
            <TableCell className="whitespace-normal">{entry.area}</TableCell>
            <TableCell className="whitespace-normal">
              <div className="break-words font-medium">{entry.summary}</div>
              <details className="mt-1 text-sm">
                <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">View changes</summary>
                <ChangedFields entry={entry} />
              </details>
            </TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </div> : <div className="flex flex-col items-center gap-2 py-10 text-center">
        <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground"><SearchX className="size-5" /></span>
        <p className="text-sm font-medium">No policy changes match these filters</p>
        <p className="max-w-sm text-xs text-muted-foreground">Try a different person, change, or policy area.</p>
        {hasFilters && <Button type="button" variant="outline" size="sm" className="mt-1"
          onClick={() => { setSearch(""); setArea(""); setPage(1); }}>Clear filters</Button>}
      </div>}
      <CooperativePager page={current.data.page} pageSize={50} hasMore={current.data.hasMore} onPage={setPage} />
    </>}
  </Panel>;
}
