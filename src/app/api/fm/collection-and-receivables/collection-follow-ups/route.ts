import { NextResponse } from "next/server";
import {
  authenticateWorkflowActor,
  workflowError,
} from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/auth";
import { readCollectionFollowUps } from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/read-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { config, actor } = await authenticateWorkflowActor("/fm/collection-and-receivables/collection-follow-ups");
    return NextResponse.json({ ok: true, data: await readCollectionFollowUps(config, actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return workflowError(error, "Collection follow-up data could not be loaded from Directus.");
  }
}
