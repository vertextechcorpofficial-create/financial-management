import { NextRequest, NextResponse } from "next/server";
import {
  assertMutationOrigin,
  authenticateWorkflowActor,
  directusRequest,
  requireWorkflowRole,
  workflowError,
} from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/auth";
import { readCollectionFollowUps } from "@/modules/financial-management/collection-and-receivables/workflow-workspace/server/read-model";
import { CustomerMasterlistHttpError } from "@/modules/financial-management/collection-and-receivables/customer-masterlist/server/directusClient";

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

const commitmentStatuses = new Set(["pending", "kept", "broken", "rescheduled", "waived"]);
const followUpOutcomes = new Set(["promise_to_pay", "payment_received", "disputed", "no_response", "left_message", "unable_to_reach"]);

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export async function POST(request: NextRequest) {
  try {
    assertMutationOrigin(request);
    const { config, actor } = await authenticateWorkflowActor("/fm/collection-and-receivables/collection-follow-ups");
    requireWorkflowRole(actor, ["AR", "FM"]);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const customerCode = text(body?.customerCode, 100);
    const commitmentDate = text(body?.commitmentDate, 10);
    const followUpDate = text(body?.followUpDate, 10);
    const nextFollowUp = text(body?.nextFollowUp, 10);
    const channel = text(body?.channel, 40);
    const contactPerson = text(body?.contactPerson, 160);
    const outcome = text(body?.outcome, 40);
    const selectedInvoiceIds = Array.isArray(body?.selectedInvoiceIds)
      ? body.selectedInvoiceIds.map((value) => Number(value)).filter((value) => Number.isSafeInteger(value))
      : [];
    const promiseAmountCents = body?.promiseAmountCents == null ? null : Number(body.promiseAmountCents);
    const noteText = text(body?.noteText, 2000);
    if (!customerCode || !/^\d{4}-\d{2}-\d{2}$/.test(followUpDate) || !/^\d{4}-\d{2}-\d{2}$/.test(commitmentDate)) {
      throw new CustomerMasterlistHttpError("customerCode, follow-up date, and commitment date are required.", 422);
    }
    if (!channel || !followUpOutcomes.has(outcome) || !noteText || !selectedInvoiceIds.length) {
      throw new CustomerMasterlistHttpError("Channel, outcome, note, and at least one invoice are required.", 422);
    }
    if (promiseAmountCents !== null && (!Number.isSafeInteger(promiseAmountCents) || promiseAmountCents < 0)) {
      throw new CustomerMasterlistHttpError("Promise amount must be a nonnegative amount.", 422);
    }

    const current = await readCollectionFollowUps(config, actor);
    const customer = current.customers.find((candidate) => candidate.code === customerCode);
    if (!customer) throw new CustomerMasterlistHttpError("The overdue customer account could not be found.", 404);
    const pendingInvoiceIds = new Set(
      current.followUps
        .filter((followUp) => followUp.customerCode === customerCode && followUp.status === "pending" && followUp.invoiceId !== null)
        .map((followUp) => followUp.invoiceId),
    );
    const invoices = customer.invoices.filter((invoice) => selectedInvoiceIds.includes(invoice.invoiceId) && !pendingInvoiceIds.has(invoice.invoiceId));
    if (!invoices.length) throw new CustomerMasterlistHttpError("All overdue invoices for this account already have pending follow-ups.", 409);

    const commitmentType = outcome === "disputed" ? "disputed" : outcome === "no_response" || outcome === "unable_to_reach" || outcome === "left_message" ? "no_response" : promiseAmountCents !== null && promiseAmountCents < invoices.reduce((total, invoice) => total + invoice.openAmountCents, 0) ? "partial" : "full";
    let remainingPromise = promiseAmountCents;
    const note = [`Follow-up date: ${followUpDate}`, `Channel: ${channel}`, contactPerson ? `Contact: ${contactPerson}` : "", `Outcome: ${outcome}`, nextFollowUp ? `Next follow-up: ${nextFollowUp}` : "", noteText].filter(Boolean).join("\n");

    const created = await directusRequest<Array<{ id: number | string }>>(config, "items/ar_collection_commitments", {
      method: "POST",
      body: invoices.map((invoice) => {
        const committedAmount = remainingPromise === null ? invoice.openAmountCents : Math.min(invoice.openAmountCents, Math.max(0, remainingPromise));
        if (remainingPromise !== null) remainingPromise -= committedAmount;
        return {
          invoice_no: invoice.invoiceNo,
          invoice_id: invoice.invoiceId,
          customer_code: customerCode,
          outstanding_amount: invoice.openAmountCents / 100,
          committed_amount: committedAmount / 100,
          commitment_date: commitmentDate,
          commitment_type: commitmentType,
          status: "pending",
          follow_up_by: actor.userId,
          assigned_to: actor.userId,
          days_overdue_at_assignment: invoice.daysOverdue,
          created_by: actor.userId,
        };
      }),
    });
    const createdRows = Array.isArray(created.data) ? created.data : [];
    if (noteText && createdRows.length) {
      await directusRequest(config, "items/ar_collection_notes", {
        method: "POST",
        body: createdRows.map((row, index) => ({
          commitment_id: row.id,
          invoice_no: invoices[index]?.invoiceNo || "",
          note_type: commitmentType === "full" || commitmentType === "partial" ? "promise" : "remark",
          note_text: note,
          created_by: actor.userId,
        })),
      });
    }
    return NextResponse.json({ ok: true, data: await readCollectionFollowUps(config, actor), count: createdRows.length }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return workflowError(error, "The follow-up could not be recorded.");
  }
}

export async function PATCH(request: NextRequest) {
  try {
    assertMutationOrigin(request);
    const { config, actor } = await authenticateWorkflowActor("/fm/collection-and-receivables/collection-follow-ups");
    requireWorkflowRole(actor, ["AR", "FM"]);
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const commitmentId = Number(body?.commitmentId);
    const status = text(body?.status, 30);
    const noteText = text(body?.noteText, 2000);
    if (!Number.isSafeInteger(commitmentId) || commitmentId <= 0 || !commitmentStatuses.has(status)) {
      throw new CustomerMasterlistHttpError("A valid commitmentId and status are required.", 422);
    }
    await directusRequest(config, `items/ar_collection_commitments/${commitmentId}`, {
      method: "PATCH",
      body: {
        status,
        resolved_at: status === "pending" ? null : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
    if (noteText) {
      const noteType = status === "kept" ? "resolution" : status === "broken" ? "escalation" : "remark";
      const existing = await directusRequest<{ invoice_no?: string | null }>(config, `items/ar_collection_commitments/${commitmentId}?fields=invoice_no`);
      await directusRequest(config, "items/ar_collection_notes", {
        method: "POST",
        body: {
          commitment_id: commitmentId,
          invoice_no: existing.data?.invoice_no || "",
          note_type: noteType,
          note_text: noteText,
          created_by: actor.userId,
        },
      });
    }
    return NextResponse.json({ ok: true, data: await readCollectionFollowUps(config, actor) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return workflowError(error, "The follow-up status could not be updated.");
  }
}
