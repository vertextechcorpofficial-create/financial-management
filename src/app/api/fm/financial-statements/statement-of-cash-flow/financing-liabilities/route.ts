import { NextRequest, NextResponse } from "next/server";
import {
  resolveTargetRouting,
  fetchFromTargetSpring,
  ResolvedRouting,
} from "@/modules/financial-management/financial-statements/statement-of-cash-flows/services/company-proxy.server";
import {
  fetchActiveCompanyList,
  getCompanyServiceKeys,
  getUserCompanyCode,
} from "@/modules/financial-management/financial-statements/statement-of-cash-flows/services/company-directory.server";
import {
  CFSFinancingLiabilitiesResponse,
  CFSFinancingLiabilityRow,
} from "@/modules/financial-management/financial-statements/statement-of-cash-flows/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const startDate = request.nextUrl.searchParams.get("startDate")?.trim();
  const endDate = request.nextUrl.searchParams.get("endDate")?.trim();
  const companyCode = request.nextUrl.searchParams.get("companyCode")?.trim();

  if (!startDate || !endDate) {
    return NextResponse.json(
      { message: "Both startDate and endDate are required.", success: false },
      { status: 400 },
    );
  }

  const query = new URLSearchParams({ startDate, endDate }).toString();
  const endpointPath = `/api/view-fs-report-statement-cash-flow/financing-liabilities?${query}`;

  // ─────────────────────────────────────────────────────────────
  // CASE 1: GROUP ("GRP") MULTI-COMPANY AGGREGATION
  // ─────────────────────────────────────────────────────────────
  if (companyCode?.toUpperCase() === "GRP") {
    const [companies, userCompanyCode] = await Promise.all([
      fetchActiveCompanyList(),
      getUserCompanyCode(),
    ]);

    const serviceKeys = getCompanyServiceKeys();
    const eligibleRoutings: ResolvedRouting[] = [];

    for (const c of companies) {
      const code = c.company_code?.trim().toUpperCase();
      if (!code) continue;

      const isOwn = userCompanyCode && userCompanyCode.toUpperCase() === code;
      const key = serviceKeys[code];

      if (isOwn) {
        eligibleRoutings.push({
          type: "user_session",
          baseUrl: (process.env.SPRING_API_BASE_URL || c.springboot || "").replace(/\/+$/, ""),
          companyCode: code,
          companyName: c.company_name || code,
        });
      } else if (key && c.springboot) {
        eligibleRoutings.push({
          type: "service_token",
          baseUrl: c.springboot.replace(/\/+$/, ""),
          token: key,
          companyCode: code,
          companyName: c.company_name || code,
        });
      }
    }

    const results = await Promise.allSettled(
      eligibleRoutings.map(async (routing) => {
        const res = await fetchFromTargetSpring(routing, endpointPath);
        if (!res.ok) return null;
        return (await res.json()) as CFSFinancingLiabilitiesResponse;
      }),
    );

    const rowMap = new Map<string, CFSFinancingLiabilityRow>();

    for (const res of results) {
      if (res.status !== "fulfilled" || !res.value?.success) continue;
      for (const row of res.value.financingLiabilities || []) {
        const key = row.liabilityType || row.liabilityName;
        const existing = rowMap.get(key);
        if (!existing) {
          rowMap.set(key, {
            liabilityType: row.liabilityType,
            liabilityName: row.liabilityName,
            openingBalance: row.openingBalance || 0,
            financingCashFlows: row.financingCashFlows || 0,
            newLeases: row.newLeases || 0,
            ppeAcquiredNotes: row.ppeAcquiredNotes || 0,
            debtConvertedEquity: row.debtConvertedEquity || 0,
            foreignExchange: row.foreignExchange || 0,
            dividendsDeclared: row.dividendsDeclared || 0,
            interestAccrued: row.interestAccrued || 0,
            otherChanges: row.otherChanges || 0,
            closingBalance: row.closingBalance || 0,
            reconciles: row.reconciles,
          });
        } else {
          existing.openingBalance += row.openingBalance || 0;
          existing.financingCashFlows += row.financingCashFlows || 0;
          existing.newLeases = (existing.newLeases || 0) + (row.newLeases || 0);
          existing.ppeAcquiredNotes = (existing.ppeAcquiredNotes || 0) + (row.ppeAcquiredNotes || 0);
          existing.debtConvertedEquity =
            (existing.debtConvertedEquity || 0) + (row.debtConvertedEquity || 0);
          existing.foreignExchange = (existing.foreignExchange || 0) + (row.foreignExchange || 0);
          existing.dividendsDeclared =
            (existing.dividendsDeclared || 0) + (row.dividendsDeclared || 0);
          existing.interestAccrued = (existing.interestAccrued || 0) + (row.interestAccrued || 0);
          existing.otherChanges = (existing.otherChanges || 0) + (row.otherChanges || 0);
          existing.closingBalance += row.closingBalance || 0;
          const computed =
            existing.openingBalance +
            existing.financingCashFlows +
            (existing.newLeases || 0) +
            (existing.ppeAcquiredNotes || 0) +
            (existing.debtConvertedEquity || 0) +
            (existing.foreignExchange || 0) +
            (existing.dividendsDeclared || 0) +
            (existing.interestAccrued || 0) +
            (existing.otherChanges || 0);
          existing.reconciles = Math.abs(existing.closingBalance - computed) <= 0.5;
        }
      }
    }

    return NextResponse.json({
      success: true,
      period: { startDate, endDate },
      financingLiabilities: Array.from(rowMap.values()),
      supplierFinance: [],
    });
  }

  // ─────────────────────────────────────────────────────────────
  // CASE 2: SINGLE COMPANY SELECTION
  // ─────────────────────────────────────────────────────────────
  const routing = await resolveTargetRouting(companyCode);
  if (routing instanceof NextResponse) {
    return routing;
  }

  try {
    const response = await fetchFromTargetSpring(routing, endpointPath);
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.warn(
        `[CFS Financing Liabilities] Upstream ${response.status} from ${routing.baseUrl}${endpointPath} (${routing.type}): ${errText.slice(0, 200)}`,
      );
      return NextResponse.json({
        success: true,
        period: { startDate, endDate },
        financingLiabilities: [],
        supplierFinance: [],
        companyCode: routing.companyCode,
        companyName: routing.companyName,
      });
    }

    const data = await response.json();
    return NextResponse.json(
      {
        ...data,
        financingLiabilities: Array.isArray(data?.financingLiabilities)
          ? data.financingLiabilities
          : [],
        supplierFinance: Array.isArray(data?.supplierFinance) ? data.supplierFinance : [],
        companyCode: routing.companyCode,
        companyName: routing.companyName,
      },
      { status: response.status },
    );
  } catch {
    return NextResponse.json({
      success: true,
      period: { startDate, endDate },
      financingLiabilities: [],
      supplierFinance: [],
      companyCode: routing.companyCode,
      companyName: routing.companyName,
    });
  }
}
