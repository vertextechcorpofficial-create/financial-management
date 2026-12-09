import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL;
const AUTH_HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.DIRECTUS_STATIC_TOKEN}`,
};

type SummaryLog = {
  expense_id?: number | { id?: number };
  action?: string | null;
  created_at?: string | null;
  created_by?: { user_id?: number; user_fname?: string; user_lname?: string } | number | null;
};

function relationId(value: SummaryLog["expense_id"]) {
  return typeof value === "object" && value !== null ? Number(value.id || 0) : Number(value || 0);
}

function userName(value: SummaryLog["created_by"]) {
  if (typeof value === "object" && value !== null) {
    return `${value.user_fname || ""} ${value.user_lname || ""}`.trim() || null;
  }
  return null;
}

function ageInDays(start: string | null, end = new Date()) {
  if (!start) return 0;
  return Math.max(0, Math.floor((end.getTime() - Date.parse(start)) / 86_400_000));
}

function buildApprovalTimeline(item: { id: number; status?: string; current_approval_level?: number; created_at?: string; updated_at?: string }, logs: SummaryLog[]) {
  const timeline: Array<{ level: number; approver_name: string | null; entered_at: string; completed_at: string | null; status: "Pending" | "Approved" | "With Concern" | "Rejected" | "Submitted To Disbursement"; days_pending: number }> = [];
  let level = 1;
  let enteredAt = item.created_at || item.updated_at || new Date().toISOString();
  for (const log of [...logs].sort((a, b) => Date.parse(a.created_at || "") - Date.parse(b.created_at || ""))) {
    const action = String(log.action || "");
    if (!["Approved", "Approved To Disbursement", "With Concern", "Rejected"].includes(action)) continue;
    const completedAt = log.created_at || enteredAt;
    timeline.push({ level, approver_name: userName(log.created_by), entered_at: enteredAt, completed_at: completedAt, status: action === "Approved To Disbursement" ? "Submitted To Disbursement" : action as "Approved" | "With Concern" | "Rejected", days_pending: ageInDays(enteredAt, new Date(completedAt)) });
    if (action === "Approved") {
      level += 1;
      enteredAt = completedAt;
    }
  }
  if (item.status === "Pending Approval") {
    const currentLevel = Number(item.current_approval_level || level);
    const existing = timeline.find(entry => entry.level === currentLevel && !entry.completed_at);
    if (!existing) timeline.push({ level: currentLevel, approver_name: null, entered_at: enteredAt, completed_at: null, status: "Pending", days_pending: ageInDays(enteredAt) });
  }
  return timeline;
}

export async function GET() {
  try {
    const fields = [
      "id",
      "doc_no",
      "expense_date",
      "payee",
      "is_employee",
      "division_id",
      "department_id",
      "coa_id",
      "amount",
      "receipt_url",
      "remarks",
      "status",
      "current_approval_level",
      "is_final_approved",
      "disbursement_id",
      "disbursement_payable_id",
       "created_at",
       "updated_at",
      "created_by.user_id",
      "created_by.user_fname",
      "created_by.user_lname",
      "created_by.user_email",
    ].join(",");

    const filterUrl = `${API_BASE_URL}/items/expense?fields=${fields}&filter[is_deleted][_eq]=false&sort=-created_at&limit=-1`;

    const res = await fetch(filterUrl, {
      headers: AUTH_HEADERS,
      cache: "no-store",
    });

    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json({ error: errText }, { status: res.status });
    }

    const data = await res.json();
    const rawItems = data.data || [];

    if (rawItems.length === 0) {
      return NextResponse.json({ data: [] });
    }

    // Query expense_logs to check if any of these expenses have action == 'With Concern'
    const expenseIds = rawItems.map((item: { id?: number }) => item.id).filter(Boolean);
    const concernSet = new Set<number>();

    if (expenseIds.length > 0) {
      try {
        const logsUrl = `${API_BASE_URL}/items/expense_logs?filter[expense_id][_in]=${expenseIds.join(",")}&fields=expense_id,action,created_at,created_by.user_id,created_by.user_fname,created_by.user_lname&sort=created_at&limit=-1`;
        const logsRes = await fetch(logsUrl, {
          headers: AUTH_HEADERS,
          cache: "no-store",
        });

        if (logsRes.ok) {
          const logsJson = await logsRes.json();
          const logsByExpense = new Map<number, SummaryLog[]>();
          (logsJson.data || []).forEach((log: SummaryLog) => {
            const expId = relationId(log.expense_id);
            if (expId && log.action === "With Concern") concernSet.add(Number(expId));
            if (expId) logsByExpense.set(expId, [...(logsByExpense.get(expId) || []), log]);
          });
          (rawItems as Array<{ id: number; status?: string; current_approval_level?: number; created_at?: string; updated_at?: string }>).forEach(item => {
            const approvalTimeline = buildApprovalTimeline(item, logsByExpense.get(Number(item.id)) || []);
            const pending = [...approvalTimeline].reverse().find(entry => entry.status === "Pending");
            const latestCompleted = approvalTimeline[approvalTimeline.length - 1];
            const current = pending || latestCompleted;
            Object.assign(item, {
              approval_timeline: approvalTimeline,
              approval_stage: item.status === "Submitted To Disbursement" ? "Finance / Disbursement" : pending ? `Approval Level ${pending.level}` : null,
              approval_started_at: pending?.entered_at || (item.status === "Submitted To Disbursement" ? latestCompleted?.completed_at : null),
              approval_days_pending: current?.days_pending ?? 0,
              current_approver_name: pending?.approver_name || latestCompleted?.approver_name || null,
            });
          });
        }
      } catch (e) {
        console.error("Failed to query expense_logs for concern flag in summary API:", e);
      }
    }

    const itemsWithConcernFlag = rawItems.map((item: { id: number }) => ({
      ...item,
      has_concern: concernSet.has(Number(item.id)),
    }));

    return NextResponse.json({ data: itemsWithConcernFlag });
  } catch (error: unknown) {
    const errMessage = error instanceof Error ? error.message : "An unexpected error occurred.";
    return NextResponse.json({ error: errMessage }, { status: 500 });
  }
}
