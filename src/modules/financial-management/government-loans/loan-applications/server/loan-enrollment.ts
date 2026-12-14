import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { todayManila } from "@/modules/financial-management/cooperative/members/format";
import { REQUEST_SLA_DAYS, requestWaitingDays } from "./rules-approval";
import { deductionMonths, exactMoney, normalizedReference, unusualReference } from "./rules-enrollment";
import { matchPayrollEnrollment } from "./payroll-match";
import {
  enrollmentWorkflowStatuses, enrollmentStatuses, enrollmentSorts, type EnrollmentDetail, type EnrollmentListItem, type EnrollmentOutcome,
  type EnrollmentPage, type EnrollmentSnapshot, type EnrollmentSort, type EnrollmentSummary, type EnrollmentTerms, type ExistingLoanReview, type PriorLoan,
} from "./types-enrollment";
import { requiredEnrollmentEvidence } from "./verification-rules";
import { positiveMoney } from "./request-rules";
import { emptyRequest, enrollmentEvidenceKinds, requestStatusLabels, type AgencyChoice } from "./types-requests";
import type { AgencyActor } from "./agencies";
import { GOVERNMENT_LOAN_REQUESTS, readGovernmentLoansItems } from "./directus";
import {
  enrollmentBenefitCode as benefitCode, readEnrollmentRows as rows, readLinkedPayrollLoans, readPayrollReferences, readReservedReferences,
} from "./enrollment-sources";
import {
  commitRequestRevision, enrollmentEvidenceKind, isoDateTime, loanCommand, readCommandReceipt, readLoanDocuments, readRequest,
  readRequestDocuments, referenceFor, requestDetailRow, requestDetails, requestRow, type StoredLoanDocument,
} from "./loan-requests";
import { enrollmentPayrollLinks } from "./payroll-handoff-store";
import { readOpenMonth } from "./period-commands";
import { activeAgency, activeEmployee, employeeName } from "./request-assessment";
import { LoanRequestError, pageNumber, parseInput, positiveId } from "./request-input";

const money = z.string().trim().refine(positiveMoney, "Enter a positive amount with up to two decimal places.").transform(exactMoney);
export const enrollmentTerms = z.strictObject({
  agencyReference: z.string().trim().min(1, "Enter the agency reference.").max(120),
  originalPrincipal: money,
  monthlyAmortization: money,
  installmentCount: z.number().int().positive("Enter a positive whole number of installments."),
  installmentsPaid: z.number().int().nonnegative("Enter zero or a positive whole number.").default(0),
  firstDeductionMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a first deduction month."),
  priorLoanId: positiveId.nullable(),
  referenceConfirmed: z.boolean(),
});
const existingForm = enrollmentTerms.extend({
  employeeId: positiveId, agencyId: positiveId, program: z.string().trim().min(1, "Choose a loan program.").max(160), transfer: z.boolean(),
});
const existingInput = z.strictObject({ form: existingForm, previewToken: z.string().regex(/^[a-f0-9]{64}$/).optional() });
const approvedInput = z.strictObject({ form: enrollmentTerms, expectedRevision: z.number().int().positive() });
const staff = z.object({ id: positiveId, name: z.string() });
const snapshot = z.object({ ...enrollmentTerms.shape,
  origin: z.enum(["REQUEST", "EXISTING", "TRANSFER"]),
  externalReferenceCheck: z.enum(["VERIFIED", "NEEDS_SOURCE"]),
  encodedAt: z.string(),
  encodedBy: staff,
  payrollLoanId: positiveId.nullable().optional(),
  payrollWarnings: z.array(z.string()).optional(),
  resubmittedBy: staff.optional(),
  resubmittedAt: z.string().optional(),
  returnReason: z.string().optional(),
  verifiedBy: staff.optional(),
  verifiedAt: z.string().optional(),
}).nullable();
const enrollmentStatus = z.enum(enrollmentStatuses);
const workflowStatus = z.enum(enrollmentWorkflowStatuses);
const listRow = requestRow.pick({ id: true, revision: true, employee_name: true, agency_name: true, requested_at: true, updated_at: true }).extend({
  status: enrollmentStatus, form: z.object({ program: z.string(), applicationType: z.string() }),
  enrollment: snapshot,
});
const detailRow = requestDetailRow.extend({
  status: enrollmentStatus, enrollment: snapshot,
  live_reference_key: z.string().nullable(), payroll_loan_id: positiveId.nullable(),
});
export type EnrollmentRecord = z.output<typeof detailRow>;

