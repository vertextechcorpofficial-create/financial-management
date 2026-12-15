import { parseDividendYear } from "@/modules/financial-management/cooperative/year-end-dividends/server/dividend-drafts";
import { dividendDistributionPdf, getDividendReport } from "@/modules/financial-management/cooperative/year-end-dividends/server/dividend-report";
import { withDividends } from "../../_response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(_request: Request, context: { params: Promise<{ year: string }> }) {
  return withDividends(async () => {
    const year = parseDividendYear((await context.params).year);
    const report = await getDividendReport(year);
    return new Response(dividendDistributionPdf(report), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="dividend-${year}.pdf"`,
      },
    });
  });
}
