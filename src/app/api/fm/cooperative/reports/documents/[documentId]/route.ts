import { serveCooperativeDocument } from "@/modules/financial-management/cooperative/shared/documents/server/documents";
import { reportDocumentScope } from "@/modules/financial-management/cooperative/reports/server/report-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ documentId: string }> };

export async function GET(request: Request, { params }: Context) {
  const search = new URL(request.url).searchParams;
  const disposition = search.get("download") === "1" ? "attachment" : "inline";
  return serveCooperativeDocument(
    reportDocumentScope(search.get("recordType") ?? "", search.get("recordId") ?? ""),
    (await params).documentId,
    disposition,
  );
}
