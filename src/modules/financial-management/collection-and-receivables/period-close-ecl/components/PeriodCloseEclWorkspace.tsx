"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  aging,
  checklist,
  ecl,
  penaltyOpen,
  principalOpen,
} from "../../workflow-workspace/domain/engine";
import { money, monthEnd, ratio, sum } from "../../workflow-workspace/domain/money";
import {
  ModulePage,
  statusBadge,
  Summary,
  type PageContext,
} from "../../workflow-workspace/components/ModulePage";
import { DataTable, TextField } from "../../workflow-workspace/components/controls";

const buckets = [
  "Current (0)",
  "1-30 days",
  "31-60 days",
  "61-90 days",
  "90+ days",
];
function PeriodClose({ state, actor, busy, action, history }: PageContext) {
  const [month, setMonth] = useState(state.businessDate.slice(0, 7));
  const [search, setSearch] = useState("");
  const calculation = ecl(state);
  const isFM = actor.role === "FM";
  const canPost = ["AR", "FM"].includes(actor.role);
  let checks: ReturnType<typeof checklist> = [];
  try {
    checks = checklist(state, month);
  } catch {
    /* Partial month input is not actionable. */
  }
  const confirm = (title: string, work: Parameters<PageContext["save"]>[0]) =>
    action(
      title,
      [{ key: "confirmation", label: "Type CONFIRM to proceed" }],
      (engine, values) => {
        if (values.confirmation !== "CONFIRM")
          throw new Error("Type CONFIRM to proceed.");
        return work(engine);
      },
    );
  const name = (id: string) =>
    state.customers.find((c) => c.id === id)?.name || id;
  return (
    <>
      <Summary
        items={[
          ["Required ECL", money(calculation.required)],
          ["Current allowance", money(calculation.current)],
          ["Increase / (release)", money(calculation.adjustment)],
          ["Period status", state.periods[month] || "Open"],
        ]}
      />
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label="Accounting month"
          type="month"
          value={month}
          onChange={setMonth}
        />
        {canPost && (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                confirm("Assess Monthly Penalties", (e) => e.assessPenalties())
              }
            >
              Assess Monthly Penalties
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                confirm("Recognize Daily Revenue", (e) => e.recognizeRevenue())
              }
            >
              Recognize Revenue
            </Button>
            <Button
              disabled={busy || month !== state.businessDate.slice(0, 7)}
              onClick={() =>
                confirm("Review and Post ECL", (e) => e.reviewEcl())
              }
            >
              Review ECL
            </Button>
          </>
        )}
        {isFM && (
          <>
            <Button
              variant="outline"
              onClick={() =>
                action(
                  "Set Business Date",
                  [
                    {
                      key: "date",
                      label: "Business date",
                      type: "date",
                      value: state.businessDate,
                    },
                  ],
                  (e, v) => e.setBusinessDate(v.date),
                )
              }
            >
              Set Demo Business Date
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                action(
                  "Edit ECL Rates",
                  [
                    ...state.eclRates.map((rate, i) => ({
                      key: `r${i}`,
                      label: `${buckets[i]} %`,
                      value: String(rate),
                    })),
                    { key: "reason", label: "Change reason *" },
                  ],
                  (e, v) =>
                    e.setEclRates(
                      [
                        Number(v.r0),
                        Number(v.r1),
                        Number(v.r2),
                        Number(v.r3),
                        Number(v.r4),
                      ],
                      v.reason,
                    ),
                )
              }
            >
              Edit ECL Rates
            </Button>
          </>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Calculations are as of {state.businessDate}, not a historical month
        snapshot. Penalties apply once monthly to overdue principal, excluding
        debit memos, using the customer rate or 2%. Revenue is recognized daily
        for deferred subscription and service invoices.
      </p>
      <DataTable
        headers={[
          "Aging bucket",
          "Open receivables",
          "ECL rate",
          "Required allowance",
        ]}
        rows={calculation.buckets.map((amount, i) => [
          buckets[i],
          money(amount),
          `${state.eclRates[i]}%`,
          money(ratio(amount, Math.round(state.eclRates[i] * 100), 10000)),
        ])}
      />
      <section className="space-y-4 rounded-lg border p-4">
        <h2 className="font-semibold">Six Close Checks</h2>
        <ul className="space-y-3">
          {checks.map((check) => (
            <li
              key={check.label}
              className="flex items-center justify-between gap-3 border-b pb-2 text-sm"
            >
              <span>{check.label}</span>
              {statusBadge(check.ok ? "Complete" : "Incomplete")}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3">
          {canPost && (
            <Button
              disabled={
                busy ||
                !checks.length ||
                checks.some((c) => !c.ok) ||
                state.periods[month] === "Closed" ||
                state.businessDate !== monthEnd(month)
              }
              onClick={() =>
                action(
                  "Close Period",
                  [{ key: "remarks", label: "Closing remarks *" }],
                  (e, v) => e.closePeriod(month, v.remarks),
                )
              }
            >
              Close Period
            </Button>
          )}
          {isFM && state.periods[month] === "Closed" && (
            <Button
              variant="outline"
              onClick={() =>
                action(
                  "Reopen Period",
                  [
                    { key: "reason", label: "Reopening reason *" },
                    { key: "remarks", label: "Reopening remarks *" },
                  ],
                  (e, v) => e.reopenPeriod(month, v.reason, v.remarks),
                )
              }
            >
              Reopen Period
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() =>
              history(
                [month, "ECL", "BUSINESS_DATE"],
                "Period and ECL audit history",
              )
            }
          >
            Period History
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Closed periods reject backdated financial posting. Reopen latest
          closed period first, Finance Manager only, with reason and remarks.
        </p>
      </section>
      <DataTable
        headers={["Period", "Status"]}
        rows={Object.entries(state.periods)
          .sort()
          .reverse()
          .map(([key, value]) => [key, statusBadge(value)])}
      />
      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Write-Off Recommendations</h2>
        <TextField
          label="Search write-offs"
          value={search}
          onChange={setSearch}
        />
        <p className="text-sm text-muted-foreground">
          AR documents collection evidence; Finance Manager reviews; General
          Manager signs. Allowance is used first, then impairment loss.
          Requester, reviewer and signer must differ.
        </p>
        <DataTable
          headers={[
            "Invoice / Customer",
            "Days overdue",
            "Principal",
            "Penalty",
            "Stage / Evidence",
            "Actions",
          ]}
          rows={aging(state)
            .filter(
              (r) =>
                r.days > 0 &&
                `${r.invoice.no} ${name(r.invoice.customerId)}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
            )
            .map((r) => {
              const i = r.invoice;
              const approval = state.approvals.find(
                (a) =>
                  a.kind === "WRITE_OFF" &&
                  a.recordId === i.id &&
                  a.status === "Pending",
              );
              return [
                `${i.no} / ${name(i.customerId)}`,
                r.days,
                money(principalOpen(i)),
                money(penaltyOpen(i)),
                approval
                  ? `${approval.role === "FM" ? "FM review" : "GM sign-off"}: ${approval.reason}`
                  : "Not pending",
                <div key={i.id} className="flex flex-wrap gap-2">
                  {actor.role === "AR" && !approval && (
                    <Button
                      size="sm"
                      onClick={() =>
                        action(
                          "Recommend Write-Off",
                          [
                            {
                              key: "evidence",
                              label:
                                "Collection attempts / supporting evidence *",
                            },
                          ],
                          (e, v) => e.recommendWriteOff(i.id, v.evidence),
                        )
                      }
                    >
                      Recommend
                    </Button>
                  )}
                  {approval &&
                    actor.role === approval.role &&
                    actor.id !== approval.requestedBy &&
                    actor.id !== approval.reviewedBy && (
                      <>
                        <Button
                          size="sm"
                          onClick={() =>
                            action(
                              approval.role === "FM"
                                ? "Review Write-Off"
                                : "Sign Write-Off",
                              [{ key: "remarks", label: "Decision remarks *" }],
                              (e, v) =>
                                e.decideApproval(approval.id, true, v.remarks),
                            )
                          }
                        >
                          {approval.role === "FM" ? "FM Review" : "GM Sign"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            action(
                              "Decline Write-Off",
                              [{ key: "remarks", label: "Decision remarks *" }],
                              (e, v) =>
                                e.decideApproval(approval.id, false, v.remarks),
                            )
                          }
                        >
                          Decline
                        </Button>
                      </>
                    )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => history([i.id])}
                  >
                    History
                  </Button>
                </div>,
              ];
            })}
        />
      </section>
      <h2 className="font-semibold">Write-Off Decision Register</h2>
      <DataTable
        headers={[
          "Invoice",
          "Customer",
          "Amount",
          "Stage",
          "Evidence",
          "History",
        ]}
        rows={state.approvals
          .filter((a) => a.kind === "WRITE_OFF")
          .map((a) => [
            state.invoices.find((i) => i.id === a.recordId)?.no || a.recordId,
            name(a.customerId),
            money(a.amount),
            `${a.status} / ${a.role}`,
            a.reason,
            <Button
              key={a.id}
              size="sm"
              variant="outline"
              onClick={() => history([a.recordId])}
            >
              History
            </Button>,
          ])}
      />
      <h2 className="font-semibold">Period-End Journals</h2>
      <DataTable
        headers={["Journal / Date", "Source", "Debits", "Credits"]}
        rows={state.journals
          .filter(
            (j) =>
              j.date.startsWith(month) &&
              [
                "Penalty",
                "Revenue recognition",
                "ECL provision",
                "Write-off",
              ].includes(j.source),
          )
          .map((j) => [
            `${j.id} / ${j.date}`,
            j.source,
            money(sum(j.lines.map((l) => l.debit))),
            money(sum(j.lines.map((l) => l.credit))),
          ])}
      />
    </>
  );
}
export default function PeriodCloseEclPage() {
  return (
    <ModulePage
      title="Period Close & ECL"
      description="Assess penalties, recognize deferred revenue, review impairment and close accounting periods."
    >
      {(context) => <PeriodClose {...context} />}
    </ModulePage>
  );
}
