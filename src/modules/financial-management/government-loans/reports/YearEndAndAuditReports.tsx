"use client";

import { useState } from "react";
import { SearchX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { date, peso } from "@/modules/financial-management/cooperative/members/format";
import { EmptyState } from "../components/ui";
import { useRetainedLifecycleRead } from "../loans/lifecycle-client";
import type { reportYearEnd } from "../server/year-end-report";
import type { reportAuditTrail, reportAuditActors } from "../server/audit-report";
import type { reportEmployees } from "../server/loan-reports";
import { AgencyBadge, ReadFeedback, ReportPages, TableSkeleton } from "./GovernmentLoanReports";
import { CopyReport, ReportControls, ReportHeader, ReportMetric, SortHeader, useReportView } from "./ReportControls";
import { EmployeeLedgerPicker } from "./EmployeeLedgerPicker";
import type { yearEndAgencySorts, reportSorts } from "./report-options";

type AgencySort = keyof typeof yearEndAgencySorts;
type EmployeeSort = "name" | "department" | "total";
type AuditSort = keyof typeof reportSorts.audit;

const base = "/api/fm/government-loans/reports";
const money = (value: string | null) => value === null ? "—" : peso(value);
const monthLabel = (value: string) => new Intl.DateTimeFormat("en-PH", { month: "short", year: "numeric", timeZone: "Asia/Manila" })
  .format(new Date(value + "-01T00:00:00Z"));
const manila = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Manila" });

type YearEnd = Awaited<ReturnType<typeof reportYearEnd>>;
type Audit = Awaited<ReturnType<typeof reportAuditTrail>>;

export function YearEndSummaryReport({ actorId }: { actorId?: number }) {
  const state = useReportView("year", actorId, { savedViews: false });
  const [refresh, retry] = useState(0);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerRefresh, retryPicker] = useState(0);
  const [selected, setSelected] = useState<{ id: string; name: string }>();
  const url = base + "/year-end?" + state.params;
  const loaded = useRetainedLifecycleRead<YearEnd>(url, refresh);
  const data = loaded.data;
  const pickerOptions = useRetainedLifecycleRead<Awaited<ReturnType<typeof reportEmployees>>>(base + "/employees?" +
    new URLSearchParams({ q: pickerQuery, page: String(pickerPage) }), pickerRefresh);
  const filters = state.view.filters;
  const employeeId = filters.employeeId;
  const selectedName = pickerOptions.data?.items.find(item => String(item.id) === employeeId)?.name ??
    (selected && selected.id === employeeId ? selected.name : undefined) ??
    data?.employees.find(item => String(item.id) === employeeId)?.name;
  const years = data ? Array.from({ length: 6 }, (_, offset) => String(Number(data.openYear) - offset)) : [];
  const year = filters.year ?? data?.year ?? "";
  const agencySort = (filters.agencySort ?? "agency") as AgencySort;
  const agencyDirection = filters.agencyDirection ?? "asc";

  function setFilters(next: Record<string, string>) {
    state.apply({ ...state.view, filters: next });
  }

  function toggleAgencySort(key: AgencySort) {
    if (key === agencySort) {
      setFilters({ ...filters, agencySort: key, agencyDirection: agencyDirection === "asc" ? "desc" : "asc" });
      return;
    }
    setFilters({ ...filters, agencySort: key, agencyDirection: key === "agency" ? "asc" : "desc" });
  }

  function toggleEmployeeSort(key: EmployeeSort) {
    if (key === state.view.sort) {
      state.apply({ ...state.view, direction: state.view.direction === "asc" ? "desc" : "asc" });
      return;
    }
    state.apply({ ...state.view, sort: key, direction: key === "total" ? "desc" : "asc" });
  }

  return <section className="space-y-4">
    <ReportHeader title="Year-End Summary" subtitle="What was deducted, remitted and paid in penalties for the year, by agency and by employee.">
      {data && <CopyReport key={url} url={url + "&format=csv"} filename={`government-loans-year-end-${data.year}.csv`} countLabel="employees" />}
    </ReportHeader>
    <ReportControls state={state} instant onReset={() => {
      setPickerQuery(""); setPickerPage(1); setSelected(undefined);
    }}>
      <label className="grid gap-1 text-sm">Payroll year
        <NativeSelect aria-label="Payroll year" value={year} disabled={!data}
          onChange={event => setFilters({ ...filters, year: event.target.value })}>
          {!year && <option value="">Loading years…</option>}
          {year && !years.includes(year) && <option value={year}>{year}</option>}
          {years.map(value => <option key={value} value={value}>{value}</option>)}
        </NativeSelect>
      </label>
      <div className="grid min-w-56 gap-1.5 text-sm">
        <Label htmlFor="year-end-employee-picker">Employee name or ID</Label>
        <EmployeeLedgerPicker
          id="year-end-employee-picker"
          selectedId={employeeId}
          selectedName={selectedName}
          options={pickerOptions.data}
          loading={!pickerOptions.data && !pickerOptions.error}
          pending={pickerOptions.pending}
          error={pickerOptions.error}
          query={pickerQuery}
          page={pickerPage}
          emptyMessage="No employees match."
          onQueryChange={value => { setPickerQuery(value); setPickerPage(1); }}
          onPageChange={setPickerPage}
          onSelect={option => {
            setSelected({ id: String(option.id), name: option.name });
            const next: Record<string, string> = { ...filters, employeeId: String(option.id) };
            delete next.q;
            setFilters(next);
          }}
          onClear={() => {
            setSelected(undefined);
            const next = { ...filters };
            delete next.employeeId;
            setFilters(next);
          }}
          onRetry={() => retryPicker(value => value + 1)}
        />
      </div>
      <label className="grid gap-1 text-sm">Department
        <NativeSelect aria-label="Department" value={filters.department ?? ""}
          onChange={event => setFilters({ ...filters, department: event.target.value })}>
          <option value="">All departments</option>
          {filters.department && !data?.departments.some(row => String(row.id) === filters.department) &&
            <option value={filters.department}>Department {filters.department}</option>}
          {data?.departments.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </NativeSelect>
      </label>
    </ReportControls>
    {!data && !loaded.error && <TableSkeleton rows={6} />}
    {loaded.error && <ReadFeedback error={loaded.error} retry={() => retry(value => value + 1)} message="Loading year-end summary…" />}
    {data && <>
      <div className={cn("grid grid-cols-2 gap-2 xl:grid-cols-4", loaded.pending && "opacity-60")}>
        <ReportMetric label="Withheld" value={money(data.totals.withheld)} detail="Payroll year" tone="accent" />
        <ReportMetric label="Remitted" value={money(data.totals.remitted)} detail="Approved principal" />
        <ReportMetric label="Outstanding" value={money(data.totals.outstanding)} detail="Not yet remitted"
          tone={data.totals.outstanding !== "0.00" ? "critical" : undefined} />
        <ReportMetric label="Penalties" value={money(data.totals.penalties)} detail={`${data.totals.late} late remittance(s)`} />
      </div>
      <div className="rounded-lg border p-3 text-sm">
        <p className="font-medium">Payroll {data.year} through {monthLabel(data.end)}</p>
        <p className="text-muted-foreground">{data.complete ? "All months in scope confirmed." :
          "Incomplete · Awaiting confirmed Payroll for " + data.months.filter(row => !row.receipt).map(row => monthLabel(row.month)).join(", ")}</p>
        <details className="mt-2"><summary className="cursor-pointer">Payroll receipt sources</summary>
          <ul className="mt-1 space-y-1 text-muted-foreground">{data.months.map(row => <li className="break-all" key={row.month}>
            {monthLabel(row.month)} · {row.receipt ? "Revision " + row.receipt.revision + " · " + row.receipt.id : "Awaiting Payroll"}
          </li>)}</ul>
        </details>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">Agency reconciliation · Full selected year</h3>
        <div className={cn("hidden overflow-x-auto rounded-lg border md:block", loaded.pending && "opacity-60")}>
          <Table>
            <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card"><TableRow>
              <SortHeader label="Agency" sortKey="agency" sort={agencySort} direction={agencyDirection} onSort={toggleAgencySort} />
              <SortHeader label="Withheld · Payroll year" sortKey="withheld" sort={agencySort} direction={agencyDirection} align="right" onSort={toggleAgencySort} />
              <SortHeader label="Remitted · Payroll year" sortKey="remitted" sort={agencySort} direction={agencyDirection} align="right" onSort={toggleAgencySort} />
              <SortHeader label="Outstanding · Payroll year" sortKey="outstanding" sort={agencySort} direction={agencyDirection} align="right" onSort={toggleAgencySort} />
              <SortHeader label="Late remittances · Payroll year" sortKey="late" sort={agencySort} direction={agencyDirection} align="right" onSort={toggleAgencySort} />
              <SortHeader label="Penalties · Payment year" sortKey="penalties" sort={agencySort} direction={agencyDirection} align="right" onSort={toggleAgencySort} />
            </TableRow></TableHeader>
            <TableBody>{data.agencies.map(row => <TableRow key={row.id}>
              <TableCell><div><AgencyBadge name={row.agency} code={row.code} /></div>
                {row.payments.length > 0 && <details className="mt-1 text-xs">
                  <summary className="cursor-pointer">Approval references</summary>
                  <ul className="mt-1 space-y-1">{row.payments.map(payment => <li className="whitespace-normal break-words" key={payment.id}>
                    {payment.reference} · Payroll {monthLabel(payment.payrollMonth)} · Paid {date(payment.paymentDate)} · {peso(payment.principal)}
                    <span className="block break-all text-muted-foreground">{payment.approvalId ? "Approval " + payment.approvalId : "Remittance " + payment.id}</span>
                  </li>)}</ul>
                </details>}</TableCell>
              <TableCell className="text-right tabular-nums">{peso(row.withheld)}</TableCell>
              <TableCell className="text-right tabular-nums">{peso(row.remitted)}</TableCell>
              <TableCell className="text-right tabular-nums">{peso(row.outstanding)}</TableCell>
              <TableCell className="text-right tabular-nums">{row.late}</TableCell>
              <TableCell className="text-right tabular-nums">{peso(row.penalties)}</TableCell>
            </TableRow>)}
              {!data.agencies.length && <TableRow><TableCell colSpan={6} className="p-0">
                <EmptyState icon={SearchX} title="No confirmed deduction or remittance activity" description="Activity appears after Payroll and remittances are confirmed." />
              </TableCell></TableRow>}
            </TableBody>
            <TableFooter><TableRow><TableCell>Total</TableCell><TableCell className="text-right tabular-nums">{peso(data.totals.withheld)}</TableCell>
              <TableCell className="text-right tabular-nums">{peso(data.totals.remitted)}</TableCell>
              <TableCell className="text-right tabular-nums">{peso(data.totals.outstanding)}</TableCell>
              <TableCell className="text-right tabular-nums">{data.totals.late}</TableCell>
              <TableCell className="text-right tabular-nums">{peso(data.totals.penalties)}</TableCell></TableRow></TableFooter>
          </Table>
        </div>
        <div className={cn("space-y-2 md:hidden", loaded.pending && "opacity-60")}>{data.agencies.map(row => <article key={row.id} className="space-y-2 rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2"><AgencyBadge name={row.agency} code={row.code} />
            <span className="text-xs text-muted-foreground">{row.late} late</span></div>
          <dl className="grid grid-cols-2 gap-2">
            <div><dt className="text-xs text-muted-foreground">Withheld</dt><dd className="tabular-nums">{peso(row.withheld)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Remitted</dt><dd className="tabular-nums">{peso(row.remitted)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Outstanding</dt><dd className="tabular-nums">{peso(row.outstanding)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Penalties</dt><dd className="tabular-nums">{peso(row.penalties)}</dd></div>
          </dl>
          {row.payments.length > 0 && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Approval references</summary>
            <ul className="mt-1 space-y-1">{row.payments.map(payment => <li className="break-words" key={payment.id}>
              {payment.reference} · {monthLabel(payment.payrollMonth)} · {peso(payment.principal)}</li>)}</ul></details>}
        </article>)}
          {!data.agencies.length && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No confirmed deduction or approved remittance activity.</p>}
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-end justify-between gap-2"><h3 className="font-semibold">By employee</h3>
          <p className="text-sm text-muted-foreground">{data.totalEmployees} employee(s)</p></div>
        <p className="text-sm text-muted-foreground">Filtered withholding · {peso(data.filteredWithheld)}
          {data.filteredAgencies.map(row => <span key={row.id} className="block">{row.code} · {row.agency} · {peso(row.withheld)}</span>)}</p>
        <div className={cn("hidden overflow-x-auto rounded-lg border md:block", loaded.pending && "opacity-60")}>
          <Table>
            <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card"><TableRow>
              <SortHeader label="Employee" sortKey="name" sort={state.view.sort} direction={state.view.direction} onSort={toggleEmployeeSort} />
              <SortHeader label="Department" sortKey="department" sort={state.view.sort} direction={state.view.direction} onSort={toggleEmployeeSort} />
              <TableHead>Agency deductions</TableHead>
              <SortHeader label="Total" sortKey="total" sort={state.view.sort} direction={state.view.direction} align="right" onSort={toggleEmployeeSort} />
            </TableRow></TableHeader>
            <TableBody>
              {data.employees.map(row => <TableRow key={row.id}><TableCell>{row.name} · {row.id}</TableCell>
                <TableCell>{row.department ?? "—"}</TableCell><TableCell><ul>{row.agencies.map(item => <li key={item.agencyId}>
                  {data.agencies.find(agency => agency.id === item.agencyId)?.code ?? item.agencyId} · {peso(item.amount)}</li>)}</ul></TableCell>
                <TableCell className="text-right tabular-nums">{peso(row.total)}</TableCell></TableRow>)}
              {!data.employees.length && <TableRow><TableCell colSpan={4} className="p-0">
                <EmptyState icon={SearchX} title="No employee deductions match" description="Try a different year, name, or department." />
              </TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
        <div className={cn("space-y-2 md:hidden", loaded.pending && "opacity-60")}>{data.employees.map(row => <article key={row.id} className="space-y-2 rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2"><p className="font-medium">{row.name} · {row.id}</p>
            <span className="tabular-nums">{peso(row.total)}</span></div>
          <p className="text-xs text-muted-foreground">{row.department ?? "No department"}</p>
          <ul className="text-xs text-muted-foreground">{row.agencies.map(item => <li key={item.agencyId}>
            {data.agencies.find(agency => agency.id === item.agencyId)?.code ?? item.agencyId} · {peso(item.amount)}</li>)}</ul>
        </article>)}
          {!data.employees.length && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No employee deductions match.</p>}
        </div>
        <ReportPages page={state.page} more={data.hasMore} change={state.setPage} label="Year-end employee pages"
          size={state.view.size} onSize={value => state.apply({ ...state.view, size: value })} />
      </div>
    </>}
  </section>;
}

export function AuditTrailReport({ actorId }: { actorId?: number }) {
  const state = useReportView("audit", actorId, { savedViews: false });
  const [refresh, retry] = useState(0);
  const [actorQuery, setActorQuery] = useState("");
  const [actorPage, setActorPage] = useState(1);
  const [actorRefresh, retryActors] = useState(0);
  const [selected, setSelected] = useState<{ id: string; name: string }>();
  const url = base + "/audit?" + state.params;
  const loaded = useRetainedLifecycleRead<Audit>(url, refresh);
  const data = loaded.data;
  const actors = useRetainedLifecycleRead<Awaited<ReturnType<typeof reportAuditActors>>>(base + "/actors?" +
    new URLSearchParams({ q: actorQuery, page: String(actorPage) }), actorRefresh);
  const filters = state.view.filters;
  const selectedActorId = filters.user;
  // The picker's own page holds only one slice of staff, so fall back to the actor in the rows.
  const selectedName = actors.data?.items.find(item => String(item.id) === selectedActorId)?.name ??
    (selected && selected.id === selectedActorId ? selected.name : undefined) ??
    data?.items.find(item => item.actorId === selectedActorId)?.actor;

  function toggleSort(key: AuditSort) {
    if (key === state.view.sort) {
      state.apply({ ...state.view, direction: state.view.direction === "asc" ? "desc" : "asc" });
      return;
    }
    state.apply({ ...state.view, sort: key, direction: key === "at" ? "desc" : "asc" });
  }
  return <section className="space-y-3">
    <ReportHeader title="Audit Trail" subtitle="Every action in the module: who did it, when, and what changed. Entries cannot be edited or deleted.">
      {data && <CopyReport key={url} url={url + "&format=csv"} filename="government-loans-audit-trail.csv" countLabel="events" />}
    </ReportHeader>
    <ReportControls state={state} showSort={false} showDirection={false} showSize={false}>
      <label className="grid min-w-0 gap-1 text-sm">Search reference or detail
        <Input name="reference" maxLength={200} placeholder="Reference, loan, or payment" aria-label="Reference or detail"
          defaultValue={filters.reference ?? ""} className="w-full sm:w-64" />
      </label>
      <input type="hidden" name="user" value={selectedActorId ?? ""} />
      <div className="grid w-full gap-1 text-sm sm:w-64">
        <Label htmlFor="audit-actor">Employee name</Label>
        <EmployeeLedgerPicker id="audit-actor" selectedId={selectedActorId} selectedName={selectedName}
          options={actors.data} loading={!actors.data && !actors.error} pending={actors.pending} error={actors.error}
          query={actorQuery} page={actorPage} emptyMessage="No staff match."
          onQueryChange={value => { setActorQuery(value); setActorPage(1); }}
          onPageChange={setActorPage}
          onSelect={option => setSelected({ id: String(option.id), name: option.name })}
          onClear={() => setSelected(undefined)}
          onRetry={() => retryActors(value => value + 1)} />
      </div>
      <label className="grid gap-1 text-sm">From (Manila)<Input type="date" name="from" defaultValue={filters.from ?? ""} /></label>
      <label className="grid gap-1 text-sm">To (Manila)<Input type="date" name="to" defaultValue={filters.to ?? ""} /></label>
    </ReportControls>
    {!data && !loaded.error && <TableSkeleton rows={6} />}
    {loaded.error && <ReadFeedback error={loaded.error} retry={() => retry(value => value + 1)} message="Loading audit trail…" />}
    {data && <>
      <p className="text-sm text-muted-foreground">{data.total} matching event(s)</p>
      <div className={cn("hidden overflow-x-auto rounded-lg border md:block", loaded.pending && "opacity-60")}>
        <Table>
          <TableHeader className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-card"><TableRow>
            <SortHeader label="When (Manila)" sortKey="at" sort={state.view.sort} direction={state.view.direction} onSort={toggleSort} />
            <SortHeader label="User" sortKey="actor" sort={state.view.sort} direction={state.view.direction} onSort={toggleSort} />
            <SortHeader label="Action" sortKey="label" sort={state.view.sort} direction={state.view.direction} onSort={toggleSort} />
            <SortHeader label="Reference" sortKey="reference" sort={state.view.sort} direction={state.view.direction} onSort={toggleSort} />
            <SortHeader label="Details" sortKey="detail" sort={state.view.sort} direction={state.view.direction} onSort={toggleSort} />
          </TableRow></TableHeader>
          <TableBody>
            {data.items.map(event => <TableRow key={event.key}>
              <TableCell className="whitespace-nowrap">{manila.format(new Date(event.at))}</TableCell>
              <TableCell>{event.actor}{event.role && <span className="block text-xs text-muted-foreground">{event.role}</span>}</TableCell>
              <TableCell><Badge variant="outline">{event.label}</Badge></TableCell>
              <TableCell className="whitespace-normal break-all">
                {event.references[0] ?? "—"}
              </TableCell>
              <TableCell className="min-w-48 whitespace-normal break-words">
                {event.details.length > 0 && <ul className="space-y-1">{event.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>}
              </TableCell>
            </TableRow>)}
            {!data.items.length && <TableRow><TableCell colSpan={5} className="p-0">
              <EmptyState icon={SearchX} title="No audit entries match" description="Try a different user, action, reference, or date range." />
            </TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
      <div className={cn("space-y-2 md:hidden", loaded.pending && "opacity-60")}>{data.items.map(event => <article key={event.key} className="space-y-2 rounded-lg border p-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2"><p className="font-medium">{event.actor}</p><Badge variant="outline">{event.label}</Badge></div>
        <p className="text-xs text-muted-foreground">{manila.format(new Date(event.at))}{event.role && " · " + event.role}</p>
        {event.references[0] && <p className="break-all text-xs">{event.references[0]}</p>}
        {event.details.length > 0 && <ul className="list-inside list-disc text-xs text-muted-foreground">{event.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>}
      </article>)}
        {!data.items.length && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No audit entries match.</p>}
      </div>
      <ReportPages page={state.page} more={data.hasMore} change={state.setPage} label="Audit pages"
        size={state.view.size} onSize={value => state.apply({ ...state.view, size: value })} />
    </>}
  </section>;
}
