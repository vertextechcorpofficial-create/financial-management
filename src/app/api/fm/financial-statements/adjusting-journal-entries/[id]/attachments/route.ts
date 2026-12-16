import { NextRequest, NextResponse } from "next/server";
import { uploadSupportingFile } from "../../_attachments";
import {
  ajeErrorResponse,
  requireAjeAccess,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/access";
import {
  getEntryAttachments,
  parseIdParam,
} from "@/modules/financial-management/financial-statements/adjusting-journal-entries/server/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Context) {
  try {
    await requireAjeAccess();
    const { id } = await params;
    return NextResponse.json(await getEntryAttachments(parseIdParam(id)));
  } catch (error) {
    return ajeErrorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return NextResponse.json({ message: "Supporting document upload failed." }, { status: 502 });
  }
  if (!(file instanceof File))
    return NextResponse.json({ message: "Choose a supporting file." }, { status: 400 });
  try {
    return await uploadSupportingFile((await params).id, file);
  } catch (error) {
    return ajeErrorResponse(error);
  }
}
