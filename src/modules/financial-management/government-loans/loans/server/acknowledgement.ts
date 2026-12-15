import "server-only";

import { z } from "zod";
import { readEnrollmentRows } from "./enrollment-sources";
import { readChangeInstructions, readLoanChangeHistory } from "./loan-changes";
import { readRegisterLoan } from "./loan-register";
import { LoanRequestError, positiveId } from "./request-input";
import { renderAcknowledgement } from "./acknowledgement-pdf";

const company = z.object({
  company_name: z.string().trim().nullable(), company_tin: z.string().nullable(),
  company_address: z.string().nullable(), company_brgy: z.string().nullable(),
  company_city: z.string().nullable(), company_province: z.string().nullable(),
});

export async function buildAcknowledgement(id: number, instructionId: string) {
  const [row] = await readChangeInstructions({ request_id: { _eq: id }, id: { _eq: instructionId } });
  if (!row) throw new LoanRequestError(404, "This instruction was not found for the selected loan.");
  if (row.state !== "EXPORTED" && !(row.action === "REFUND" && row.state === "ACKNOWLEDGED")) {
    throw new LoanRequestError(409, "This instruction is no longer awaiting acknowledgement. Refresh the loan.");
  }
  const [{ loan }, history, [employee]] = await Promise.all([
    readRegisterLoan(id), readLoanChangeHistory(id),
    readEnrollmentRows("user", z.object({ company_id: positiveId.nullable() }), "company_id",
      { user_id: { _eq: row.employee_id } }, 1),
  ]);
  const event = history.find(item => item.revision === row.event_revision && item.after_values.instructionId === row.id);
  if (!event) throw new LoanRequestError(409, "The instruction does not match the recorded change. Refresh the loan.");
  const [profile] = employee?.company_id ? await readEnrollmentRows("company_list", company,
    Object.keys(company.shape).join(","), { company_id: { _eq: employee.company_id } }, 1) : [];
  if (!profile?.company_name) {
    throw new LoanRequestError(422, "Ask HR to verify the employee's company assignment before generating this PDF.");
  }
  const address = [profile.company_address, profile.company_brgy, profile.company_city, profile.company_province]
    .map(part => part?.trim()).filter(Boolean).join(", ");
  return {
    filename: loan.reference + "-Rev-" + event.revision + "-Payroll-Acknowledgement.pdf",
    bytes: await renderAcknowledgement({ name: profile.company_name, address, tin: profile.company_tin }, loan, row, event),
  };
}
