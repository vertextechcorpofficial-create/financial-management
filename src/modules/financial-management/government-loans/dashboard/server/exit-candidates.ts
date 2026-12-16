import { z } from "zod";
import { GOVERNMENT_LOAN_STAFF_EVENTS } from "./directus";
import { readGroups } from "./enrollment-sources";
import { readChangeInstructions } from "./loan-changes";
import type { readMonthlyLoanSchedules } from "./loan-register";
import { readPayrollPages } from "./payroll-month-store";
import { employeeFilter, personFields, staffEmployee, staffEvent, type StaffEvent } from "./staff-events";

type Employee = z.output<typeof staffEmployee>;

export async function exitCandidates(loans: Awaited<ReturnType<typeof readMonthlyLoanSchedules>>,
  search: object[] = [], employeeId?: number) {
  const filter = { ...employeeFilter, _and: [...employeeFilter._and, ...search],
    ...(employeeId ? { user_id: { _eq: employeeId } } : {}) };
  const [hr, instructions] = await Promise.all([
    readPayrollPages("user", staffEmployee, personFields, { ...filter, separation_date: { _nnull: true } }, "user_id"),
    readChangeInstructions({ action: { _eq: "SEPARATION" }, state: { _nin: ["CANCELLED", "REVERSING"] },
      ...(employeeId ? { employee_id: { _eq: employeeId } } : {}) }),
  ]);
  const dates = new Map<number, string>();
  const byLoan = new Map(loans.map(loan => [loan.row.id, loan]));
  for (const instruction of instructions) {
    const loan = byLoan.get(instruction.request_id);
    if (!loan || loan.row.employee_user_id !== instruction.employee_id ||
      !loan.schedule.changes.some(change => change.kind === "SEPARATION" && !change.reversed &&
        change.instructionId === instruction.id)) continue;
    const date = z.iso.date().safeParse(instruction.details.separationDate);
    if (date.success && date.data > (dates.get(instruction.employee_id) ?? "")) dates.set(instruction.employee_id, date.data);
  }
  const fm = await readGroups<Employee, number>("user", staffEmployee, [...dates.keys()],
    ids => ({ ...filter, user_id: { _in: ids } }), "user_id");
  const people = new Map([...hr, ...fm].map(person => [person.user_id, person]));
  const events = await readGroups<StaffEvent, number>(GOVERNMENT_LOAN_STAFF_EVENTS, staffEvent, [...people.keys()],
    ids => ({ employee_id: { _in: ids }, kind: { _eq: "CLEARANCE" }, status: { _eq: "ISSUED" } }), "id");
  return [...people.values()].sort((a, b) => (a.user_lname ?? "").localeCompare(b.user_lname ?? "") ||
    (a.user_fname ?? "").localeCompare(b.user_fname ?? "") || a.user_id - b.user_id).flatMap(person => {
    const date = person.separation_date ?? dates.get(person.user_id);
    if (!date || (!person.separation_date && person.user_dateOfHire && date < person.user_dateOfHire)) return [];
    const record = events.find(event => event.employee_id === person.user_id &&
      (event.event_key === "clearance:" + person.user_id + ":" + date ||
        (event.detail.hiredOn === person.user_dateOfHire && event.detail.hiredOn !== undefined)));
    return [{ ...person, separation_date: date, source: person.separation_date ? "HR record" : "Loan final-pay request", record }];
  });
}
