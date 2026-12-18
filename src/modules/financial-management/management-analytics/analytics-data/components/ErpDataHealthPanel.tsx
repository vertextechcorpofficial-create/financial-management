"use client";

import { CheckCircle2, MinusCircle, XCircle } from "lucide-react";

import { Panel, PanelHead } from "./BoardKit";
import { useErpEndpoint } from "./useErpEndpoint";
import { StatusBadge } from "./StatusBadge";
import { normalizeCompanyCode } from "../../shared/company";

function cleanNote(value: string | null | undefined, fallback: string): string {
  const note = (value ?? "").trim();
  if (!note) return fallback;
  const stripped = note.replace(/^sample:\s*/i, "").trim();
  if (/\bsample\b/i.test(stripped)) return fallback;
  return stripped || fallback;
}

interface GlReconciliationItem {
  companyCode?: string;
  checkKey: string;
  label: string;
  variancePct: number;
  passed: boolean;
}

interface IntercompanyBalanceItem {
  companyCode?: string;
  counterpartyCode: string;
  ourRecordedAmount: number;
}

interface ReconciliationPayload {
  sample?: boolean;
  companyCode?: string;
  checkedAt?: string;
  completeness?: { passed: boolean; unmappedFieldCount?: number };
  glReconciliation?: GlReconciliationItem[] | null;
  intercompanyBalances?: IntercompanyBalanceItem[] | null;
  deduplication?: {
    passed: boolean;
    duplicatesRemovedCount?: number;
    duplicatesDetectedCount?: number;
    note?: string;
  };
  referentialIntegrity?: { passed: boolean; orphanRecordCount?: number };
  inputs?: { nullReasons?: Record<string, string> };
  companies?: ReconciliationPayload[];
}

interface HealthStream {
  companyCode?: string;
  streamKey: string;
  name: string;
  stewardPosition?: string | null;
  lastRecordAt?: string | null;
  status: string | null;
  pendingCount?: number;
  note?: string | null;
}

interface SourcesHealthPayload {
  sample?: boolean;
  companyCode?: string;
  checkedAt?: string;
  streams?: HealthStream[];
  companies?: SourcesHealthPayload[];
}

function normalizeReconciliation(data: ReconciliationPayload | null): ReconciliationPayload | null {
  if (!data) return null;
  if (!data.companies?.length) return data;
  const comps = data.companies;
  return {
    sample: data.sample,
    companyCode: data.companyCode,
    checkedAt: data.checkedAt,
    completeness: {
      passed: comps.every((c) => Boolean(c.completeness?.passed)),
      unmappedFieldCount: comps.reduce((sum, c) => sum + (c.completeness?.unmappedFieldCount ?? 0), 0),
    },
    glReconciliation: comps.flatMap((c) =>
      (c.glReconciliation ?? []).map((g) => ({ ...g, companyCode: g.companyCode ?? c.companyCode })),
    ),
    intercompanyBalances: comps.flatMap((c) =>
      (c.intercompanyBalances ?? []).map((b) => ({ ...b, companyCode: b.companyCode ?? c.companyCode })),
    ),
    deduplication: {
      passed: comps.every((c) => Boolean(c.deduplication?.passed)),
      duplicatesRemovedCount: comps.reduce((sum, c) => sum + (c.deduplication?.duplicatesRemovedCount ?? 0), 0),
      duplicatesDetectedCount: comps.reduce((sum, c) => sum + (c.deduplication?.duplicatesDetectedCount ?? 0), 0),
    },
    referentialIntegrity: {
      passed: comps.every((c) => Boolean(c.referentialIntegrity?.passed)),
      orphanRecordCount: comps.reduce((sum, c) => sum + (c.referentialIntegrity?.orphanRecordCount ?? 0), 0),
    },
    inputs: comps.find((c) => c.inputs?.nullReasons)?.inputs,
  };
}

function flattenStreams(data: SourcesHealthPayload | null): HealthStream[] {
  if (!data) return [];
  if (data.companies?.length) {
    return data.companies.flatMap((c) =>
      (c.streams ?? []).map((s) => ({ ...s, companyCode: s.companyCode ?? c.companyCode })),
    );
  }
  return data.streams ?? [];
}

