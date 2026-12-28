import { NextResponse } from "next/server";
import {
  getDisbursementVoucherState,
  linkAssetToVoucherLine,
  normalizePpeClassName,
  resolveCurrentActor,
  unlinkAssetVoucher,
} from "../_lib/disbursementLinks";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get("mode") || "picker";
    const assetClass = searchParams.get("assetClass") || "";
    const includeAllClasses = searchParams.get("includeAllClasses") === "1";

    const [state, actor] = await Promise.all([
      getDisbursementVoucherState(),
      resolveCurrentActor(),
    ]);

    if (mode === "reconciliation") {
      return NextResponse.json({
        reconciliation: state.reconciliation,
        voucherLines: state.voucherLines,
        actor: {
          userName: actor.userName,
          roleName: actor.roleName,
          isAdmin: actor.isAdmin,
        },
      });
    }

    // Picker mode: ONLY Posted voucher lines with remaining_amount > ₱0.00
    const normalizedTargetClass = assetClass ? normalizePpeClassName(assetClass) : "";
    const eligibleLines = state.voucherLines.filter((line) => {
      if (!line.is_posted) return false;
      if (line.remaining_amount <= 0.005) return false;
      if (normalizedTargetClass && !includeAllClasses) {
        return (
          normalizePpeClassName(line.ppe_class).toLowerCase() ===
          normalizedTargetClass.toLowerCase()
        );
      }
      return true;
    });

    return NextResponse.json({
      lines: eligibleLines,
      actor: {
        userName: actor.userName,
        roleName: actor.roleName,
        isAdmin: actor.isAdmin,
      },
    });
  } catch (error: unknown) {
    console.error("GET /api/fm/asset-management/disbursement-vouchers error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load disbursement vouchers." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action?: "link" | "unlink" | "relink";
      assetId?: number;
      assetClassName?: string;
      voucherLineId?: number;
      linkedAmount?: number;
      linkType?: "primary" | "shared_cost" | "upgrade";
      allocationBasis?: "equal" | "by_cost" | "direct";
      linkId?: string;
      reason?: string;
      adminOverride?: boolean;
    };

    const actor = await resolveCurrentActor();
    const action = body.action || "link";
    const assetId = Number(body.assetId);

    if (!assetId) {
      return NextResponse.json({ error: "assetId is required." }, { status: 400 });
    }

    if (action === "unlink") {
      if (!body.linkId) {
        return NextResponse.json({ error: "linkId is required to unlink." }, { status: 400 });
      }
      await unlinkAssetVoucher({
        assetId,
        linkId: body.linkId,
        reason: String(body.reason || ""),
        actor,
      });
      return NextResponse.json({ success: true, message: "Voucher link removed." });
    }

    if (action === "relink") {
      if (!actor.isAdmin) {
        return NextResponse.json(
          { error: "Only an Admin can perform post-reversal relinking." },
          { status: 403 }
        );
      }
      if (!body.linkId || !body.voucherLineId || !body.linkedAmount) {
        return NextResponse.json(
          { error: "linkId, voucherLineId, and linkedAmount are required for relinking." },
          { status: 400 }
        );
      }
      if (!body.reason?.trim()) {
        return NextResponse.json(
          { error: "A mandatory reason is required for post-reversal relinking." },
          { status: 400 }
        );
      }

      await unlinkAssetVoucher({
        assetId,
        linkId: body.linkId,
        reason: `Post-reversal relink: ${body.reason.trim()}`,
        actor,
      });

      const linked = await linkAssetToVoucherLine({
        assetId,
        assetClassName: body.assetClassName,
        voucherLineId: Number(body.voucherLineId),
        linkedAmount: Number(body.linkedAmount),
        linkType: body.linkType || "primary",
        allocationBasis: body.allocationBasis || "direct",
        reason: `Post-reversal relink: ${body.reason.trim()}`,
        adminOverride: Boolean(body.adminOverride),
        actor,
      });

      return NextResponse.json({
        success: true,
        ...linked,
        message: `Asset relinked to ${linked.docNo} · Line ${linked.lineNo}.`,
      });
    }

    // Default: link
    if (!body.voucherLineId || !body.linkedAmount) {
      return NextResponse.json(
        { error: "voucherLineId and linkedAmount are required." },
        { status: 400 }
      );
    }

    const linked = await linkAssetToVoucherLine({
      assetId,
      assetClassName: body.assetClassName,
      voucherLineId: Number(body.voucherLineId),
      linkedAmount: Number(body.linkedAmount),
      linkType: body.linkType || "primary",
      allocationBasis: body.allocationBasis || "direct",
      reason: body.reason,
      adminOverride: Boolean(body.adminOverride),
      actor,
    });

    return NextResponse.json({
      success: true,
      ...linked,
      message: `Linked to ${linked.docNo} · Line ${linked.lineNo}.`,
    });
  } catch (error: unknown) {
    console.error("POST /api/fm/asset-management/disbursement-vouchers error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to process voucher link." },
      { status: 400 }
    );
  }
}
