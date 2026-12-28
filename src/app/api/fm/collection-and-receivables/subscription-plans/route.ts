import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CustomerMasterlistHttpError, fetchDirectusRows } from "@/modules/financial-management/collection-and-receivables/customer-masterlist/server/directusClient";
import {
  assertMutationOrigin,
  authenticateWorkflowActor,
  directusRequest,
  requireWorkflowRole,
  workflowError,
} from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/auth";
import { readSubscriptionPlans } from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/read-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    id: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000),
    monthlyPriceCents: z.number().int().nonnegative().nullable(),
    cycles: z.array(z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)])).min(1),
  }).strict(),
  z.object({
    action: z.literal("status"),
    id: z.string().trim().min(1),
    active: z.boolean(),
  }).strict(),
]);

const cycleNames: Record<number, string> = {
  1: "MONTHLY",
  3: "QUARTERLY",
  6: "SEMI_ANNUAL",
  12: "ANNUAL",
};

function response(data: unknown, status = 200) {
  return NextResponse.json({ ok: true, data }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  try {
    const { config, actor } = await authenticateWorkflowActor("/fm/collection-and-receivables/subscription-plans");
    return response(await readSubscriptionPlans(config, actor));
  } catch (error) {
    return workflowError(error, "Subscription plans could not be loaded from Directus.");
  }
}

export async function POST(request: NextRequest) {
  try {
    assertMutationOrigin(request);
    const { config, actor } = await authenticateWorkflowActor("/fm/collection-and-receivables/subscription-plans");
    requireWorkflowRole(actor, ["FM"]);
    const input = bodySchema.parse(await request.json().catch(() => null));
    const companyId = actor.companyId;
    if (!companyId) throw new CustomerMasterlistHttpError(
      "Your account has no assigned company. Ask an administrator to assign your ERP user to the correct company before changing subscription plans.",
      403,
      "COMPANY_ASSIGNMENT_REQUIRED",
    );

    if (input.action === "status") {
      const existing = await readSubscriptionPlans(config, actor);
      const plan = existing.plans.find((candidate) => candidate.id === input.id);
      if (!plan) return NextResponse.json({ ok: false, error: "Plan not found in your company." }, { status: 404 });
      if (plan.status === "Active" && input.active === false && existing.plans.filter((candidate) => candidate.status === "Active").length === 1) {
        return NextResponse.json({ ok: false, error: "Keep at least one active subscription plan." }, { status: 422 });
      }
      await directusRequest(config, `items/ar_subscription_plans/${encodeURIComponent(input.id)}`, {
        method: "PATCH",
        body: { status: input.active ? "Active" : "Inactive" },
      });
      return response(await readSubscriptionPlans(config, actor));
    }

    const duplicateFilter = `items/ar_subscription_plans?fields=id&filter[company_id][_eq]=${companyId}&filter[plan_name][_eq]=${encodeURIComponent(input.name)}&limit=1`;
    const duplicate = await fetchDirectusRows<{ id: string | number }>(config, duplicateFilter);
    if (duplicate[0] && String(duplicate[0].id) !== input.id) {
      return NextResponse.json({ ok: false, error: "A plan with this name already exists." }, { status: 409 });
    }
    const payload = {
      plan_name: input.name,
      description: input.description || null,
      monthly_price_cents: input.monthlyPriceCents ?? 0,
      is_custom_pricing: input.monthlyPriceCents === null,
      allowed_cycles: input.cycles.map((cycle) => cycleNames[cycle]),
      company_id: companyId,
      status: "Active",
    };
    if (input.id) {
      const current = await readSubscriptionPlans(config, actor);
      if (!current.plans.some((plan) => plan.id === input.id)) {
        return NextResponse.json({ ok: false, error: "Plan not found in your company." }, { status: 404 });
      }
      await directusRequest(config, `items/ar_subscription_plans/${encodeURIComponent(input.id)}`, { method: "PATCH", body: payload });
    } else {
      // The string primary key has no database default or Directus generation hook.
      await directusRequest(config, "items/ar_subscription_plans", { method: "POST", body: { id: randomUUID(), ...payload } });
    }
    return response(await readSubscriptionPlans(config, actor));
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ ok: false, error: "Check the plan fields." }, { status: 422 });
    return workflowError(error, "Subscription plan changes could not be confirmed by Directus.");
  }
}