export function ErpDataHealthPanel({ period, companyCode = "ALL" }: { period: string; companyCode?: string }) {
  const resolvedCompany = normalizeCompanyCode(companyCode);
  const recon = useErpEndpoint<ReconciliationPayload>("reconciliation", { period, companyCode: resolvedCompany });
  const health = useErpEndpoint<SourcesHealthPayload>("sources/health", { companyCode: resolvedCompany });

  if (!recon.loading && !health.loading && !recon.available && !health.available) {
    return null;
  }

  const reconData = normalizeReconciliation(recon.data);
  const allStreams = flattenStreams(health.data);

  const intercompanyBalances = reconData?.intercompanyBalances ?? [];
  const gates = reconData
    ? [
        {
          key: "COMPLETENESS",
          label: "Completeness",
          state: reconData.completeness ? (reconData.completeness.passed ? "PASS" : "FAIL") : "PENDING",
          detail: reconData.completeness
            ? `${reconData.completeness.unmappedFieldCount ?? 0} unmapped critical fields`
            : "Not checked yet",
        },
        {
          key: "RECONCILIATION",
          label: "GL Reconciliation",
          state:
            reconData.glReconciliation && reconData.glReconciliation.length > 0
              ? reconData.glReconciliation.every((g) => g.passed)
                ? "PASS"
                : "FAIL"
              : "PENDING",
          detail:
            reconData.glReconciliation && reconData.glReconciliation.length > 0
              ? `${reconData.glReconciliation.length} subledger-to-GL ties checked`
              : (reconData.inputs?.nullReasons?.glReconciliation ?? "Pending GL tie-out"),
        },
        {
          key: "INTERCOMPANY",
          label: "Intercompany Matching",
          state:
            intercompanyBalances.length > 0
              ? intercompanyBalances.every((b) => Number.isFinite(b.ourRecordedAmount))
                ? "PASS"
                : "FAIL"
              : "PENDING",
          detail:
            intercompanyBalances.length > 0
              ? `${intercompanyBalances.length} counterparty balances reported`
              : (reconData.inputs?.nullReasons?.intercompanyBalances ?? "No intercompany balances reported"),
        },
        {
          key: "DEDUPLICATION",
          label: "Deduplication",
          state: reconData.deduplication ? (reconData.deduplication.passed ? "PASS" : "FAIL") : "PENDING",
          detail: reconData.deduplication
            ? cleanNote(
                reconData.deduplication.note,
                reconData.deduplication.duplicatesDetectedCount !== undefined
                  ? `${reconData.deduplication.duplicatesDetectedCount} duplicate document rows detected`
                  : `${reconData.deduplication.duplicatesRemovedCount ?? 0} duplicates removed`,
              )
            : "Not checked yet",
        },
        {
          key: "REFERENTIAL_INTEGRITY",
          label: "Referential Integrity",
          state: reconData.referentialIntegrity
            ? reconData.referentialIntegrity.passed
              ? "PASS"
              : "FAIL"
            : "PENDING",
          detail: reconData.referentialIntegrity
            ? `${reconData.referentialIntegrity.orphanRecordCount ?? 0} orphan unit/site records`
            : "Not checked yet",
        },
      ]
    : [];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel>
        <PanelHead
          title="ERP Pipeline Validation Gates"
          description={period}
          right={null}
        />
        <div className="divide-y divide-border/50 px-4">
          {recon.loading ? (
            <p className="py-5 text-xs text-muted-foreground">Loading ERP validation gates…</p>
          ) : !recon.available || gates.length === 0 ? (
            <p className="py-5 text-xs text-muted-foreground">ERP reconciliation endpoint not available yet.</p>
          ) : (
            gates.map((g) => (
              <div key={g.key} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {g.state === "PASS" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  ) : g.state === "FAIL" ? (
                    <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
                  ) : (
                    <MinusCircle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{g.label}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{g.detail}</p>
                  </div>
                </div>
                <StatusBadge tone={g.state === "PASS" ? "success" : g.state === "FAIL" ? "danger" : "neutral"}>
                  {g.state === "PASS" ? "Pass" : g.state === "FAIL" ? "Fail" : "Not run"}
                </StatusBadge>
              </div>
            ))
          )}
        </div>
      </Panel>

      <Panel>
        <PanelHead
          title="ERP Upstream Stream Freshness"
          description="Live activity and pending queue."
          right={null}
        />
        <div className="divide-y divide-border/50 px-4">
          {health.loading ? (
            <p className="py-5 text-xs text-muted-foreground">Checking ERP stream freshness…</p>
          ) : !health.available || !allStreams.length ? (
            <p className="py-5 text-xs text-muted-foreground">ERP source health endpoint not available yet.</p>
          ) : (
            allStreams.map((s) => (
              <div key={`${s.companyCode ?? ""}-${s.streamKey}`} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    <span>{s.name}</span>
                    {s.companyCode ? (
                      <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {s.companyCode}
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {cleanNote(s.note, s.stewardPosition || "Synced from source")}
                    {s.pendingCount ? ` · ${s.pendingCount} pending` : ""}
                  </p>
                </div>
                <StatusBadge tone={s.status === "OK" ? "success" : s.status ? "warning" : "neutral"}>
                  {s.status === "OK" ? "Fresh" : (s.status ?? "Unknown")}
                </StatusBadge>
              </div>
            ))
          )}
        </div>
      </Panel>
    </div>
  );
}