export { readOpenMonth };

export function enrollmentListItem(row: z.output<typeof listRow>): Omit<EnrollmentListItem, "evidenceSummary"> {
  return {
    id: row.id, reference: row.requested_at ? referenceFor(row.id) : "GL-" + String(row.id).padStart(6, "0"),
    status: row.status, employeeName: row.employee_name, agencyName: row.agency_name,
    program: row.form.program, enrollment: row.enrollment,
  };
}

const listInput = z.object({
  q: z.string().trim().max(120).default(""), agency: positiveId.optional(),
  status: z.enum(["APPROVED", ...enrollmentWorkflowStatuses]).optional(),
  overdue: z.literal("1").optional(), page: pageNumber,
  sort: z.enum(Object.keys(enrollmentSorts) as [EnrollmentSort, ...EnrollmentSort[]]).default("employee"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  size: z.coerce.number().int().refine(value => [10, 25, 50].includes(value)).default(25),
});
const summaryRow = z.object({ status: enrollmentStatus, count: z.object({ id: z.coerce.number().int().nonnegative() }) });
async function enrollmentSummary(agency: number | undefined): Promise<EnrollmentSummary> {
  const summary = Object.fromEntries(enrollmentStatuses.map(status => [status, 0])) as EnrollmentSummary;
  const filter = {
    ...(agency ? { agency_id: { _eq: agency } } : {}),
    _and: [{
      _or: [
        { status: { _eq: "APPROVED" }, requested_at: { _nnull: true } },
        { status: { _eq: "APPROVED" }, enrollment: { _nnull: true } },
        { status: { _eq: "AGENCY_DECLINED" }, requested_at: { _nnull: true } },
        { status: { _in: enrollmentWorkflowStatuses }, enrollment: { _nnull: true } },
      ],
    }],
  };
  const query = new URLSearchParams({ "groupBy[]": "status", "aggregate[count]": "id", limit: "100", filter: JSON.stringify(filter) });
  try {
    const { data } = z.object({ data: z.array(summaryRow) }).parse(await readGovernmentLoansItems(GOVERNMENT_LOAN_REQUESTS, query));
    for (const row of data) summary[row.status] = row.count.id;
  } catch {
    // Summary counts are supplementary; keep the enrollment list available if they fail.
  }
  return summary;
}

type EnrollmentListRow = z.output<typeof listRow>;

const enrollmentSortValue = (row: EnrollmentListRow, key: EnrollmentSort): string | number | null => {
  switch (key) {
    case "reference": return row.id;
    case "employee": return row.employee_name;
    case "agency": return row.agency_name;
    case "program": return row.form.program;
    case "amortization": return row.enrollment ? Math.round(Number(row.enrollment.monthlyAmortization) * 100) : null;
    case "starts": return row.enrollment?.firstDeductionMonth ?? null;
    case "status": return requestStatusLabels[row.status];
    case "updated": return row.updated_at;
  }
};

function sortEnrollments(rows: EnrollmentListRow[], key: EnrollmentSort, direction: "asc" | "desc") {
  rows.sort((left, right) => {
    const a = enrollmentSortValue(left, key);
    const b = enrollmentSortValue(right, key);
    if (a === null || b === null) return a === b ? right.id - left.id : a === null ? 1 : -1;
    const order = typeof a === "number" && typeof b === "number" ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true });
    return (direction === "asc" ? order : -order) || right.id - left.id;
  });
}

async function readAllEnrollmentRows(filter: object) {
  const rows: EnrollmentListRow[] = [];
  for (let offset = 0; ; offset += 50) {
    const query = new URLSearchParams({ fields: Object.keys(listRow.shape).join(","), filter: JSON.stringify(filter),
      sort: "-id", limit: "50", offset: String(offset) });
    const { data } = z.object({ data: z.array(listRow).max(50) })
      .parse(await readGovernmentLoansItems(GOVERNMENT_LOAN_REQUESTS, query));
    rows.push(...data);
    if (data.length < 50) return rows;
  }
}

