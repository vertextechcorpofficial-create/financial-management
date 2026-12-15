import "server-only";

import { z } from "zod";
import { todayManila } from "@/modules/financial-management/cooperative/members/format";
import { exitCandidates } from "./exit-candidates";
import { finalPayEvidence } from "./final-pay";
import { eligibleHire } from "./lifecycle";
import { projectLoanPosition } from "./position";
import type { AgencyActor } from "./agencies";
import { readEnrollmentRows } from "./enrollment-sources";
import { pendingRefundLoanIds, readOpenLoanMonth } from "./loan-changes";
import { readMonthlyLoanSchedules } from "./loan-register";
import { loanCommand, loanCommandPartKey } from "./loan-requests";
import { nextPeriodCommand } from "./period-commands";
import { activeEmployee, employeeName, isPayrollEligibleEmployee } from "./request-assessment";
import { LoanRequestError, pageNumber, parseInput, positiveId } from "./request-input";
import { employeeFilter, personFields, staffEmployee, readStaffEvents, saveStaffEvent, staffEventReplay } from "./staff-events";

const personView = (person: z.output<typeof staffEmployee>) => ({
  id: person.user_id, name: employeeName(person), hiredOn: person.user_dateOfHire, separationOn: person.separation_date,
});
const query = z.object({ mode: z.enum(["hires", "exits"]).default("hires"), page: pageNumber,
  q: z.string().trim().max(100).default(""), employee: positiveId.optional() });
const pageSize = 25;

async function readPerson(id: number) {
  const [person] = await readEnrollmentRows("user", staffEmployee, personFields,
    { ...employeeFilter, user_id: { _eq: id } }, 1);
  if (!person) throw new LoanRequestError(404, "Employee could not be found.");
  return personView(person);
}

export async function readDeclaredTransferEmployee(id: number) {
  const person = await readPerson(id);
  if (!person.hiredOn) return undefined;
  // A prefilled employee must clear the same bar as the dropdown: still active, and
  // carrying a payroll rate. Otherwise leave the picker empty so a valid person is chosen.
  const [active, payable] = await Promise.all([activeEmployee(id, todayManila()), isPayrollEligibleEmployee(id)]);
  if (!active || !payable) return undefined;
  const [declaration] = await readStaffEvents({ event_key: { _eq: "declaration:" + id + ":" + person.hiredOn } }, 1);
  return declaration?.detail.hasLoans === true ? { id: person.id, name: person.name, department: null } : undefined;
}

type ScheduleRow = Awaited<ReturnType<typeof readMonthlyLoanSchedules>>[number];
function clearanceLoan(loan: ScheduleRow, pending: Set<number>, month: string) {
  const { status, active } = projectLoanPosition({ ...loan.schedule, openMonth: month, businessDate: todayManila(),
    deductions: loan.history, statement: null, coveredThrough: loan.coveredThrough });
  const refundPending = pending.has(loan.row.id);
  const finalPay = finalPayEvidence(loan.history, loan.row.agency_statements[0]);
  return { loanId: loan.row.id, reference: loan.reference, agency: loan.agency, status, refundPending,
    blocked: active || refundPending || Boolean(finalPay && finalPay.unpaid !== "0.00"), finalPay };
}

async function exits(month: string, search: object[], page: number, employeeId?: number) {
  const schedules = await readMonthlyLoanSchedules(month, employeeId);
  const candidates = await exitCandidates(schedules, search, employeeId);
  const people = candidates.slice((page - 1) * pageSize, page * pageSize);
  const ids = new Set(people.map(item => item.user_id));
  const loans = schedules.filter(item => ids.has(item.row.employee_user_id));
  const pending = await pendingRefundLoanIds(loans.map(item => item.row.id));
  return { items: people.map(item => ({
    person: { ...personView(item), separationOn: item.separation_date, source: item.source },
    record: item.record ?? null,
    loans: loans.filter(loan => loan.row.employee_user_id === item.user_id).map(loan => clearanceLoan(loan, pending, month)),
  })), hasMore: candidates.length > page * pageSize };
}

