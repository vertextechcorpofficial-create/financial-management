"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConsoleDialog, Kv, Panel } from "../../console/components/ui";
import { policiesApi, policyRequest } from "../policy-client";
import { policyVersionDate } from "../policy-labels";
import type { PolicySnapshot, PolicyVersionDetail, PolicyVersionSummary } from "../policy-types";

function StatusChip({ status }: { status: "ACTIVE" | "ARCHIVED" }) {
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${
    status === "ACTIVE"
      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
      : "border-border bg-muted/40 text-muted-foreground"
  }`}>{status === "ACTIVE" ? "Active" : "Archived"}</span>;
}

export function SnapshotView({ snapshot }: { snapshot: PolicySnapshot }) {
  const documentNames = new Map(snapshot.documentTypes.map(type => [type.id, type.name]));
  const settings = snapshot.settings;
  return <div className="space-y-4">
    <Panel title="Savings and membership">
      {settings ? <Kv rows={[
        ["Membership fee", settings.membershipFee],
        ["Minimum savings per cutoff", settings.minimumSavings],
        ["Maintaining balance", settings.maintainingBalance],
        ["Withdrawals per year", String(settings.withdrawalsPerYear)],
        ["Take-home floor", settings.floorMode === "FIXED" ? settings.floorFixedAmount ?? "-" : `${settings.floorPercent ?? "0"}%`],
        ["Payment order", settings.paymentOrder === "PENALTIES_FIRST" ? "Penalties first" : "Installments first"],
      ]} /> : <p className="text-sm text-muted-foreground">No membership settings were saved in this version.</p>}
    </Panel>

    <Panel title="Loan products">
      {snapshot.products.length === 0
        ? <p className="text-sm text-muted-foreground">No loan products were saved in this version.</p>
        : <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>Product</TableHead><TableHead>Kind</TableHead><TableHead>Terms</TableHead><TableHead>Documents</TableHead></TableRow></TableHeader>
          <TableBody>{snapshot.products.map(product => <TableRow key={product.id}>
            <TableCell className="whitespace-normal">
              <span className="font-medium">{product.name}</span>
              <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">{product.code} · {product.prefix}</span>
            </TableCell>
            <TableCell>{product.kind === "CASH" ? "Cash" : "Goods"}</TableCell>
            <TableCell className="whitespace-normal text-xs text-muted-foreground">
              {product.termsMonths.join(", ")} months
            </TableCell>
            <TableCell className="whitespace-normal text-xs text-muted-foreground">
              {product.documentRules.length
                ? product.documentRules.map(rule => documentNames.get(rule.documentTypeId) ?? rule.documentTypeId).join(", ")
                : "None"}
            </TableCell>
          </TableRow>)}</TableBody>
        </Table></div>}
    </Panel>

    <Panel title="Required documents">
      <div className="grid gap-4 sm:grid-cols-2">
        {(["MEMBERSHIP", "CLEARANCE"] as const).map(scope => <div key={scope}>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {scope === "MEMBERSHIP" ? "Membership" : "Exit clearance"}
          </p>
          {(() => {
            const rules = snapshot.documentRules.filter(rule => rule.scope === scope && rule.isActive);
            return rules.length ? <ul className="space-y-1 text-sm">{rules.map(rule => <li key={rule.documentTypeId} className="flex justify-between gap-2">
              <span>{documentNames.get(rule.documentTypeId) ?? rule.documentTypeId}</span>
              <span className="text-xs text-muted-foreground">{rule.enforcement}</span>
            </li>)}</ul> : <p className="text-sm text-muted-foreground">None</p>;
          })()}
        </div>)}
      </div>
    </Panel>

    <Panel title="Chart of accounts and mappings">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Accounts</p>
          <ul className="space-y-1 text-sm">{snapshot.accounts.map(account => <li key={account.id} className="flex justify-between gap-2">
            <span className="font-mono text-xs">{account.code}</span>
            <span className="flex-1 truncate">{account.name}</span>
            <span className="text-xs text-muted-foreground">{account.isActive ? account.classification : "Inactive"}</span>
          </li>)}</ul>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Mappings</p>
          <ul className="space-y-1 text-sm">{snapshot.mappings.map(mapping => {
            const account = snapshot.accounts.find(row => row.id === mapping.accountId);
            return <li key={mapping.id} className="flex justify-between gap-2">
              <span>{mapping.purpose.replaceAll("_", " ")}</span>
              <span className="text-xs text-muted-foreground">{account ? `${account.code} · ${account.name}` : mapping.accountId}</span>
            </li>;
          })}</ul>
        </div>
      </div>
    </Panel>
  </div>;
}

export function PolicyVersions({ versions }: { versions: PolicyVersionSummary[] }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<PolicyVersionDetail>();
  const [error, setError] = useState("");

  async function view(version: PolicyVersionSummary) {
    setOpen(true);
    setDetail(undefined);
    setError("");
    try {
      setDetail(await policyRequest<PolicyVersionDetail>(`${policiesApi}/versions/${version.id}`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load the policy version.");
    }
  }

  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <div>
      <h2 className="font-semibold">Policy version history</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Each save publishes an immutable snapshot. Public versions stay read-only, and records keep the version they were created under.
      </p>
    </div>
    {versions.length === 0
      ? <p className="text-sm text-muted-foreground">No policy versions have been published yet.</p>
      : <div className="overflow-x-auto"><Table>
        <TableHeader><TableRow>
          <TableHead>Version</TableHead><TableHead>Status</TableHead><TableHead>Effective</TableHead>
          <TableHead>Modified by</TableHead><TableHead>Summary</TableHead><TableHead className="w-16" />
        </TableRow></TableHeader>
        <TableBody>{versions.map(version => <TableRow key={version.id}>
          <TableCell className="font-mono font-medium">{version.label}</TableCell>
          <TableCell><StatusChip status={version.status} /></TableCell>
          <TableCell className="whitespace-normal text-xs text-muted-foreground">{policyVersionDate(version.effectiveAt)}</TableCell>
          <TableCell className="whitespace-normal text-xs">{version.createdByName ?? "System migration"}</TableCell>
          <TableCell className="max-w-[26rem] whitespace-normal text-xs text-muted-foreground">
            <span className="line-clamp-2">{version.summary ?? "—"}</span>
          </TableCell>
          <TableCell><Button type="button" size="sm" variant="outline" onClick={() => void view(version)}>View</Button></TableCell>
        </TableRow>)}</TableBody>
      </Table></div>}

    <ConsoleDialog
      open={open}
      onOpenChange={setOpen}
      title={detail ? `Policy ${detail.label}` : "Policy version"}
      description={detail ? <span className="text-xs">{policyVersionDate(detail.effectiveAt)} · {detail.status === "ACTIVE" ? "Active" : "Archived"} · {detail.createdByName ?? "System migration"}</span> : undefined}
      wide
      footer={<Button variant="outline" onClick={() => setOpen(false)}>Close</Button>}
    >
      {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      {!error && !detail && <p role="status" className="text-sm text-muted-foreground">Loading the snapshot…</p>}
      {detail && <SnapshotView snapshot={detail.snapshot} />}
    </ConsoleDialog>
  </section>;
}