export async function listEnrollmentRecords(params: URLSearchParams) {
  const { q, agency, status, overdue, page, sort, direction, size } = parseInput(listInput, Object.fromEntries(params));
  const systemRef = /^(?:GLR?-)?0*([1-9]\d{0,9})$/i.exec(q)?.[1];
  const search = q.toLowerCase();
  const now = new Date();
  const filter = {
    ...(status ? { status: { _eq: status } } : {}), ...(agency ? { agency_id: { _eq: agency } } : {}),
    _and: [
      { _or: [
        { status: { _eq: "APPROVED" }, requested_at: { _nnull: true } },
        { status: { _eq: "APPROVED" }, enrollment: { _nnull: true } },
        { status: { _eq: "AGENCY_DECLINED" }, requested_at: { _nnull: true } },
        { status: { _in: enrollmentWorkflowStatuses }, enrollment: { _nnull: true } },
      ] },
    ],
  };
  const matches = (await readAllEnrollmentRows(filter)).filter(row => {
    if (search && !(
      (systemRef && row.id === Number(systemRef)) ||
      [row.employee_name, row.agency_name, row.enrollment?.agencyReference,
        row.enrollment?.encodedBy.name, row.enrollment?.resubmittedBy?.name]
        .some(value => String(value ?? "").toLowerCase().includes(search)) ||
      referenceFor(row.id).toLowerCase().includes(search)
    )) return false;
    if (overdue === "1") {
      if (!row.enrollment) return false;
      const waitingSince = isoDateTime(row.enrollment.resubmittedAt ?? row.enrollment.encodedAt);
      if (requestWaitingDays(waitingSince, now) <= REQUEST_SLA_DAYS) return false;
    }
    return true;
  });
  sortEnrollments(matches, params.has("sort") ? sort : "updated", params.has("direction") ? direction : "desc");
  const start = (page - 1) * size;
  return {
    items: matches.slice(start, start + size), total: matches.length, pageSize: size, hasMore: matches.length > start + size,
    summary: await enrollmentSummary(agency),
  };
}

export async function listLoanEnrollments(params: URLSearchParams): Promise<EnrollmentPage> {
  const [result, openMonth] = await Promise.all([listEnrollmentRecords(params), readOpenMonth()]);
  const documents = await readLoanDocuments(result.items.map(row => row.id));
  const evidenceKinds = new Set(Object.keys(enrollmentEvidenceKinds));
  const byRequest = new Map<number, Set<string>>();
  for (const document of documents) {
    if (!evidenceKinds.has(document.kind)) continue;
    const kinds = byRequest.get(document.request_id) ?? new Set<string>();
    kinds.add(document.kind);
    byRequest.set(document.request_id, kinds);
  }
  return { ...result, openMonth, items: result.items.map(row => {
    const item = enrollmentListItem(row);
    if (!row.enrollment) return { ...item, evidenceSummary: null };
    const required = requiredEnrollmentEvidence({
      origin: row.enrollment.origin, installmentsPaid: row.enrollment.installmentsPaid,
      priorLoanId: row.enrollment.priorLoanId,
    }, row.form.applicationType === "RENEWAL");
    const onFile = required.filter(kind => byRequest.get(row.id)?.has(kind)).length;
    return { ...item, evidenceSummary: { required: required.length, onFile } };
  }) };
}

async function readEnrollmentRecord(id: number): Promise<EnrollmentRecord> {
  const [row] = await rows(GOVERNMENT_LOAN_REQUESTS, detailRow, Object.keys(detailRow.shape).join(","), {
    id: { _eq: id }, status: { _in: enrollmentStatuses },
  }, 1);
  if (!row) throw new LoanRequestError(404, "Loan enrollment could not be found.");
  const staged = workflowStatus.safeParse(row.status).success;
  const usable = row.status === "APPROVED"
    ? Boolean(row.enrollment || row.requested_at)
    : staged ? Boolean(row.enrollment) : Boolean(row.requested_at);
  if (!usable) throw new LoanRequestError(404, "Loan enrollment could not be found.");
  return row;
}

export async function readStagedEnrollment(id: number) {
  const row = await readEnrollmentRecord(id);
  if (!row.enrollment || !(row.status === "APPROVED" || workflowStatus.safeParse(row.status).success)) {
    throw new LoanRequestError(404, "Loan enrollment could not be found.");
  }
  return { ...row, enrollment: row.enrollment };
}

