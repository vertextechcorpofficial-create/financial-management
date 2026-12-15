"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { RequestCancellation } from "./RequestReview";
import { useEffect, useState } from "react";
import { Plus, Search, SearchX } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { peso } from "@/modules/financial-management/cooperative/members/format";
import { EmptyState, DetailSkeleton, PersonAvatar, StatusChip, TableRowsSkeleton } from "./components/ui";
import { agencyOptions, requestDocumentUrl } from "./components/request-api";
import { applicationPageSizes, requestStatusLabels, type AgencyChoice, type EmployeeChoice } from "./components/types-requests";
import { getEnrollment, listEnrollments } from "./api";
import { EnrollmentDetails } from "./EnrollmentDetails";
import { EnrollmentEvidenceEditor } from "./EnrollmentEvidenceEditor";
import { EnrollmentSubmitPanel } from "./EnrollmentSubmitPanel";
import { deductionMonthLabel } from "./rules";
import { enrollmentSorts, type EnrollmentDetail, type EnrollmentListItem, type EnrollmentPage, type EnrollmentSort } from "./types";

const EnrollmentEditor = dynamic(() => import("./EnrollmentEditor").then(module => module.EnrollmentEditor), {
  ssr: false, loading: () => null,
});

type Filters = { q: string; agency: string; status: string };
type Direction = "asc" | "desc";
type Loaded = { key: string; data?: EnrollmentPage; error?: string };

const initialFilters: Filters = { q: "", agency: "", status: "" };
const enrollmentStatusOptions = [
  ["APPROVED", "Draft enrollment"], ["ENROLLED", "For verification"], ["RETURNED", "Returned for correction"],
  ["VERIFIED", "Verified · awaiting activation"], ["ACTIVATING", "Activation pending"], ["ACTIVE", "Active"],
  ["AGENCY_DECLINED", "Not approved by agency"],
] as const;

