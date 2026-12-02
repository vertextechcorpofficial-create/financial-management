import { NextResponse } from "next/server";
import {
  checkPhoto,
  storeAssetImage,
} from "@/modules/financial-management/lgu-asset-management-system/registry/services/assetFiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stores one asset photo and returns its file id. */
export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const file = form ? form.get("file") : null;

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file was sent" }, { status: 400 });
  }

  const check = checkPhoto(file);
  if (!check.ok) {
    return NextResponse.json({ error: check.message }, { status: 400 });
  }

  try {
    const id = await storeAssetImage(file);
    return NextResponse.json({ id });
  } catch (error: unknown) {
    console.error("Asset photo upload failed:", error);
    const message = error instanceof Error ? error.message : "The photo could not be stored";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