export async function enrollmentDetail(row: EnrollmentRecord, documents: StoredLoanDocument[]): Promise<EnrollmentDetail> {
  const [request, links] = await Promise.all([requestDetails(row, documents), enrollmentPayrollLinks(row)]);
  return {
    ...enrollmentListItem(row), ...links, request,
    evidence: row.enrollment ? documents.flatMap(document => {
      const kind = enrollmentEvidenceKind.safeParse(document.kind);
      return kind.success ? [{ kind: kind.data, name: document.file_name }] : [];
    }) : [],
  };
}

export async function getLoanEnrollment(id: number): Promise<EnrollmentDetail> {
  const row = await readEnrollmentRecord(id);
  return enrollmentDetail(row, await readRequestDocuments(id));
}

async function referenceReserved(reference: string, exclude?: number) {
  return (await readReservedReferences([reference])).some(row => row.id !== exclude);
}

const payrollReference = z.object({ reference_no: z.string().nullable() });
const priorRow = payrollReference.extend({ loan_id: positiveId, loan_name: z.string().nullable() });
const priorFilter = (employeeId: number, code: string) => ({
  user_id: { _eq: employeeId }, benefit_code: { _eq: code }, status: { _eq: "ACTIVE" }, remaining_balance: { _gt: 0 },
});
const priorQuery = z.object({ employeeId: positiveId, agencyId: positiveId });
export async function listPriorLoans(params: URLSearchParams): Promise<{ items: PriorLoan[]; supported: boolean }> {
  const { employeeId, agencyId } = parseInput(priorQuery, Object.fromEntries(params));
  const agency = await activeAgency(agencyId);
  if (!agency) throw new LoanRequestError(422, "Choose an active agency or lender.");
  const code = benefitCode(agency);
  if (!code) return { items: [], supported: false };
  const filter = priorFilter(employeeId, code);
  const items: PriorLoan[] = [];
  const limit = 25;
  try {
    for (let offset = 0; ; offset += limit) {
      const batch = await rows("benefit_loans", priorRow, "loan_id,loan_name,reference_no", filter, limit, "loan_id", offset);
      items.push(...batch.map(row => ({ id: row.loan_id, program: row.loan_name, reference: row.reference_no })));
      if (batch.length < limit) return { items, supported: true };
    }
  } catch {
    throw new LoanRequestError(503, "Could not check prior Payroll loans. Try again.");
  }
}

export async function validatePriorLoan(id: number, employeeId: number, code: string | undefined) {
  if (!code) throw new LoanRequestError(422, "Verify the Payroll loan source before enrolling a renewal.");
  const [match] = await rows("benefit_loans", z.object({ loan_id: positiveId }), "loan_id", {
    loan_id: { _eq: id }, ...priorFilter(employeeId, code),
  }, 1).catch(() => { throw new LoanRequestError(503, "Could not verify the prior Payroll loan. Try again."); });
  if (!match) throw new LoanRequestError(422, "Choose a live prior loan for this employee and agency.", {
    priorLoanId: "Choose a live prior loan for this employee and agency.",
  });
}

export async function checkLiveEnrollmentReference(row: Awaited<ReturnType<typeof readStagedEnrollment>>) {
  const { employeeId, agencyId, program } = row.form;
  const reference = normalizedReference(row.enrollment.agencyReference);
  const agency = await activeAgency(agencyId);
  if (!employeeId || !agency || !agency.programs.includes(program)) {
    throw new LoanRequestError(422, "Confirm the employee and active agency program before verification.");
  }
  const code = benefitCode(agency);
  if (!code) throw new LoanRequestError(422, "Confirm a Payroll agency mapping before verification.");
  const [reservations, references, owners] = await Promise.all([
    readReservedReferences([reference]), readPayrollReferences([reference]),
    row.payroll_loan_id ? readLinkedPayrollLoans([row.payroll_loan_id]) : [],
  ]);
  if (row.live_reference_key !== reference || reservations.some(item => item.id !== row.id)) {
    throw new LoanRequestError(422, "The agency reference is already in use or its reservation changed. Return the enrollment for correction.");
  }
  const match = matchPayrollEnrollment(references.get(reference) ?? [], { ...row.enrollment, employeeId, program }, code, Boolean(row.payroll_loan_id));
  if (match.conflict) throw new LoanRequestError(422, match.conflict);
  if (match.loanId !== row.payroll_loan_id || (row.enrollment.payrollLoanId ?? null) !== row.payroll_loan_id || owners.some(item => item.id !== row.id)) {
    throw new LoanRequestError(422, "The linked Payroll loan changed or is already linked elsewhere. Return the enrollment for correction.");
  }
  if (row.enrollment.priorLoanId) {
    if (row.enrollment.priorLoanId === row.payroll_loan_id) {
      throw new LoanRequestError(422, "Choose a prior loan distinct from the enrollment's Payroll loan.");
    }
    await validatePriorLoan(row.enrollment.priorLoanId, employeeId, code);
  }
  return { code, warnings: match.warnings };
}

