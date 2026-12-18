import { NextRequest, NextResponse } from "next/server";
import {
  assertMutationOrigin,
  authenticateWorkflowActor,
  workflowError,
} from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/auth";
import { readPeriodCloseEcl } from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/read-model";
import {
  assessPeriodClose,
  postPeriodClose,
  reopenPeriodClose,
} from "@/modules/financial-management/collection-and-receivables/period-close-ecl/server/period-close-ecl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const modulePath = "/fm/collection-and-receivables/period-close-ecl";

export async function GET() {
  try {
    const { config, actor } = await authenticateWorkflowActor(modulePath);
    return NextResponse.json({ ok: true, data: await readPeriodCloseEcl(config, actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return workflowError(error, "Period close and ECL data could not be loaded from Directus.");
  }
}

export async function POST(request: NextRequest) {
  try {
    assertMutationOrigin(request);
    const { config, actor } = await authenticateWorkflowActor(modulePath);
    const body = await request.json().catch(() => null) as { action?: unknown; reason?: unknown; commandId?: unknown } | null;
    const action = typeof body?.action === "string" ? body.action : "";
    if (!["capability", "assess", "post", "reopen"].includes(action)) {
      return NextResponse.json({ ok: false, error: "Choose capability, assess, post or reopen." }, { status: 422 });
    }
    const data = await readPeriodCloseEcl(config, actor);
    if (action === "capability") return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    if (action === "assess") {
      const assessment = await assessPeriodClose(config, actor, data.aging, data.businessDate);
      return NextResponse.json({ ok: true, data, assessment }, { headers: { "Cache-Control": "no-store" } });
    }
    const commandId = typeof body?.commandId === "string" ? body.commandId : undefined;
    if (action === "post") await postPeriodClose(config, actor, data.aging, data.businessDate, commandId);
    else await reopenPeriodClose(config, actor, typeof body?.reason === "string" ? body.reason : "", commandId);
    return NextResponse.json({ ok: true, data: await readPeriodCloseEcl(config, actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return workflowError(error, "Period close and ECL action could not be completed.");
  }
}
