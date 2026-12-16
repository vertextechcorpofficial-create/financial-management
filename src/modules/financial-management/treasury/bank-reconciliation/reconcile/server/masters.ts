import { directusCreate, directusItems } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";
import { positiveId, text } from "./state";
import { manilaNow } from "../../server/time";

type RawRow = Record<string, unknown>;

function fieldError(field: string, message: string) {
  return new BankReconciliationRequestError(400, message, { [field]: message });
}

function required(value: unknown, field: string, max: number): string {
  const raw = text(value);
  if (!raw) throw fieldError(field, `Enter the ${field}.`);
  if (raw.length > max) throw fieldError(field, `Use at most ${max} characters.`);
  return raw;
}

function optional(value: unknown, field: string, max: number): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (raw.length > max) throw fieldError(field, `Use at most ${max} characters.`);
  return raw;
}

export async function createAccountMaster(
  draft: RawRow,
  actorId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  if (!draft || typeof draft !== "object") throw new BankReconciliationRequestError(400, "Enter the GL account details.");
  const code = required(draft.code, "code", 255);
  const name = required(draft.name, "name", 255);
  const description = optional(draft.description, "description", 1000);
  const bsisId = positiveId(draft.bsisId);
  const accountTypeId = positiveId(draft.accountTypeId);
  const balanceTypeId = positiveId(draft.balanceTypeId);
  if (bsisId === null) throw fieldError("bsisId", "Choose an existing classification.");
  if (accountTypeId === null) throw fieldError("accountTypeId", "Choose an existing classification.");
  if (balanceTypeId === null) throw fieldError("balanceTypeId", "Choose an existing classification.");

  const [bsis, accountTypes, balanceTypes] = await Promise.all([
    directusItems<RawRow>("bsis_types", {
      "filter[id][_eq]": String(bsisId),
      fields: "id,bsis_code",
      limit: "1"
    }, { signal }),
    directusItems<RawRow>("account_types", {
      "filter[id][_eq]": String(accountTypeId),
      fields: "id,account_name",
      limit: "1"
    }, { signal }),
    directusItems<RawRow>("balance_type", {
      "filter[id][_eq]": String(balanceTypeId),
      fields: "id",
      limit: "1"
    }, { signal })
  ]);
  if (!bsis[0]) throw fieldError("bsisId", "Choose an existing classification.");
  if (!accountTypes[0]) throw fieldError("accountTypeId", "Choose an existing classification.");
  if (!balanceTypes[0]) throw fieldError("balanceTypeId", "Choose an existing classification.");

  const duplicate = await directusItems<RawRow>("chart_of_accounts", {
    "filter[gl_code][_eq]": code,
    fields: "coa_id",
    limit: "1"
  }, { signal });
  if (duplicate[0]) throw new BankReconciliationRequestError(409, "A GL account with this code already exists.", { code: "A GL account with this code already exists." });

  const created = await directusCreate<RawRow>("chart_of_accounts", {
    gl_code: code,
    account_title: name,
    description,
    bsis_code: bsisId,
    account_type: accountTypeId,
    balance_type: balanceTypeId,
    added_by: actorId,
    status: "pending",
    isPayment: 0,
    is_payment: 0
  }, { signal });
  const id = positiveId(created.coa_id);
  if (id === null) throw new BankReconciliationRequestError(503, "Directus did not return the created GL account.");
  const result = {
    id,
    code,
    name,
    status: "pending",
    classification: `${text(bsis[0].bsis_code)} / ${text(accountTypes[0].account_name)}`
  };
  await directusCreate("bank_reconciliation_audit_events", {
    period_id: null,
    bank_id: null,
    actor_id: actorId,
    action: "ACCOUNT_CREATED",
    occurred_at: manilaNow(),
    before_data: null,
    after_data: result
  }, { signal });
  return result;
}

export async function createCompanyMaster(
  draft: RawRow,
  actorId: number,
  signal?: AbortSignal
): Promise<RawRow> {
  if (!draft || typeof draft !== "object") throw new BankReconciliationRequestError(400, "Enter the company details.");
  const code = required(draft.code, "code", 255);
  const name = required(draft.name, "name", 255);
  const duplicate = await directusItems<RawRow>("company_list", {
    "filter[_or][0][company_code][_eq]": code,
    "filter[_or][1][company_name][_eq]": name,
    fields: "company_id",
    limit: "1"
  }, { signal });
  if (duplicate[0]) {
    throw new BankReconciliationRequestError(400, "A company with this code or name already exists.", { code: "A company with this code or name already exists." });
  }
  const created = await directusCreate<RawRow>("company_list", {
    company_code: code,
    company_name: name,
    status: "ACTIVE",
    is_deleted: 0
  }, { signal });
  const id = positiveId(created.company_id);
  if (id === null) throw new BankReconciliationRequestError(503, "Directus did not return the created company.");
  const result = { id, code, name };
  await directusCreate("bank_reconciliation_audit_events", {
    period_id: null,
    bank_id: null,
    actor_id: actorId,
    action: "COMPANY_CREATED",
    occurred_at: manilaNow(),
    before_data: null,
    after_data: result
  }, { signal });
  return result;
}
