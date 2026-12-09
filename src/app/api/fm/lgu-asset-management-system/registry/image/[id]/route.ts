import { NextResponse } from "next/server";
import { readAssetImage } from "@/modules/financial-management/lgu-asset-management-system/registry/services/assetFiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Streams one asset photo so the browser never sees the static token. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  try {
    const image = await readAssetImage(id);
    if (!image) return NextResponse.json({ error: "File not available" }, { status: 404 });

    return new NextResponse(image.bytes, {
      headers: {
        "Content-Type": image.contentType,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (error: unknown) {
    console.error("Asset image read failed:", error);
    return NextResponse.json({ error: "File not available" }, { status: 500 });
  }
}