type Command = ReturnType<typeof loanCommand>;
type Receipt = Awaited<ReturnType<typeof commitRequestRevision>>;
const resultStatus = z.object({ status: z.enum(["APPROVED", "ENROLLED", "AGENCY_DECLINED"]) });
function outcome(receipt: Receipt): EnrollmentOutcome {
  return { id: receipt.request_id, revision: receipt.revision, status: resultStatus.parse(receipt.after_values).status };
}

async function runOutcome(command: Command, commit: () => Promise<Receipt>) {
  const receipt = await readCommandReceipt(command);
  if (receipt) return outcome(receipt);
  try {
    return outcome(await commit());
  } catch (error) {
    if (error instanceof LoanRequestError && error.status === 409) {
      const replay = await readCommandReceipt(command);
      if (replay) return outcome(replay);
    }
    throw error;
  }
}

async function approvedRequest(id: number, revision: number) {
  const row = await readRequest(id);
  if (row.status !== "APPROVED" || !row.requested_at || row.revision !== revision) {
    throw new LoanRequestError(409, "This request is no longer approved and awaiting an agency outcome. Reload it to see its current status.");
  }
  return row;
}

const duplicateReference = () => new LoanRequestError(409, "The agency reference is already used by a live loan.", {
  agencyReference: "Enter the reference for this loan from the agency notice.",
});

async function validateEnrollment(form: EnrollmentTerms, selection: { agencyId: number | null; employeeId: number | null; program: string },
  origin: EnrollmentSnapshot["origin"], id?: number) {
  if (form.installmentsPaid >= form.installmentCount) {
    throw new LoanRequestError(422, "Check the installment counts.", { installmentsPaid: "Installments already paid must be below the total." });
  }
  const [openMonth, agency, employee] = await Promise.all([
    readOpenMonth(), activeAgency(selection.agencyId), activeEmployee(selection.employeeId, todayManila()),
  ]);
  if (!openMonth) throw new LoanRequestError(503, "Set the Government Loans open month before saving an enrollment.");
  const allowedMonths = deductionMonths(openMonth);
  if (!allowedMonths.includes(form.firstDeductionMonth)) {
    throw new LoanRequestError(422, "Choose a first deduction month in the current enrollment window.", {
      firstDeductionMonth: "Choose a month from " + allowedMonths[0] + " through " + allowedMonths[3] + ".",
    });
  }
  if (!employee) throw new LoanRequestError(422, "Choose an active employee.", { employeeId: "The employee is unavailable for enrollment." });
  if (!agency) throw new LoanRequestError(422, "Choose an active agency or lender.", { agencyId: "This agency is unavailable for enrollment." });
  if (!agency.programs.includes(selection.program)) {
    throw new LoanRequestError(422, "Choose a program for the selected agency.", { program: "This program is unavailable for enrollment." });
  }
  const unusual = unusualReference(agency.shortCode, form.agencyReference);
  if (unusual && !form.referenceConfirmed) {
    throw new LoanRequestError(422, "The agency reference has an unusual format.", { referenceConfirmed: "Confirm that the reference is correct as printed." });
  }
  const reference = normalizedReference(form.agencyReference);
  const [reserved, matches] = await Promise.all([referenceReserved(reference, id), readPayrollReferences([reference])]);
  if (reserved) throw duplicateReference();
  const code = benefitCode(agency);
  const match = matchPayrollEnrollment(matches.get(reference) ?? [], {
    ...form, employeeId: employee.user_id, program: selection.program,
  }, code, origin !== "REQUEST");
  if (match.conflict) throw new LoanRequestError(409, match.conflict, { agencyReference: match.conflict });
  if (match.loanId && (await readLinkedPayrollLoans([match.loanId])).some(row => row.id !== id)) {
    throw new LoanRequestError(409, "This Payroll loan is already linked to a VOS enrollment.", { agencyReference: "Choose a loan that has not been enrolled." });
  }
  if (form.priorLoanId) {
    if (form.priorLoanId === match.loanId) {
      throw new LoanRequestError(422, "Choose a different prior loan for the renewal.", { priorLoanId: "The linked loan and prior loan must be different." });
    }
    await validatePriorLoan(form.priorLoanId, employee.user_id, code);
  }
  const pending = !code;
  const warnings = pending ? ["External reference check pending."] : match.warnings;
  const token = createHash("sha256").update(JSON.stringify([form, openMonth, employee.user_id, agency.id, selection.program, match.loanId, warnings])).digest("hex");
  return { employee, agency, reference, unusual, pending, match, review: { payrollLoanId: match.loanId, warnings, token } };
}

