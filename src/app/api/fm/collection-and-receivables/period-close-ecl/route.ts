import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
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
  initializeArLedgerMappings,
  buildArCloseEntry,
  saveRevenueSchedule,
  recognizePeriodRevenue,
  transitionWriteoff,
  provisionPeriodEcl,
} from "@/modules/financial-management/collection-and-receivables/period-close-ecl/server/period-close-ecl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const modulePath = "/fm/collection-and-receivables/period-close-ecl";

export async function GET(request: NextRequest) {
  try {
    const { config, actor } = await authenticateWorkflowActor(modulePath);
    return NextResponse.json({ ok: true, data: await readPeriodCloseEcl(config, actor, request.nextUrl.searchParams.get("period") ?? undefined) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return workflowError(error, "Period close and ECL data could not be loaded from Directus.");
  }
}

export async function POST(request: NextRequest) {
  try {
    assertMutationOrigin(request);
    const { config, actor } = await authenticateWorkflowActor(modulePath);
    const body = await request.json().catch(() => null) as { action?: unknown; reason?: unknown; commandId?: unknown; period?: unknown; assessmentToken?: unknown; schedule?: unknown; requestId?: unknown; closeId?: unknown } | null;
    const action = typeof body?.action === "string" ? body.action : "";
    if (!["capability", "initialize-mappings", "schedule", "recognize", "assess", "provision", "post", "reopen", "writeoff-recommend", "writeoff-review", "writeoff-approve", "writeoff-reject"].includes(action)) {
      return NextResponse.json({ ok: false, error: "Choose capability, initialize mappings, schedule, recognize, assess, post or reopen." }, { status: 422 });
    }
    const data = await readPeriodCloseEcl(config, actor, body?.period);
    if (action === "capability") return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    if (action.startsWith("writeoff-")) {
      const stage = action.slice("writeoff-".length) as "recommend" | "review" | "approve" | "reject";
      const current = await readPeriodCloseEcl(config, actor);
      if (stage !== "reject" && current.sourceBlockers.length) return NextResponse.json({ ok: false, error: current.sourceBlockers.join(" ") }, { status: 409 });
      const commandId = typeof body?.commandId === "string" ? body.commandId : undefined;
      if (!commandId || typeof body?.requestId !== "string") return NextResponse.json({ ok: false, error: "A command ID and invoice number or write-off request ID are required." }, { status: 422 });
      await transitionWriteoff(config, actor, stage, body.requestId, typeof body.reason === "string" ? body.reason : "", current.aging, commandId);
      return NextResponse.json({ ok: true, data: await readPeriodCloseEcl(config, actor, data.period) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "schedule" || action === "recognize") {
      const commandId = typeof body?.commandId === "string" ? body.commandId : undefined;
      if (!commandId) return NextResponse.json({ ok: false, error: "A command ID is required." }, { status: 422 });
      if (action === "schedule") {
        const parsed = z.object({ sourceEntryId: z.string().trim().min(1).max(200), obligationKind: z.enum(["subscription", "service"]), obligationId: z.string().trim().min(1).max(200), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amountCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), reason: z.string().trim().min(1).max(500) }).strict().safeParse(body?.schedule);
        if (!parsed.success) return NextResponse.json({ ok: false, error: "Provide the funding journal, existing obligation, valid service dates, whole-cent amount and reason." }, { status: 422 });
        await saveRevenueSchedule(config, actor, { ...parsed.data, id: commandId, companyId: actor.companyId! }, commandId);
      } else await recognizePeriodRevenue(config, actor, data.asOfDate, commandId);
      return NextResponse.json({ ok: true, data: await readPeriodCloseEcl(config, actor, data.period) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "initialize-mappings") {
      const commandId = typeof body?.commandId === "string" ? body.commandId : undefined;
      if (!commandId) return NextResponse.json({ ok: false, error: "A command ID is required to initialize AR mappings." }, { status: 422 });
      await initializeArLedgerMappings(config, actor, commandId);
      return NextResponse.json({ ok: true, data: await readPeriodCloseEcl(config, actor, data.period) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "assess") {
      if (!data.capabilities.canAssess) return NextResponse.json({ ok: false, error: data.capabilities.reason }, { status: 409 });
      const assessment = await assessPeriodClose(config, actor, data.aging, data.asOfDate);
      const mappings = assessment.capabilities.mappings;
      let journalPreview: { acct: string; dr: number; cr: number; tag: string }[] = [];
      if (assessment.adjustmentCents !== null && ["AR_RECEIVABLE", "AR_PENALTY_INCOME", "AR_ECL_EXPENSE", "AR_ECL_ALLOWANCE"].every(key => mappings[key]?.code)) {
        journalPreview = buildArCloseEntry({ commandId: "preview", date: data.asOfDate, journal: [], mappings, totalEclCents: assessment.adjustmentCents, totalPenaltyCents: assessment.totalPenaltyCents, assessment: {} })?.lines ?? [];
      }
      data.assessment = { ...assessment, journalPreview };
      data.checks = data.checks.map(check => check.key === "ecl" ? { ...check, status: "unknown", detail: "Assessment calculated. Review rates, allowance adjustment and journal preview before confirming." } : check);
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    const commandId = typeof body?.commandId === "string" ? body.commandId : undefined;
    if (action === "provision") await provisionPeriodEcl(config, actor, data.asOfDate, typeof body?.assessmentToken === "string" ? body.assessmentToken : "", commandId);
    else if (action === "post") await postPeriodClose(config, actor, data.aging, data.asOfDate, commandId, typeof body?.assessmentToken === "string" ? body.assessmentToken : undefined, data.capabilities.blockers);
    else await reopenPeriodClose(config, actor, typeof body?.reason === "string" ? body.reason : "", commandId, typeof body?.closeId === "string" ? body.closeId : undefined);
    return NextResponse.json({ ok: true, data: await readPeriodCloseEcl(config, actor, data.period) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return workflowError(error, "Period close and ECL action could not be completed.");
  }
}
