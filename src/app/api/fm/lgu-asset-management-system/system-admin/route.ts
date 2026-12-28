import { NextResponse } from "next/server";
import {
  deleteLguReference,
  listLguReference,
  saveLguReference,
  setLguReferenceStatus,
} from "@/modules/financial-management/lgu-asset-management-system/system-admin/services/lguAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Manages the LGU reference lists; route access is governed by VOS User Management. */
export async function GET() {
  try {
    return NextResponse.json(await listLguReference());
  } catch (err) {
    return NextResponse.json({ message: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const kind = String(body?.kind ?? "");

    if (kind === "reference-retire" || kind === "reference-restore") {
      await setLguReferenceStatus(
        String(body?.list ?? ""),
        Number(body?.id ?? 0),
        kind === "reference-retire" ? "inactive" : "active"
      );
      return NextResponse.json({ ok: true }, { status: 200 });
    }
    if (kind === "reference-delete") {
      await deleteLguReference(String(body?.list ?? ""), Number(body?.id ?? 0));
      return NextResponse.json({ ok: true }, { status: 200 });
    }

    const saved = await saveLguReference({
      kind,
      id: body?.id == null || body?.id === "" ? null : Number(body.id),
      values: (body?.values ?? {}) as Record<string, string>,
    });
    return NextResponse.json(saved, { status: 201 });
  } catch (err) {
    return NextResponse.json({ message: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