async function exitReview(employee: number, month: string) {
  const [review] = (await exits(month, [], 1, employee)).items;
  if (!review) throw new LoanRequestError(422, "A valid HR separation date or final-pay request is required.");
  return review;
}

const eventKey = (mode: "hires" | "exits", id: number, date: string) => (mode === "hires" ? "declaration:" : "clearance:") + id + ":" + date;
export async function listOnboardingExits(params: URLSearchParams) {
  const { mode, page, q, employee } = parseInput(query, Object.fromEntries(params));
  if (employee !== undefined) {
    if (mode === "exits") {
      const review = await exitReview(employee, await readOpenLoanMonth());
      return { ...review, loans: review.record?.detail.loans ?? review.loans };
    }
    const person = await readPerson(employee);
    const [record] = person.hiredOn ? await readStaffEvents({ event_key: { _eq: eventKey(mode, employee, person.hiredOn) } }, 1) : [];
    return { person, record: record ?? null, loans: [] };
  }
  const today = todayManila();
  const first = new Date(Date.parse(today) - 150 * 86_400_000).toISOString().slice(0, 10);
  const search = q ? q.split(/\s+/).map(part => ({ _or: [
    { user_fname: { _icontains: part } }, { user_mname: { _icontains: part } }, { user_lname: { _icontains: part } },
    ...(/^[1-9]\d{0,9}$/.test(part) ? [{ user_id: { _eq: Number(part) } }] : []),
  ] })) : [];
  if (mode === "exits") {
    const result = await exits(await readOpenLoanMonth(), search, page);
    return { items: result.items.map(({ person, record, loans }) => ({
      ...person, status: record?.status ?? null, hasLoans: loans.length > 0, loans,
    })), hasMore: result.hasMore };
  }
  const filter = { ...employeeFilter, user_dateOfHire: { _gte: first, _lte: today }, _and: [...employeeFilter._and, ...search] };
  const rows = await readEnrollmentRows("user", staffEmployee, personFields, filter, pageSize + 1,
    "user_lname,user_fname,user_id", (page - 1) * pageSize);
  const people = rows.slice(0, pageSize).map(personView);
  const keys = people.flatMap(person => person.hiredOn ? [eventKey(mode, person.id, person.hiredOn)] : []);
  const events = keys.length ? await readStaffEvents({ event_key: { _in: keys } }, keys.length) : [];
  return { items: people.map(person => {
    const event = events.find(row => row.employee_id === person.id);
    return { ...person, status: event?.status ?? null, hasLoans: event?.detail.hasLoans === true,
      loans: [] };
  }), hasMore: rows.length > pageSize };
}

export type OnboardingAttention = {
  hires: { count: number; hasMore: boolean; rows: { id: number; name: string; date: string | null }[] };
  clearances: { count: number; hasMore: boolean; rows: { id: number; name: string; date: string | null }[] };
};

