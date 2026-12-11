import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { proxySpring } from "@/app/api/fm/financial-statements/adjusting-journal-entries/_spring";
import { referenceResponse, requireOnboarding, requireWorkspace } from "../_references";
import { getBankReconciliationMasterOptions } from "@/modules/financial-management/treasury/bank-reconciliation/server/master-options";
import {
  getBankConfiguration,
  getBankConfigurationForOnboarding
} from "@/modules/financial-management/treasury/bank-reconciliation/server/configuration";
import { getOpenPeriod, getPeriod, getPostingPeriodId } from "@/modules/financial-management/treasury/bank-reconciliation/server/periods";
import { getLedger } from "@/modules/financial-management/treasury/bank-reconciliation/server/ledger";
import { getTransactions } from "@/modules/financial-management/treasury/bank-reconciliation/server/transactions";
import { getPosting } from "@/modules/financial-management/treasury/bank-reconciliation/server/posting";
import { getReports } from "@/modules/financial-management/treasury/bank-reconciliation/server/reports";
import { getAuditHistory, getClosedPeriods } from "@/modules/financial-management/treasury/bank-reconciliation/server/history-reports";
import { getPeriodHistory } from "@/modules/financial-management/treasury/bank-reconciliation/server/history";
import { createPeriod, savePeriod } from "@/modules/financial-management/treasury/bank-reconciliation/server/period-writes";
import {
  addLine,
  adjustmentQueue,
  bankOffsetAccount,
  bankTreatment,
  deleteLine,
  ledgerTreatment
} from "@/modules/financial-management/treasury/bank-reconciliation/server/transaction-writes";
import {
  autoMatchPeriod,
  changeMatchAccount,
  matchPeriod,
  undoMatches,
  unmatchPeriod
} from "@/modules/financial-management/treasury/bank-reconciliation/server/matching-writes";
import { refreshLedger } from "@/modules/financial-management/treasury/bank-reconciliation/server/refresh";
import {
  closePeriod,
  getLifecycleReceipt,
  nextPeriod,
  reopenPeriod
} from "@/modules/financial-management/treasury/bank-reconciliation/server/lifecycle";
import {
  getPostingRequest,
  savePostingDate,
  savePostingDepartment
} from "@/modules/financial-management/treasury/bank-reconciliation/server/posting-writes";
import { executePosting, type PostingAction } from "@/modules/financial-management/treasury/bank-reconciliation/server/posting-service";
import {
  getPostingExportData,
  getReconcileExportData,
  getReportsExportData,
  recordPostingExport,
  recordReconcileExport,
  recordReportsExport
} from "@/modules/financial-management/treasury/bank-reconciliation/server/exports";
import { createAccountMaster, createCompanyMaster } from "@/modules/financial-management/treasury/bank-reconciliation/server/masters";
import { BankReconciliationRequestError } from "@/modules/financial-management/treasury/bank-reconciliation/server/errors";
import { getLedgerSource } from "@/modules/financial-management/treasury/bank-reconciliation/server/ledger-source";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ROOT = "/api/v1/treasury/bank-reconciliation";
const id = "[1-9]\\d{0,17}";

function optionalId(value: string | null): number | null {
  if (value === null || value === "") return null;
  if (!/^\d+$/.test(value)) throw new BankReconciliationRequestError(400, "Invalid history boundary.");
  return Number(value);
}