export async function previewExistingLoan(body: unknown): Promise<ExistingLoanReview> {
  const { form } = parseInput(existingInput, body);
  return (await validateEnrollment(form, form, form.transfer ? "TRANSFER" : "EXISTING")).review;
}

export function enrollmentState(enrollment: EnrollmentSnapshot) {
  return {
    status: "ENROLLED",
    enrollment,
    live_reference_key: normalizedReference(enrollment.agencyReference),
    ...(enrollment.payrollLoanId ? { payroll_loan_id: enrollment.payrollLoanId } : {}),
  };
}

export function standaloneEnrollmentValues(employee: { id: number; name: string }, agency: Pick<AgencyChoice, "id" | "name">,
  program: string, actor: AgencyActor, now: string) {
  return {
    form: { ...emptyRequest, employeeId: employee.id, agencyId: agency.id, program },
    employee_user_id: employee.id, employee_name: employee.name, agency_id: agency.id, agency_name: agency.name,
    missing_fields: {}, created_by_user_id: actor.actorId, created_at: now,
  };
}

export async function saveLoanEnrollment(body: unknown, key: string | null, actor: AgencyActor, id?: number) {
  const input = id === undefined
    ? { path: "existing" as const, ...parseInput(existingInput, body) }
    : { path: "approved" as const, id, ...parseInput(approvedInput, body) };
  const command = loanCommand(key, { operation: "enroll", ...input }, actor, id);
  return runOutcome(command, async () => {
    const expectedRevision = input.path === "approved" ? input.expectedRevision : null;
    const current = input.path === "approved" ? await readRequest(input.id) : null;
    if (current && (current.status !== "APPROVED" || current.revision !== expectedRevision)) {
      throw new LoanRequestError(409, "This request is no longer approved and awaiting an agency outcome. Reload it to see its current status.");
    }
    const selection = input.path === "existing" ? input.form : current!.form;
    const form = input.form;
    const existing = input.path === "approved" ? await readEnrollmentRecord(input.id).catch(() => null) : null;
    const origin = input.path === "approved" ? existing?.enrollment?.origin ?? "REQUEST"
      : input.form.transfer ? "TRANSFER" : "EXISTING";
    if (current?.form.applicationType === "RENEWAL" && !form.priorLoanId) {
      throw new LoanRequestError(422, "Choose the prior loan for this renewal.", { priorLoanId: "Choose an active prior loan." });
    }
    const { employee, agency, reference, unusual, pending, match, review } = await validateEnrollment(form, selection,
      origin, id);
    if (input.path === "existing" && input.previewToken && input.previewToken !== review.token) {
      throw new LoanRequestError(409, "The loan details or Payroll match changed. Review the enrollment again.");
    }

    const now = new Date().toISOString();
    const enrollment: EnrollmentSnapshot = {
      agencyReference: form.agencyReference, originalPrincipal: form.originalPrincipal, monthlyAmortization: form.monthlyAmortization,
      installmentCount: form.installmentCount, installmentsPaid: form.installmentsPaid, firstDeductionMonth: form.firstDeductionMonth,
      priorLoanId: form.priorLoanId, referenceConfirmed: unusual && form.referenceConfirmed,
      origin,
      externalReferenceCheck: pending ? "NEEDS_SOURCE" : "VERIFIED",
      encodedBy: { id: actor.actorId, name: actor.actorName }, encodedAt: now,
      ...(match.loanId ? { payrollLoanId: match.loanId, payrollWarnings: match.warnings } : {}),
    };
    const state = { ...enrollmentState(enrollment), status: "APPROVED" as const };
    const initial = current ? {} : standaloneEnrollmentValues({ id: employee.user_id, name: employeeName(employee) }, agency, selection.program, actor, now);
    try {
      return await commitRequestRevision(command, "ENROLLMENT_SAVED", current, { ...initial, ...state },
        current ? { status: "APPROVED" } : null, { status: "APPROVED", enrollment }, now);
    } catch (error) {
      if (error instanceof LoanRequestError && error.status === 409 && await referenceReserved(reference, id)) {
        throw duplicateReference();
      }
      throw error;
    }
  });
}