function seedFrom(params: { get(name: string): string | null } | null) {
  const text = (name: string, max = 120) => (params?.get(name) ?? "").trim().slice(0, max);
  const id = (name: string) => /^[1-9]\d*$/.test(text(name)) ? text(name) : "";
  const sort = text("enr_sort");
  const direction = text("enr_direction");
  const status = text("enr_status");
  const size = Number(text("enr_size"));
  const page = Number(text("enr_page"));
  return {
    filters: { q: text("enr_q"), agency: id("enr_agency"),
      status: enrollmentStatusOptions.some(([value]) => value === status) ? status : "" } as Filters,
    sort: (sort in enrollmentSorts ? sort : "updated") as EnrollmentSort,
    direction: (direction === "asc" ? "asc" : "desc") as Direction,
    size: (applicationPageSizes as readonly number[]).includes(size) ? size : 25,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

function agencyTone(name: string) {
  const value = name.toLowerCase();
  if (value.includes("pag-ibig") || value.includes("hdmf")) return "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-900 dark:bg-orange-950/40 dark:text-orange-300";
  if (value.includes("sss") || value.includes("social security")) return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300";
  if (value.includes("bank")) return "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-300";
  return "text-muted-foreground";
}

function AgencyBadge({ name }: { name: string | null }) {
  return <Badge variant="outline" className={agencyTone(name ?? "")}>{name ?? "—"}</Badge>;
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
    <span className="min-w-0 flex-1">{message}</span><Button type="button" variant="outline" size="sm" onClick={retry}>Retry</Button>
  </div>;
}

function SortHeader({ label, sortKey, sort, direction, align, onSort }: {
  label: string; sortKey: EnrollmentSort; sort: EnrollmentSort; direction: Direction; align?: "right";
  onSort: (key: EnrollmentSort) => void;
}) {
  const active = sortKey === sort;
  return <TableHead className={cn(align === "right" && "text-right")}
    aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : undefined}>
    <button type="button" onClick={() => onSort(sortKey)}
      className={cn("inline-flex w-full items-center gap-1 whitespace-nowrap hover:text-foreground",
        align === "right" && "justify-end", active ? "text-foreground" : "text-muted-foreground")}>
      {label}<span className="text-[10px]">{active ? (direction === "asc" ? "▲" : "▼") : "↕"}</span>
    </button>
  </TableHead>;
}

function EvidenceCell({ item }: { item: EnrollmentListItem }) {
  const evidence = item.evidenceSummary;
  if (!evidence) return <span className="text-sm text-muted-foreground">—</span>;
  const complete = evidence.onFile >= evidence.required;
  return <Badge variant="outline" title={complete ? "All required evidence is attached" : "Required evidence is missing"}
    className={complete ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
      : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"}>
    {evidence.onFile}/{evidence.required}
  </Badge>;
}

export function LoanEnrollmentModule({ transferEmployee, canOpenSetup, initialRequestId }: { initialRequestId?: number; transferEmployee?: EmployeeChoice; canOpenSetup?: boolean } = {}) {
  const searchParams = useSearchParams();
  const [seed] = useState(() => seedFrom(searchParams));
  const [selected, setSelected] = useState<number | "new" | null>(initialRequestId ?? (transferEmployee ? "new" : null));
  const [initialTransfer, setInitialTransfer] = useState(transferEmployee);
  const [correcting, setCorrecting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [filters, setFilters] = useState<Filters>(seed.filters);
  const [sort, setSort] = useState<EnrollmentSort>(seed.sort);
  const [direction, setDirection] = useState<Direction>(seed.direction);
  const [size, setSize] = useState(seed.size);
  const [page, setPage] = useState(seed.page);
  const [showFilters, setShowFilters] = useState(false);
  const [listAttempt, reloadList] = useState(0);
  const [detailAttempt, reloadDetail] = useState(0);
  const [agencyAttempt, reloadAgencies] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const [data, setData] = useState<EnrollmentPage>();
  const [detail, setDetail] = useState<{ key: string; data?: EnrollmentDetail; error?: string }>();
  const [agencies, setAgencies] = useState<{ items: AgencyChoice[]; error?: string }>({ items: [] });
  const detailKey = selected + ":" + detailAttempt;
  const currentDetail = detail?.key === detailKey ? detail : undefined;
  const retainedDetail = detail?.data && selected !== null && detail.key.startsWith(`${selected}:`) ? detail : undefined;
  const record = currentDetail ?? retainedDetail;
  const refreshingDetail = Boolean(retainedDetail) && !currentDetail;
  const query = new URLSearchParams({
    q: filters.q.trim(), page: String(page), sort, direction, size: String(size),
    ...(filters.status ? { status: filters.status } : {}), ...(filters.agency ? { agency: filters.agency } : {}),
  }).toString();
  const listKey = query + ":" + listAttempt;
  const current = loaded?.key === listKey ? loaded : undefined;
  const pending = !!data && !current?.data;
  const firstLoad = !data && !current?.error;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / size));
  const start = total ? (page - 1) * size + 1 : 0;
  const end = Math.min(page * size, total);
  const filterCount = [filters.agency, filters.status].filter(Boolean).length;
  const hasFilters = filterCount > 0 || !!filters.q;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const items: AgencyChoice[] = [];
      for (let page = 1; ; page++) {
        const batch = await agencyOptions(page, controller.signal);
        items.push(...batch.items);
        if (!batch.hasMore) break;
      }
      if (!controller.signal.aborted) setAgencies({ items });
    }
    void load().catch(error => {
      if (!controller.signal.aborted) setAgencies({ items: [], error: error instanceof Error ? error.message : "Could not load agencies." });
    });
    return () => controller.abort();
  }, [agencyAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      listEnrollments(query, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        setLoaded({ key: listKey, data: result });
        setData(result);
      }).catch(error => {
        if (!controller.signal.aborted) setLoaded({ key: listKey, error: error instanceof Error ? error.message : "Could not load enrollments." });
      });
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [listKey, query]);

  useEffect(() => {
    if (typeof selected !== "number") return;
    const controller = new AbortController();
    getEnrollment(selected, controller.signal).then(value => {
      if (!controller.signal.aborted) setDetail({ key: detailKey, data: value });
    }).catch(error => {
      if (!controller.signal.aborted) setDetail({ key: detailKey, error: error instanceof Error ? error.message : "Could not load the enrollment." });
    });
    return () => controller.abort();
  }, [detailKey, selected]);

  useEffect(() => {
    const next = new URLSearchParams(window.location.search);
    for (const name of ["enr_q", "enr_agency", "enr_status", "enr_sort", "enr_direction", "enr_size", "enr_page", "q", "agency", "status", "sort", "direction", "size", "page"]) next.delete(name);
    const set = (name: string, value: string) => { if (value) next.set(name, value); };
    set("enr_q", filters.q.trim());
    set("enr_agency", filters.agency);
    set("enr_status", filters.status);
    if (sort !== "updated") set("enr_sort", sort);
    if (direction !== "desc") set("enr_direction", direction);
    if (size !== 25) set("enr_size", String(size));
    if (page > 1) set("enr_page", String(page));
    const search = next.toString();
    window.history.replaceState(null, "", window.location.pathname + (search ? "?" + search : ""));
  }, [direction, filters, page, size, sort]);

  useEffect(() => {
    if (data && page > pages) setPage(1);
  }, [data, page, pages]);

  const back = () => { setSelected(null); setCorrecting(false); setInitialTransfer(undefined); };
  const refreshMonth = () => reloadList(value => value + 1);
  const agencyError = agencies.error && <LoadError message={agencies.error} retry={() => reloadAgencies(value => value + 1)} />;

  function update(name: keyof Filters, value: string) {
    setFilters(previous => ({ ...previous, [name]: value }));
    setPage(1);
  }

  function toggleSort(next: EnrollmentSort) {
    if (next === sort) setDirection(value => value === "asc" ? "desc" : "asc");
    else { setSort(next); setDirection(next === "reference" ? "desc" : "asc"); }
    setPage(1);
  }

  if (selected !== null) {
    const value = record?.data;
    if (selected === "new" || (value?.status === "APPROVED" && (!value.enrollment || editing)) || (value?.status === "RETURNED" && correcting)) return <div className="space-y-3">
      {agencyError}
      <EnrollmentEditor key={detailKey} record={value} transferEmployee={selected === "new" ? initialTransfer : undefined}
        agencies={agencies.items} openMonth={data?.openMonth ?? null} canOpenSetup={canOpenSetup}
        onBack={correcting ? () => setCorrecting(false) : editing ? () => setEditing(false) : back} onReload={() => reloadDetail(count => count + 1)}
        refreshMonth={refreshMonth} onSaved={result => {
          toast.success(correcting ? "Enrollment resubmitted for verification." :
            result.status === "AGENCY_DECLINED" ? "Agency decline recorded." :
              "Enrollment saved. Submit it once the required evidence is on file.");
          setCorrecting(false); setEditing(false); setInitialTransfer(undefined); setSelected(result.id);
          reloadDetail(count => count + 1); refreshMonth();
        }} />
    </div>;
    return <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="ghost" onClick={back}>Back to enrollment</Button>
        {value?.request.cancellation && <RequestCancellation key={detailKey} record={value.request}
          onReload={() => reloadDetail(count => count + 1)}
          onCancelled={() => { toast.success(value.reference + " cancelled."); back(); refreshMonth(); }} />}
        {refreshingDetail && <span role="status" aria-live="polite" className="text-xs text-muted-foreground">Refreshing…</span>}
      </div>
      {record?.error && <LoadError message={record.error} retry={() => reloadDetail(value => value + 1)} />}
      {!record && <DetailSkeleton />}
      {value && <EnrollmentDetails record={value} documentHref={kind => requestDocumentUrl(value.id, kind)}>
        {Boolean(value.enrollment?.payrollWarnings?.length) && <ul className="list-disc pl-5 text-sm text-muted-foreground">
          {value.enrollment?.payrollWarnings?.map(warning => <li key={warning}>{warning}</li>)}
        </ul>}
        {value.enrollment && <EnrollmentEvidenceEditor key={String(selected)} record={value} onChanged={() => {
          reloadDetail(count => count + 1); refreshMonth();
        }} />}
        {value.status === "APPROVED" && value.enrollment && <EnrollmentSubmitPanel record={value} onEdit={() => setEditing(true)}
          onSubmitted={() => { reloadDetail(count => count + 1); refreshMonth(); }} />}
        {value.status === "ENROLLED" && <p role="status" className="rounded-md border bg-muted/20 p-3 text-sm text-muted-foreground">
          Submitted for verification. A verifier with Loan Approval access will verify this enrollment before Payroll deductions start.
        </p>}
        {value.status === "RETURNED" && <Button type="button" onClick={() => setCorrecting(true)}>Correct and resubmit</Button>}
      </EnrollmentDetails>}
    </div>;
  }

  return <div className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Loan Enrollment</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Start enrollment from an approved request in Requests. Saved drafts appear here for evidence and verification.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => setSelected("new")}><Plus /> Enroll existing loan</Button>
      </div>
    </header>
    {agencyError}

    <div className="sticky top-0 z-20 space-y-2 rounded-lg border bg-background p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-sm sm:min-w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" aria-label="Search enrollments" placeholder="Employee, loan, or agency reference"
            value={filters.q} maxLength={120} onChange={event => update("q", event.target.value)} />
        </div>
        <Button type="button" variant="outline" size="sm" className="md:hidden" aria-expanded={showFilters}
          onClick={() => setShowFilters(value => !value)}>Filters{filterCount ? ` (${filterCount})` : ""}</Button>
        <div className="hidden flex-wrap items-center gap-2 md:flex">{filterControls()}</div>
        <div className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <span className="whitespace-nowrap" aria-live="polite">{pending ? "Updating…" : data ? (total ? `Showing ${start}–${end} of ${total}` : "No enrollments") : "—"}</span>
          {hasFilters && <Button type="button" variant="ghost" size="sm" onClick={() => { setFilters(initialFilters); setPage(1); }}>Clear</Button>}
        </div>
      </div>
      {showFilters && <div className="flex flex-wrap items-center gap-2 md:hidden">{filterControls()}</div>}
      {pending && <div className="h-0.5 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full w-1/3 animate-pulse rounded-full bg-primary" /></div>}
    </div>

    {current?.error && <LoadError message={current.error} retry={() => reloadList(value => value + 1)} />}
    {data?.openMonth && <p className="text-sm text-muted-foreground">Open month {deductionMonthLabel(data.openMonth)}</p>}
    {!data?.openMonth && data && <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span>Set the Government Loans open month to enroll loans.</span>
      {canOpenSetup && <Link className="underline" href="/fm/government-loans/month-end-close?tab=setup">Open Period setup</Link>}
    </p>}

    <div className={cn("space-y-2 transition-opacity", pending && "opacity-60")} aria-busy={pending}>
      <div className="rounded-md border"><Table>
        <TableHeader><TableRow>
          <SortHeader label="Loan" sortKey="reference" sort={sort} direction={direction} onSort={toggleSort} />
          <SortHeader label="Employee" sortKey="employee" sort={sort} direction={direction} onSort={toggleSort} />
          <SortHeader label="Agency" sortKey="agency" sort={sort} direction={direction} onSort={toggleSort} />
          <SortHeader label="Program" sortKey="program" sort={sort} direction={direction} onSort={toggleSort} />
          <SortHeader label="Amortization" sortKey="amortization" sort={sort} direction={direction} align="right" onSort={toggleSort} />
          <SortHeader label="First deduction" sortKey="starts" sort={sort} direction={direction} onSort={toggleSort} />
          <TableHead>Documents</TableHead>
          <SortHeader label="Status" sortKey="status" sort={sort} direction={direction} onSort={toggleSort} />
        </TableRow></TableHeader>
        <TableBody>
          {firstLoad && <TableRowsSkeleton rows={6} columns={8} />}
          {!firstLoad && data?.items.map(item => <TableRow key={item.id} className="cursor-pointer hover:bg-muted/50"
            onClick={() => { setSelected(item.id); reloadDetail(value => value + 1); }}>
            <TableCell>
              <Button variant="link" type="button" className="h-auto p-0 font-medium" onClick={event => { event.stopPropagation(); setSelected(item.id); }}>{item.reference}</Button>
              {item.enrollment && <p className="mt-1 max-w-36 truncate text-xs text-muted-foreground" title="Agency reference">{item.enrollment.agencyReference}</p>}
            </TableCell>
            <TableCell>
              <div className="flex min-w-0 items-center gap-2.5">
                <PersonAvatar name={item.employeeName ?? "Employee"} size="sm" />
                <span className="truncate font-medium">{item.employeeName ?? "—"}</span>
              </div>
            </TableCell>
            <TableCell><AgencyBadge name={item.agencyName} /></TableCell>
            <TableCell>{item.program}</TableCell>
            <TableCell className="text-right tabular-nums">{item.enrollment ? peso(item.enrollment.monthlyAmortization) : "—"}</TableCell>
            <TableCell>{item.enrollment ? deductionMonthLabel(item.enrollment.firstDeductionMonth) : "—"}</TableCell>
            <TableCell><EvidenceCell item={item} /></TableCell>
            <TableCell><StatusChip status={item.status} label={item.status === "APPROVED" ? "Draft enrollment" : requestStatusLabels[item.status]} /></TableCell>
          </TableRow>)}
          {!firstLoad && data && !data.items.length && <TableRow><TableCell colSpan={8} className="p-0">
            <EmptyState icon={SearchX} title="No enrollments match" description="Try a different search, agency, or status."
              action={hasFilters ? <Button type="button" variant="outline" size="sm" onClick={() => { setFilters(initialFilters); setPage(1); }}>Clear filters</Button> : undefined} />
          </TableCell></TableRow>}
        </TableBody>
      </Table></div>
      {total > 10 && <nav aria-label="Enrollment pages" className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">Rows per page
          <NativeSelect aria-label="Rows per page" className="h-8 w-20" value={String(size)} onChange={event => { setSize(Number(event.target.value)); setPage(1); }}>
            {applicationPageSizes.map(value => <option key={value} value={value}>{value}</option>)}
          </NativeSelect>
        </label>
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
          <Button type="button" variant="outline" size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button type="button" variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </nav>}
    </div>
  </div>;

  function filterControls() {
    return <>
      <NativeSelect aria-label="Filter enrollments by agency" value={filters.agency} onChange={event => update("agency", event.target.value)}>
        <option value="">All agencies</option>
        {agencies.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </NativeSelect>
      <NativeSelect aria-label="Filter enrollments by status" value={filters.status} onChange={event => update("status", event.target.value)}>
        <option value="">All statuses</option>
        {enrollmentStatusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </NativeSelect>
    </>;
  }
}