async function forward(request: NextRequest, { params }: { params: Promise<{ operation: string[] }> }) {
  const { operation } = await params;
  const path = operation.join("/");
  const method = request.method;
  const rawBody = method === "GET" ? undefined : await request.text();

  const bankConfigurationMatch = new RegExp(`^banks/(${id})/configuration$`).exec(path);
  const bankOpenPeriodMatch = new RegExp(`^banks/(${id})/open-period$`).exec(path);
  const bankPostingPeriodMatch = new RegExp(`^banks/(${id})/posting-period$`).exec(path);
  const periodDetailMatch = new RegExp(`^periods/(${id})$`).exec(path);
  const periodLedgerMatch = new RegExp(`^periods/(${id})/ledger$`).exec(path);
  const periodTransactionsMatch = new RegExp(`^periods/(${id})/transactions$`).exec(path);
  const periodPostingMatch = new RegExp(`^periods/(${id})/posting$`).exec(path);
  const periodReportsMatch = new RegExp(`^periods/(${id})/reports$`).exec(path);
  const periodAuditMatch = new RegExp(`^periods/(${id})/reports/audit$`).exec(path);
  const periodClosedMatch = new RegExp(`^periods/(${id})/reports/closed-periods$`).exec(path);
  const periodReconcileExportMatch = new RegExp(`^periods/(${id})/export-data$`).exec(path);
  const periodPostingExportMatch = new RegExp(`^periods/(${id})/posting/export-data$`).exec(path);
  const periodReportsExportMatch = new RegExp(`^periods/(${id})/reports/export-data$`).exec(path);
  const periodLifecycleReceiptMatch = new RegExp(`^periods/(${id})/lifecycle-requests/([0-9a-fA-F-]{36})$`).exec(path);
  const periodPostingRequestMatch = new RegExp(`^periods/(${id})/posting-requests/([^/]+)$`).exec(path);
  const periodLedgerSourceMatch = new RegExp(`^periods/(${id})/ledger/(${id})/source$`).exec(path);
  if (method === "GET" && periodLedgerSourceMatch) {
    const closureParam = request.nextUrl.searchParams.get("closureId");
    if (closureParam !== null && (!/^\d+$/.test(closureParam) || Number(closureParam) <= 0)) {
      return NextResponse.json({ message: "Invalid closure ID." }, { status: 400 });
    }
    const directus = await referenceResponse(async (access) => {
      requireWorkspace(access, "reconcile");
      return getLedgerSource(
        Number(periodLedgerSourceMatch[1]),
        Number(periodLedgerSourceMatch[2]),
        closureParam === null ? null : Number(closureParam),
        request.signal
      );
    });
    if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "spring-gl-feed");
    return directus;
  }
  if (
    method === "GET"
    && (path === "master-options" || path === "periods" || bankConfigurationMatch || bankOpenPeriodMatch || bankPostingPeriodMatch || periodDetailMatch || periodLedgerMatch || periodTransactionsMatch || periodPostingMatch || periodReportsMatch || periodAuditMatch || periodClosedMatch || periodReconcileExportMatch || periodPostingExportMatch || periodReportsExportMatch || periodLifecycleReceiptMatch || periodPostingRequestMatch)
  ) {
    const onboarding = request.nextUrl.searchParams.get("onboarding") === "true";
    const closureParam = request.nextUrl.searchParams.get("closureId");
    if (closureParam !== null && (!/^\d+$/.test(closureParam) || Number(closureParam) <= 0)) {
      return NextResponse.json({ message: "Invalid closure ID." }, { status: 400 });
    }
    const directus = await referenceResponse(async (access) => {
      if (path === "master-options") {
        requireWorkspace(access, "reconcile");
        return getBankReconciliationMasterOptions(request.signal);
      }
      if (path === "periods") {
        const params = request.nextUrl.searchParams;
        return getPeriodHistory({
          bankId: params.get("bankId"),
          search: params.get("search"),
          page: params.get("page"),
          pageSize: params.get("pageSize")
        }, request.signal);
      }
      if (bankConfigurationMatch) {
        const bankId = Number(bankConfigurationMatch[1]);
        if (onboarding) {
          requireOnboarding(access);
          return getBankConfigurationForOnboarding(bankId, request.signal);
        }
        requireWorkspace(access, "reconcile");
        return getBankConfiguration(bankId, request.signal);
      }
      if (bankOpenPeriodMatch) {
        requireWorkspace(access, "reconcile");
        return getOpenPeriod(Number(bankOpenPeriodMatch[1]), request.signal);
      }
      if (bankPostingPeriodMatch) {
        requireWorkspace(access, "posting");
        return getPostingPeriodId(Number(bankPostingPeriodMatch[1]), request.signal);
      }
      if (periodDetailMatch) {
        requireWorkspace(access, "reconcile");
        return getPeriod(
          Number(periodDetailMatch[1]),
          closureParam === null ? null : Number(closureParam),
          request.signal
        );
      }
      if (periodLedgerMatch) {
        requireWorkspace(access, "reconcile");
        const params = request.nextUrl.searchParams;
        const page = params.get("page");
        const pageSize = params.get("pageSize");
        return getLedger(
          Number(periodLedgerMatch[1]),
          page === null ? 1 : Number(page),
          pageSize === null ? 25 : Number(pageSize),
          closureParam === null ? null : Number(closureParam),
          request.signal
        );
      }
      if (periodTransactionsMatch) {
        requireWorkspace(access, "reconcile");
        const params = request.nextUrl.searchParams;
        return getTransactions(Number(periodTransactionsMatch[1]), {
          filter: params.get("filter"),
          search: params.get("search"),
          bankPage: params.get("bankPage"),
          ledgerPage: params.get("ledgerPage"),
          pageSize: params.get("pageSize"),
          closureId: closureParam === null ? null : Number(closureParam)
        }, request.signal);
      }
      if (periodPostingMatch) {
        requireWorkspace(access, "posting");
        return getPosting(
          Number(periodPostingMatch[1]),
          closureParam === null ? null : Number(closureParam),
          request.signal,
          false,
          access.actor.id
        );
      }
      if (periodReportsMatch) {
        requireWorkspace(access, "reports");
        return getReports(
          Number(periodReportsMatch[1]),
          closureParam === null ? null : Number(closureParam),
          request.nextUrl.searchParams.get("report"),
          access.actor.id,
          access.actor.name,
          request.signal
        );
      }
      if (periodAuditMatch) {
        requireWorkspace(access, "reports");
        const params = request.nextUrl.searchParams;
        const page = params.get("page");
        const pageSize = params.get("pageSize");
        const through = params.get("throughEventId");
        return getAuditHistory(
          Number(periodAuditMatch[1]),
          page === null ? 1 : Number(page),
          pageSize === null ? 25 : Number(pageSize),
          through === null ? null : Number(through),
          {
            search: params.get("search"),
            action: params.get("action"),
            actorId: params.get("actorId"),
            fromDate: params.get("fromDate"),
            toDate: params.get("toDate")
          },
          request.signal
        );
      }
      if (periodClosedMatch) {
        requireWorkspace(access, "reports");
        const params = request.nextUrl.searchParams;
        const page = params.get("page");
        const pageSize = params.get("pageSize");
        const through = params.get("throughClosureId");
        return getClosedPeriods(
          Number(periodClosedMatch[1]),
          page === null ? 1 : Number(page),
          pageSize === null ? 25 : Number(pageSize),
          through === null ? null : Number(through),
          params.get("periodMonth"),
          request.signal
        );
      }
      if (periodReconcileExportMatch) {
        requireWorkspace(access, "reconcile");
        const params = request.nextUrl.searchParams;
        return getReconcileExportData(
          Number(periodReconcileExportMatch[1]),
          params.get("version"),
          params.get("bankVersion"),
          params.get("format") ?? "",
          closureParam === null ? null : Number(closureParam),
          access.actor.id,
          access.actor.name,
          request.signal
        );
      }
      if (periodPostingExportMatch) {
        requireWorkspace(access, "posting");
        const params = request.nextUrl.searchParams;
        return getPostingExportData(
          Number(periodPostingExportMatch[1]),
          params.get("version"),
          params.get("bankVersion"),
          params.get("format") ?? "",
          closureParam === null ? null : Number(closureParam),
          access.actor.id,
          access.actor.name,
          request.signal
        );
      }
      if (periodReportsExportMatch) {
        requireWorkspace(access, "reports");
        const params = request.nextUrl.searchParams;
        const filters: Record<string, string> = {};
        for (const key of ["itemType", "bucket", "search", "status", "action", "actorId", "fromDate", "toDate", "periodMonth"]) {
          const value = params.get(key);
          if (value !== null) filters[key] = value;
        }
        return getReportsExportData(
          Number(periodReportsExportMatch[1]),
          params.get("version"),
          params.get("bankVersion"),
          params.get("format") ?? "",
          closureParam === null ? null : Number(closureParam),
          params.get("report") || null,
          filters,
          optionalId(params.get("throughEventId")),
          optionalId(params.get("throughClosureId")),
          access.actor.id,
          access.actor.name,
          request.signal
        );
      }
      if (periodLifecycleReceiptMatch) {
        const receipt = await getLifecycleReceipt(
          Number(periodLifecycleReceiptMatch[1]),
          periodLifecycleReceiptMatch[2],
          request.signal
        );
        requireWorkspace(access, receipt.action === "NEXT" ? "reconcile" : "posting");
        return receipt.response;
      }
      if (periodPostingRequestMatch) {
        requireWorkspace(access, "posting");
        return getPostingRequest(
          Number(periodPostingRequestMatch[1]),
          periodPostingRequestMatch[2],
          request.signal
        );
      }
      throw new BankReconciliationRequestError(404, "Unknown Bank Reconciliation read operation.");
    });
    if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
    return directus;
  }
  const periodCreateMatch = method === "POST" && path === "periods";
  const periodSaveMatch = method === "PUT" ? new RegExp(`^periods/(${id})$`).exec(path) : null;
  const lineAddMatch = method === "POST" ? new RegExp(`^periods/(${id})/lines/(BANK|LEDGER)$`).exec(path) : null;
  const lineDeleteMatch = method === "DELETE" ? new RegExp(`^periods/(${id})/lines/(BANK|LEDGER)/(${id})$`).exec(path) : null;
  const lineTreatmentMatch = method === "PUT" ? new RegExp(`^periods/(${id})/lines/(BANK|LEDGER)/(${id})/treatment$`).exec(path) : null;
  const bankOffsetMatch = method === "PUT" ? new RegExp(`^periods/(${id})/lines/BANK/(${id})/offset-account$`).exec(path) : null;
  const adjustmentQueueMatch = method === "PUT" ? new RegExp(`^periods/(${id})/lines/(BANK|LEDGER)/(${id})/adjustment-queue$`).exec(path) : null;
  const periodRefreshMatch = method === "POST" ? new RegExp(`^periods/(${id})/ledger/refresh$`).exec(path) : null;
  const periodCloseMatch = method === "POST" ? new RegExp(`^periods/(${id})/close$`).exec(path) : null;
  const periodReopenMatch = method === "POST" ? new RegExp(`^periods/(${id})/reopen$`).exec(path) : null;
  const periodNextMatch = method === "POST" ? new RegExp(`^periods/(${id})/next-period$`).exec(path) : null;
  const postingDateMatch = method === "PUT" ? new RegExp(`^periods/(${id})/posting-date$`).exec(path) : null;
  const postingDepartmentMatch = method === "PUT" ? new RegExp(`^periods/(${id})/posting-department$`).exec(path) : null;
  const postingActionMatch = method === "POST" ? new RegExp(`^periods/(${id})/posting/(post|reverse|retry|withdraw)$`).exec(path) : null;
  const reconcileExportRecordMatch = method === "POST" ? new RegExp(`^periods/(${id})/exports$`).exec(path) : null;
  const postingExportRecordMatch = method === "POST" ? new RegExp(`^periods/(${id})/posting/exports$`).exec(path) : null;
  const reportsExportRecordMatch = method === "POST" ? new RegExp(`^periods/(${id})/reports/exports$`).exec(path) : null;
  const mastersAccountMatch = method === "POST" && path === "masters/accounts";
  const mastersCompanyMatch = method === "POST" && path === "masters/companies";
  const matchCreateMatch = method === "POST" ? new RegExp(`^periods/(${id})/matches$`).exec(path) : null;
  const matchesUndoMatch = method === "POST" ? new RegExp(`^periods/(${id})/matches/undo$`).exec(path) : null;
  const matchesAutoMatch = method === "POST" ? new RegExp(`^periods/(${id})/matches/auto$`).exec(path) : null;
  const matchDeleteMatch = method === "DELETE" ? new RegExp(`^periods/(${id})/matches/(${id})$`).exec(path) : null;
  const matchOffsetMatch = method === "PUT" ? new RegExp(`^periods/(${id})/matches/(${id})/offset-account$`).exec(path) : null;
  const transactionWriteMatch = lineAddMatch || lineDeleteMatch || lineTreatmentMatch || bankOffsetMatch || adjustmentQueueMatch || periodRefreshMatch || periodCloseMatch || periodReopenMatch || periodNextMatch || postingDateMatch || postingDepartmentMatch || postingActionMatch || reconcileExportRecordMatch || postingExportRecordMatch || reportsExportRecordMatch || mastersAccountMatch || mastersCompanyMatch || matchCreateMatch || matchesUndoMatch || matchesAutoMatch || matchDeleteMatch || matchOffsetMatch;
  if (periodCreateMatch || periodSaveMatch || transactionWriteMatch) {
    let body: unknown;
    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      return NextResponse.json({ message: "Invalid Bank Reconciliation request." }, { status: 400 });
    }
    const directus = await referenceResponse(async (access) => {
      if (periodCreateMatch) {
        requireWorkspace(access, "reconcile");
        return createPeriod(body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (periodSaveMatch) {
        requireWorkspace(access, "reconcile");
        return savePeriod(Number(periodSaveMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (lineAddMatch) {
        requireWorkspace(access, "reconcile");
        return addLine(Number(lineAddMatch[1]), lineAddMatch[2], body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (lineDeleteMatch) {
        requireWorkspace(access, "reconcile");
        const version = body && typeof body === "object" ? (body as { version?: unknown }).version : null;
        return deleteLine(Number(lineDeleteMatch[1]), lineDeleteMatch[2], Number(lineDeleteMatch[3]), version, access.actor.id, request.signal);
      }
      if (lineTreatmentMatch) {
        requireWorkspace(access, "reconcile");
        const periodId = Number(lineTreatmentMatch[1]);
        const side = lineTreatmentMatch[2];
        const lineId = Number(lineTreatmentMatch[3]);
        return side === "LEDGER"
          ? ledgerTreatment(periodId, lineId, body as Record<string, unknown>, access.actor.id, request.signal)
          : bankTreatment(periodId, lineId, body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (bankOffsetMatch) {
        requireWorkspace(access, "reconcile");
        return bankOffsetAccount(Number(bankOffsetMatch[1]), Number(bankOffsetMatch[2]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (adjustmentQueueMatch) {
        requireWorkspace(access, "reconcile");
        return adjustmentQueue(
          Number(adjustmentQueueMatch[1]),
          adjustmentQueueMatch[2],
          Number(adjustmentQueueMatch[3]),
          body as Record<string, unknown>,
          access.actor.id,
          request.signal
        );
      }
      if (periodRefreshMatch) {
        requireWorkspace(access, "reconcile");
        const periodId = Number(periodRefreshMatch[1]);
        const feedResponse = await proxySpring(
          `${ROOT}/periods/${periodId}/ledger/feed`,
          { method: "GET", cache: "no-store" },
          undefined,
          60000
        );
        if (!feedResponse.ok) {
          const error = await feedResponse.json().catch(() => null) as { message?: string } | null;
          throw new BankReconciliationRequestError(
            feedResponse.status >= 500 ? 503 : feedResponse.status,
            error?.message || "Unable to load the GL feed."
          );
        }
        const feed = await feedResponse.json();
        const version = body && typeof body === "object" ? (body as { version?: unknown }).version : null;
        return refreshLedger(periodId, version, feed, access.actor.id, request.signal);
      }
      if (periodCloseMatch) {
        requireWorkspace(access, "posting");
        const periodId = Number(periodCloseMatch[1]);
        const feedResponse = await proxySpring(
          `${ROOT}/periods/${periodId}/ledger/feed`,
          { method: "GET", cache: "no-store" },
          undefined,
          60000
        );
        if (!feedResponse.ok) {
          const error = await feedResponse.json().catch(() => null) as { message?: string } | null;
          throw new BankReconciliationRequestError(
            feedResponse.status >= 500 ? 503 : feedResponse.status,
            error?.message || "Unable to load the GL feed."
          );
        }
        const feed = await feedResponse.json();
        return closePeriod(periodId, body as Record<string, unknown>, access.actor.id, access.actor.name, feed, request.signal);
      }
      if (periodReopenMatch) {
        requireWorkspace(access, "posting");
        return reopenPeriod(Number(periodReopenMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (periodNextMatch) {
        requireWorkspace(access, "posting");
        return nextPeriod(Number(periodNextMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (postingDateMatch) {
        requireWorkspace(access, "posting");
        return savePostingDate(Number(postingDateMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (postingDepartmentMatch) {
        requireWorkspace(access, "posting");
        return savePostingDepartment(Number(postingDepartmentMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (postingActionMatch) {
        requireWorkspace(access, "posting");
        const actions: Record<string, PostingAction> = {
          post: "POST",
          reverse: "REVERSE",
          retry: "RETRY",
          withdraw: "WITHDRAW"
        };
        return executePosting(
          Number(postingActionMatch[1]),
          actions[postingActionMatch[2]],
          body as Record<string, unknown>,
          access.actor.id,
          request.signal
        );
      }
      if (reconcileExportRecordMatch) {
        requireWorkspace(access, "reconcile");
        return recordReconcileExport(Number(reconcileExportRecordMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (postingExportRecordMatch) {
        requireWorkspace(access, "posting");
        return recordPostingExport(Number(postingExportRecordMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (reportsExportRecordMatch) {
        requireWorkspace(access, "reports");
        return recordReportsExport(Number(reportsExportRecordMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (mastersAccountMatch) {
        requireWorkspace(access, "reconcile");
        return createAccountMaster(body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (mastersCompanyMatch) {
        requireWorkspace(access, "reconcile");
        return createCompanyMaster(body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (matchCreateMatch) {
        requireWorkspace(access, "reconcile");
        // Forward origin + session cookie so manual-match CHECK write-back
        // can call the check-clearing action endpoint over HTTP (silo: no
        // direct service import from BR server code).
        return matchPeriod(Number(matchCreateMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal, {
          origin: request.nextUrl.origin,
          cookie: request.headers.get("cookie") ?? ""
        });
      }
      if (matchesUndoMatch) {
        requireWorkspace(access, "reconcile");
        return undoMatches(Number(matchesUndoMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal);
      }
      if (matchesAutoMatch) {
        requireWorkspace(access, "reconcile");
        // Forward origin + session cookie so auto-match pass-1 CHECK
        // write-back can call the check-clearing action endpoint over HTTP
        // (same silo constraint as manual match above).
        return autoMatchPeriod(Number(matchesAutoMatch[1]), body as Record<string, unknown>, access.actor.id, request.signal, {
          origin: request.nextUrl.origin,
          cookie: request.headers.get("cookie") ?? ""
        });
      }
      if (matchDeleteMatch) {
        requireWorkspace(access, "reconcile");
        const version = body && typeof body === "object" ? (body as { version?: unknown }).version : null;
        return unmatchPeriod(Number(matchDeleteMatch[1]), Number(matchDeleteMatch[2]), { version }, access.actor.id, request.signal);
      }
      if (matchOffsetMatch) {
        requireWorkspace(access, "reconcile");
        return changeMatchAccount(
          Number(matchOffsetMatch[1]),
          Number(matchOffsetMatch[2]),
          body as Record<string, unknown>,
          access.actor.id,
          request.signal
        );
      }
      throw new BankReconciliationRequestError(404, "Unknown Bank Reconciliation operation.");
    });
    if (directus.status !== 503) directus.headers.set("X-Bank-Reconciliation-Source", "directus");
    return directus;
  }
  return NextResponse.json({ message: "Unknown Bank Reconciliation operation." }, { status: 404 });
}
export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const DELETE = forward;
