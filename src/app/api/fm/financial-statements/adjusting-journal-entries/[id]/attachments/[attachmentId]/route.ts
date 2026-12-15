import { NextRequest, NextResponse } from "next/server";
import { downloadSupportingFile, type SupportingFileView } from "../../../_attachments";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import {
  getAttachmentMetadata,
  parseIdParam,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";
import { removeAttachment } from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; attachmentId: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const { id, attachmentId } = await params;
  // Directus-backed metadata gate (READY-only, 404 otherwise). The file stream itself
  // stays in _attachments.ts (workflow agent owns it); ?metadata=1 returns the metadata JSON.
  let metadata: Awaited<ReturnType<typeof getAttachmentMetadata>>;
  try {
    await requireAjeAccess();
    metadata = await getAttachmentMetadata(parseIdParam(id), parseIdParam(attachmentId, "attachment ID"));
  } catch (error) {
    return ajeErrorResponse(error);
  }
  if (request.nextUrl.searchParams.get("metadata") === "1") {
    return NextResponse.json(metadata);
  }
  const preview = request.nextUrl.searchParams.get("preview");
  const view: SupportingFileView =
    preview === "thumbnail" ? "thumbnail" : preview === "1" ? "preview" : "download";
  try {
    return await downloadSupportingFile(id, attachmentId, view);
  } catch {
    return NextResponse.json(
      { message: "Supporting document service is unavailable." },
      { status: 502 }
    );
  }
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  try {
    const actor = await requireAjeAccess();
    const { id, attachmentId } = await params;
    await removeAttachment(
      actor,
      parseIdParam(id),
      parseIdParam(attachmentId, "attachment ID")
    );
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