const submitInput = z.strictObject({ expectedRevision: z.number().int().positive() });

export async function submitLoanEnrollment(body: unknown, key: string | null, actor: AgencyActor, id: number) {
  const input = parseInput(submitInput, body);
  const command = loanCommand(key, { operation: "submit-enrollment", expectedRevision: input.expectedRevision }, actor, id);
  return runOutcome(command, async () => {
    const row = await readStagedEnrollment(id);
    if (row.status !== "APPROVED" || row.revision !== input.expectedRevision) {
      throw new LoanRequestError(409, "Reload the enrollment before submitting it.");
    }
    const required = requiredEnrollmentEvidence(row.enrollment, row.form.applicationType === "RENEWAL");
    const onFile = new Set((await readRequestDocuments(id)).map(document => document.kind));
    const missing = required.filter(kind => !onFile.has(kind));
    if (missing.length) {
      throw new LoanRequestError(422,
        `Attach the required evidence before submitting: ${missing.map(kind => enrollmentEvidenceKinds[kind]).join(", ")}.`);
    }
    return commitRequestRevision(command, "REQUEST_ENROLLED", row, { status: "ENROLLED" },
      { status: "APPROVED" }, { status: "ENROLLED", enrollment: row.enrollment }, new Date().toISOString());
  });
}

export async function resubmitLoanEnrollment(id: number, body: unknown, key: string | null, actor: AgencyActor) {
  const input = parseInput(approvedInput, body);
  const command = loanCommand(key, { operation: "resubmit-enrollment", ...input }, actor, id);
  return runOutcome(command, async () => {
    const row = await readStagedEnrollment(id);
    if (row.status !== "RETURNED" || row.revision !== input.expectedRevision) {
      throw new LoanRequestError(409, "Reload the returned enrollment before resubmitting.");
    }
    if (row.form.applicationType === "RENEWAL" && !input.form.priorLoanId) {
      throw new LoanRequestError(422, "Choose the prior loan for this renewal.", { priorLoanId: "Choose an active prior loan." });
    }
    const { pending, match, unusual } = await validateEnrollment(input.form, row.form, row.enrollment?.origin ?? "REQUEST", id);
    const now = new Date().toISOString();
    const enrollment: EnrollmentSnapshot = {
      ...row.enrollment, ...input.form, referenceConfirmed: unusual && input.form.referenceConfirmed,
      externalReferenceCheck: pending ? "NEEDS_SOURCE" : "VERIFIED",
      payrollLoanId: match.loanId, payrollWarnings: match.warnings,
      resubmittedBy: { id: actor.actorId, name: actor.actorName }, resubmittedAt: now,
    };
    return commitRequestRevision(command, "ENROLLMENT_RESUBMITTED", row,
      { ...enrollmentState(enrollment), payroll_loan_id: match.loanId },
      { status: row.status, enrollment: row.enrollment }, { status: "ENROLLED", enrollment }, now);
  });
}

const declineInput = approvedInput.pick({ expectedRevision: true }).extend({
  reason: z.string().trim().max(500),
});
export async function declineLoanEnrollment(id: number, body: unknown, key: string | null, actor: AgencyActor) {
  const { expectedRevision, reason } = parseInput(declineInput, body);
  if (!reason) throw new LoanRequestError(422, "Enter the agency's reason or reference.");
  const command = loanCommand(key, { operation: "agency-decline", expectedRevision, reason }, actor, id);
  return runOutcome(command, async () => {
    const current = await approvedRequest(id, expectedRevision);
    return commitRequestRevision(command, "REQUEST_AGENCY_DECLINED", current, { status: "AGENCY_DECLINED" },
      { status: "APPROVED" }, { status: "AGENCY_DECLINED", reason });
  });
}
