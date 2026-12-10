import { listCooperativeDocuments } from "@/modules/financial-management/cooperative/shared/documents/server/documents";
import { reportDocumentScope } from "@/modules/financial-management/cooperative/reports/server/report-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return listCooperativeDocuments(
    reportDocumentScope(params.get("recordType") ?? "", params.get("recordId") ?? ""),
    Number(params.get("page") ?? "1"),
  );
}
