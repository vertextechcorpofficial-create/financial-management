"use client";

import React, { useState, useEffect, useMemo } from "react";
import { useCashFlowStudio } from "../../../providers/CashFlowStudioProvider";
import { formatPHP } from "../../../utils/cfs-format";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AlertCircle, FileQuestion, Scale, HelpCircle, Search } from "lucide-react";
import { getLiveCashFlowEntries } from "../../../services/cash-flow-direct.service";
import { CFSEntryItem } from "../../../types";

const SECTION_LABELS: Record<string, string> = {
  OPERATING: "Operating activities",
  INVESTING: "Investing activities",
  FINANCING: "Financing activities",
  UNCLASSIFIED: "Unclassified",
};

export function CFSAccountMappingTab() {
  const { data, filters, liveSummaryData } = useCashFlowStudio();
  const unmapped = data.unmappedAccounts;
  const fetchKey =
    unmapped.length > 0 ? `${filters.entity}|${filters.startDate}|${filters.endDate}` : null;
  const [fetchResult, setFetchResult] = useState<{
    key: string;
    entries: CFSEntryItem[];
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const isLoading = fetchKey !== null && fetchResult?.key !== fetchKey;
  const unclassifiedEntries = useMemo(
    () => (fetchKey !== null && fetchResult?.key === fetchKey ? fetchResult.entries : []),
    [fetchKey, fetchResult]
  );

  useEffect(() => {
    if (!fetchKey) {
      return;
    }

    const controller = new AbortController();

    getLiveCashFlowEntries({
      startDate: filters.startDate,
      endDate: filters.endDate,
      activity: "UNCLASSIFIED",
      companyCode: filters.entity,
      size: 50,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setFetchResult({ key: fetchKey, entries: res.items || [] });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetchResult({ key: fetchKey, entries: [] });
        }
      });

    return () => controller.abort();
  }, [fetchKey, filters.startDate, filters.endDate, filters.entity]);

  // Aggregate document references per unclassified category
  const exceptions = useMemo(() => {
    return unmapped.map((item) => {
      const isMissingAccount = item.accountTitle.toLowerCase().includes("no account");
      const isImbalanced = item.accountTitle.toLowerCase().includes("unbalanced");

      const matchingVouchers = unclassifiedEntries.filter((v) => {
        if (isMissingAccount) {
          return !v.glCode || v.accountTitle.toLowerCase().includes("no account");
        }
        if (isImbalanced) {
          return v.accountTitle.toLowerCase().includes("unbalanced") || v.glCode === null;
        }
        return v.glCode === item.accountNumber || v.accountTitle === item.accountTitle;
      });

      const refs = Array.from(
        new Set(matchingVouchers.map((v) => v.transactionRef || v.jeNo).filter(Boolean))
      );
      const modules = Array.from(
        new Set(matchingVouchers.map((v) => v.sourceModule).filter(Boolean))
      );

      let issueType = "Unmapped COA Tag";
      let remediation = "Open Chart of Accounts and assign an Operating, Investing, or Financing tag to this account.";

      if (isMissingAccount) {
        issueType = "Missing GL Account Line";
        remediation =
          refs.length > 0
            ? `Open voucher(s) ${refs.join(", ")} in ${modules.join(" / ") || "Disbursement"} and select a valid expense/payable GL account for the undefined line.`
            : "Edit the affected disbursement or journal voucher and assign a valid GL account to the line.";
      } else if (isImbalanced) {
        issueType = "Imbalanced Voucher (Debit ≠ Credit)";
        remediation =
          refs.length > 0
            ? `Review voucher(s) ${refs.join(", ")} in ${modules.join(" / ") || "Disbursement"}. Rebalance the debit and credit lines so total debits equal total credits before posting.`
            : "Review the unbalanced journal entries and adjust debit or credit amounts so the entry totals balance.";
      }

      return {
        ...item,
        issueType,
        isMissingAccount,
        isImbalanced,
        references: refs.length > 0 ? refs : ["Pending ledger review"],
        modules: modules.length > 0 ? modules : ["General Ledger"],
        remediation,
      };
    });
  }, [unmapped, unclassifiedEntries]);

  // Flatten live summary activities into the 3-column GL account mapping rows
  const mappingRows = useMemo(() => {
    const activities = liveSummaryData?.activities ?? [];
    const rows: {
      key: string;
      lineLabel: string;
      sectionLabel: string;
      glCode: string | null;
      accountTitle: string;
    }[] = [];

    for (const act of activities) {
      const sectionLabel = SECTION_LABELS[act.code] || act.label || act.code;
      for (let i = 0; i < act.lines.length; i++) {
        const line = act.lines[i];
        rows.push({
          key: `${act.code}-${line.coaId ?? line.glCode ?? i}`,
          lineLabel: line.accountTitle,
          sectionLabel,
          glCode: line.glCode,
          accountTitle: line.accountTitle,
        });
      }
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;

    return rows.filter(
      (r) =>
        r.lineLabel.toLowerCase().includes(q) ||
        r.sectionLabel.toLowerCase().includes(q) ||
        (r.glCode && r.glCode.toLowerCase().includes(q))
    );
  }, [liveSummaryData?.activities, searchQuery]);

  return (
    <div className="flex flex-col gap-6">
      {/* Ledger Exceptions Table (shown when unmapped/unclassified items exist) */}
      {exceptions.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-card p-6 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <AlertCircle className="h-4 w-4" />
              <h3 className="text-sm font-bold">
                Ledger Exceptions & Remediation Actions ({exceptions.length})
              </h3>
            </div>
            {isLoading && (
              <span className="text-xs text-muted-foreground animate-pulse">
                Fetching document references...
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mb-4">
            Specific source transactions causing unclassified cash variances, with direct instructions on how to correct them.
          </p>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-b border-border/80 bg-muted/20">
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground w-[180px]">Issue Type</TableHead>
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground w-[200px]">Description</TableHead>
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground w-[160px]">Reference Document(s)</TableHead>
                  <TableHead className="text-xs font-bold uppercase text-muted-foreground w-[130px]">Source Module</TableHead>
                  <TableHead className="text-right text-xs font-bold uppercase text-muted-foreground w-[110px]">Variance (₱)</TableHead>
                  <TableHead className="text-left text-xs font-bold uppercase text-muted-foreground">Possible Solution & Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {exceptions.map((exc, idx) => (
                  <TableRow key={`${exc.accountNumber}-${idx}`} className="border-b border-border/40 text-xs hover:bg-muted/10 transition-colors">
                    <TableCell className="py-3 font-medium">
                      <div className="flex items-center gap-1.5">
                        {exc.isMissingAccount ? (
                          <FileQuestion className="h-4 w-4 text-rose-500 shrink-0" />
                        ) : exc.isImbalanced ? (
                          <Scale className="h-4 w-4 text-amber-500 shrink-0" />
                        ) : (
                          <HelpCircle className="h-4 w-4 text-blue-500 shrink-0" />
                        )}
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-semibold uppercase ${
                            exc.isMissingAccount
                              ? "border-rose-500/30 text-rose-600 bg-rose-500/10"
                              : exc.isImbalanced
                              ? "border-amber-500/30 text-amber-600 bg-amber-500/10"
                              : "border-blue-500/30 text-blue-600 bg-blue-500/10"
                          }`}
                        >
                          {exc.issueType}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="py-3 font-semibold text-foreground">
                      {exc.accountTitle}
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex flex-wrap gap-1">
                        {exc.references.map((ref) => (
                          <span
                            key={ref}
                            className="font-mono text-[11px] font-bold bg-muted px-2 py-0.5 rounded border border-border text-foreground"
                          >
                            {ref}
                          </span>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="py-3">
                      <div className="flex flex-wrap gap-1">
                        {exc.modules.map((mod) => (
                          <Badge key={mod} variant="secondary" className="text-[10px]">
                            {mod}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono py-3 font-bold text-rose-500 tabular-nums">
                      {formatPHP(exc.movement)}
                    </TableCell>
                    <TableCell className="py-3 text-muted-foreground leading-relaxed">
                      {exc.remediation}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* GL Account Mapping — 3-Column Table matching reference design */}
      <div className="rounded-xl border border-border/80 bg-card p-6 shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-muted">
          <h3 className="text-sm font-bold text-foreground">GL account mapping</h3>
          {unmapped.length === 0 ? (
            <Badge
              variant="outline"
              className="text-[11px] font-semibold text-emerald-500 border-emerald-500/30 bg-emerald-500/10"
            >
              All accounts mapped
            </Badge>
          ) : (
            <Badge variant="destructive" className="text-[11px] font-semibold">
              {unmapped.length} unmapped
            </Badge>
          )}
        </div>

        <p className="text-xs text-muted-foreground mt-3">
          {unmapped.length === 0
            ? "Every GL account received from the system for this period is mapped to a cash flow activity."
            : "Review the ledger exceptions above to resolve unclassified accounts."}
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            CURRENT MAPPING — FROM YOUR SYSTEM
          </span>

          <div className="relative w-full sm:w-[260px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by GL code, account, or section..."
              className="h-8 pl-8 text-xs bg-background"
            />
          </div>
        </div>

        {mappingRows.length > 0 ? (
          <div className="overflow-x-auto mt-3">
            <Table>
              <TableHeader>
                <TableRow className="border-b border-border/80 hover:bg-transparent">
                  <TableHead className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground w-[34%]">
                    CASH FLOW LINE / FIGURE
                  </TableHead>
                  <TableHead className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground w-[24%]">
                    SECTION
                  </TableHead>
                  <TableHead className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground w-[42%]">
                    GL ACCOUNTS
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {mappingRows.map((row) => (
                  <TableRow
                    key={row.key}
                    className="border-b border-border/40 text-xs hover:bg-muted/15 transition-colors"
                  >
                    <TableCell className="py-3 font-medium text-foreground">
                      {row.lineLabel}
                    </TableCell>
                    <TableCell className="py-3 text-muted-foreground">
                      {row.sectionLabel}
                    </TableCell>
                    <TableCell className="py-3 text-foreground">
                      {row.glCode ? (
                        <span className="font-mono text-muted-foreground mr-2">
                          {row.glCode}
                        </span>
                      ) : null}
                      <span>{row.accountTitle}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-muted-foreground">
            {searchQuery.trim()
              ? "No mapped GL accounts match your filter."
              : "No active account mapping data returned for the selected period."}
          </div>
        )}
      </div>
    </div>
  );
}