export async function readOnboardingAttention(blockedEmployees: ReadonlySet<number>): Promise<OnboardingAttention> {
  const today = todayManila();
  const first = new Date(Date.parse(today) - 150 * 86_400_000).toISOString().slice(0, 10);
  const limit = 50;
  const [hireRows, exitRows] = await Promise.all([
    readEnrollmentRows("user", staffEmployee, personFields,
      { ...employeeFilter, user_dateOfHire: { _gte: first, _lte: today } }, limit, "user_lname,user_fname,user_id"),
    readEnrollmentRows("user", staffEmployee, personFields,
      { ...employeeFilter, separation_date: { _nnull: true } }, limit, "user_lname,user_fname,user_id"),
  ]);
  const hires = hireRows.slice(0, limit).map(personView);
  const exits = exitRows.slice(0, limit).map(personView);
  const hireKeys = hires.flatMap(person => person.hiredOn ? [eventKey("hires", person.id, person.hiredOn)] : []);
  const exitKeys = exits.flatMap(person => person.separationOn ? [eventKey("exits", person.id, person.separationOn)] : []);
  const keys = [...hireKeys, ...exitKeys];
  const events = [];
  for (let start = 0; start < keys.length; start += 50) {
    events.push(...await readStaffEvents({ event_key: { _in: keys.slice(start, start + 50) } }, 50));
  }
  const eventKeys = new Set(events.map(event => event.event_key));
  const pendingHires = hires.filter(person => !person.hiredOn || !eventKeys.has(eventKey("hires", person.id, person.hiredOn)));
  const pendingClearances = exits.filter(person => !person.separationOn ||
    (!eventKeys.has(eventKey("exits", person.id, person.separationOn)) && !blockedEmployees.has(person.id)));
  return {
    hires: { count: pendingHires.length, hasMore: hireRows.length >= limit,
      rows: pendingHires.slice(0, 3).map(person => ({ id: person.id, name: person.name, date: person.hiredOn })) },
    clearances: { count: pendingClearances.length, hasMore: exitRows.length >= limit,
      rows: pendingClearances.slice(0, 3).map(person => ({ id: person.id, name: person.name, date: person.separationOn })) },
  };
}

const input = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("DECLARE"), employeeId: positiveId, hasLoans: z.boolean(), note: z.string().trim().max(500).default("") }),
  z.object({ kind: z.literal("CLEAR"), employeeId: positiveId }),
]);
export async function recordOnboardingExit(body: unknown, key: string | null, actor: AgencyActor) {
  const data = parseInput(input, body);
  const command = loanCommand(key, { workflow: "onboarding-exits", ...data }, actor);
  const previous = await staffEventReplay(command);
  if (previous) return previous;
  const isDeclaration = data.kind === "DECLARE";
  const month = await readOpenLoanMonth();
  const period = isDeclaration ? undefined : await nextPeriodCommand(month);
  const review = isDeclaration ? null : await exitReview(data.employeeId, month);
  if (review?.record) return review.record;
  const person = review?.person ?? await readPerson(data.employeeId);
  const date = review ? review.person.separationOn : person.hiredOn;
  if (!date || (isDeclaration && !eligibleHire(date, todayManila()))) {
    throw new LoanRequestError(422, "This employee is outside the 150-day declaration window.");
  }
  const indexedKey = eventKey(isDeclaration ? "hires" : "exits", person.id, date);
  let snapshot: Record<string, unknown> = { name: person.name, effectiveDate: date };
  if (data.kind === "DECLARE") {
    const [existing] = await readStaffEvents({ event_key: { _eq: indexedKey } }, 1);
    if (existing && (existing.detail.hasLoans !== data.hasLoans || existing.detail.note !== data.note)) {
      throw new LoanRequestError(409, "A declaration for this hire date is already recorded.");
    }
    if (existing) return existing;
    snapshot = { ...snapshot, hasLoans: data.hasLoans, note: data.note };
  } else if (review) {
    if (review.loans.some(loan => loan.blocked)) throw new LoanRequestError(409,
      "Settle all loans, document final-pay shortfalls and confirm pending refunds before clearance.");
    const current = await readPerson(person.id);
    if (current.hiredOn !== person.hiredOn || (current.separationOn ?? date) !== date ||
      (!current.separationOn && review.person.source === "HR record") || await readOpenLoanMonth() !== month) {
      throw new LoanRequestError(409, "Employee separation details changed. Reload the clearance.");
    }
    snapshot = { ...snapshot, hiredOn: person.hiredOn, source: review.person.source, loans: review.loans, month };
  }
  const id = loanCommandPartKey(command.key, "staff-record");
  return saveStaffEvent(command, { id, reference: id, event_key: indexedKey,
    kind: isDeclaration ? "DECLARATION" : "CLEARANCE", employee_id: person.id, loan_id: null,
    revision: 1, status: isDeclaration ? "DECLARED" : "ISSUED", detail: snapshot }, actor, period);
}
