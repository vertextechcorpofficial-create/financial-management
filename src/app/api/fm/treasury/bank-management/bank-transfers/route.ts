import { NextRequest, NextResponse } from "next/server";
import {
  asBoolean,
  asNumber,
  asString,
  directusFetch,
  DirectusList,
  isFieldAccessError,
  jsonError,
} from "./_utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type BankAccountRow = {
  bank_id?: unknown;
  bank_name?: unknown;
  account_number?: unknown;
  branch?: unknown;
  is_active?: unknown;
  opening_balance?: unknown;
};

type BankTransferRow = {
  transfer_id?: unknown;
  transfer_no?: unknown;
  reference_number?: unknown;
  transaction_type?: unknown;
  transfer_date?: unknown;
  source_bank_id?: unknown;
  destination_bank_id?: unknown;
  amount?: unknown;
  transfer_fee?: unknown;
  status?: unknown;
  prepared_by?: unknown;
  date_prepared?: unknown;
  remarks?: unknown;
};

type PaymentMethodRow = {
  method_id?: unknown;
  method_name?: unknown;
  isActive?: unknown;
};

type BankDepositRow = {
  total_cash?: unknown;
  total_checks?: unknown;
  status?: unknown;
};

type DisbursementPaymentRow = {
  disbursement_id?: unknown;
  amount?: unknown;
};

type DisbursementRow = {
  id?: unknown;
  status?: unknown;
};

const transferFields = [
  "transfer_id",
  "transfer_no",
  "reference_number",
  "transaction_type",
  "transfer_date",
  "source_bank_id",
  "destination_bank_id",
  "amount",
  "transfer_fee",
  "status",
  "prepared_by",
  "date_prepared",
  "remarks",
];

const bankFields = [
  "bank_id",
  "bank_name",
  "account_number",
  "branch",
  "is_active",
  "opening_balance",
];
const bankFieldsWithoutStatus = [
  "bank_id",
  "bank_name",
  "account_number",
  "branch",
  "opening_balance",
];
const paymentMethodFields = ["method_id", "method_name", "isActive"];
const paymentMethodFieldsWithoutStatus = ["method_id", "method_name"];

function normalizePage(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 1;
}

function normalizePageSize(value: unknown) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 10;
  return Math.min(100, Math.floor(parsed));
}

function normalizeBank(row: BankAccountRow) {
  const accountNumber = asString(row.account_number);
  const branch = asString(row.branch);
  const bankName = asString(row.bank_name);

  return {
    bankId: asNumber(row.bank_id) ?? 0,
    bankName,
    accountNumber,
    branch,
    label: [bankName, accountNumber, branch].filter(Boolean).join(" - "),
    isActive: row.is_active === undefined ? true : asBoolean(row.is_active),
    openingBalance: asNumber(row.opening_balance) ?? 0,
  };
}

function normalizePaymentMethod(row: PaymentMethodRow) {
  return {
    methodId: asNumber(row.method_id) ?? 0,
    methodName: asString(row.method_name),
    isActive: row.isActive === undefined ? true : asBoolean(row.isActive),
  };
}

function normalizeTransfer(
  row: BankTransferRow,
  bankMap: Map<number, ReturnType<typeof normalizeBank>>,
  paymentMethodMap: Map<number, ReturnType<typeof normalizePaymentMethod>>,
) {
  const amount = asNumber(row.amount) ?? 0;
  const transferFee = asNumber(row.transfer_fee) ?? 0;
  const sourceBankId = asNumber(row.source_bank_id) ?? 0;
  const destinationBankId = asNumber(row.destination_bank_id) ?? 0;
  const transactionTypeId = asNumber(row.transaction_type) ?? 0;
  const sourceBank = bankMap.get(sourceBankId);
  const destinationBank = bankMap.get(destinationBankId);
  const transactionType = paymentMethodMap.get(transactionTypeId);

  return {
    transferId: asNumber(row.transfer_id) ?? 0,
    transferNo: asString(row.transfer_no),
    referenceNumber: asString(row.reference_number),
    transactionTypeId,
    transactionTypeName: transactionTypeId
      ? transactionType?.methodName || `Method #${transactionTypeId}`
      : "",
    transferDate: asString(row.transfer_date),
    sourceBankId,
    sourceBankName: sourceBank?.bankName || `Bank #${sourceBankId}`,
    sourceBankAccountNumber: sourceBank?.accountNumber || "",
    sourceBankLabel: sourceBank?.label || `Bank #${sourceBankId}`,
    destinationBankId,
    destinationBankName: destinationBank?.bankName || `Bank #${destinationBankId}`,
    destinationBankLabel: destinationBank?.label || `Bank #${destinationBankId}`,
    amount,
    transferFee,
    totalOutflow: Math.round((amount + transferFee) * 100) / 100,
    status: asString(row.status) || "PREPARED",
    preparedBy: asNumber(row.prepared_by),
    datePrepared: asString(row.date_prepared),
    remarks: asString(row.remarks),
  };
}

function buildTransferParams(searchParams: URLSearchParams) {
  const page = normalizePage(searchParams.get("page"));
  const pageSize = normalizePageSize(
    searchParams.get("page_size") ?? searchParams.get("pageSize"),
  );
  const search = asString(searchParams.get("q") ?? searchParams.get("search"));
  const status = asString(searchParams.get("status"));
  const transactionTypeId = asNumber(
    searchParams.get("transaction_type") ?? searchParams.get("payment_method_id"),
  );
  const sourceBankId = asNumber(searchParams.get("source_bank_id"));
  const destinationBankId = asNumber(searchParams.get("destination_bank_id"));
  const startDate = asString(searchParams.get("start_date"));
  const endDate = asString(searchParams.get("end_date"));
  const params = new URLSearchParams();
  const offset = (page - 1) * pageSize;
  let filterIndex = 0;

  params.set("limit", String(pageSize));
  params.set("offset", String(offset));
  params.set("meta", "filter_count");
  params.set("sort", "-date_prepared,-transfer_id");
  params.set("fields", transferFields.join(","));

  if (status && status !== "ALL") {
    params.set(`filter[_and][${filterIndex}][status][_eq]`, status);
    filterIndex += 1;
  }

  if (transactionTypeId) {
    params.set(
      `filter[_and][${filterIndex}][transaction_type][_eq]`,
      String(transactionTypeId),
    );
    filterIndex += 1;
  }

  if (sourceBankId) {
    params.set(
      `filter[_and][${filterIndex}][source_bank_id][_eq]`,
      String(sourceBankId),
    );
    filterIndex += 1;
  }

  if (destinationBankId) {
    params.set(
      `filter[_and][${filterIndex}][destination_bank_id][_eq]`,
      String(destinationBankId),
    );
    filterIndex += 1;
  }

  if (startDate) {
    params.set(`filter[_and][${filterIndex}][transfer_date][_gte]`, startDate);
    filterIndex += 1;
  }

  if (endDate) {
    params.set(`filter[_and][${filterIndex}][transfer_date][_lte]`, endDate);
    filterIndex += 1;
  }

  if (search) {
    params.set(
      `filter[_and][${filterIndex}][_or][0][transfer_no][_contains]`,
      search,
    );
    params.set(
      `filter[_and][${filterIndex}][_or][1][reference_number][_contains]`,
      search,
    );
    params.set(
      `filter[_and][${filterIndex}][_or][2][remarks][_contains]`,
      search,
    );
  }

  return { page, pageSize, search, status, transactionTypeId, params };
}

function bankParams(includeActiveFilter: boolean) {
  const params = new URLSearchParams();
  params.set("limit", "-1");
  params.set("sort", "bank_name");
  params.set("fields", (includeActiveFilter ? bankFields : bankFieldsWithoutStatus).join(","));
  if (includeActiveFilter) params.set("filter[is_active][_eq]", "1");
  return params;
}

function paymentMethodParams(includeActiveFilter: boolean) {
  const params = new URLSearchParams();
  params.set("limit", "-1");
  params.set("sort", "method_id");
  params.set(
    "fields",
    (includeActiveFilter ? paymentMethodFields : paymentMethodFieldsWithoutStatus).join(","),
  );
  if (includeActiveFilter) params.set("filter[isActive][_eq]", "1");
  return params;
}

async function getActiveBanks() {
  try {
    const res = await directusFetch<DirectusList<BankAccountRow>>(
      `/items/bank_accounts?${bankParams(true).toString()}`,
    );
    return (res.data ?? [])
      .map(normalizeBank)
      .filter((bank) => bank.bankId > 0 && bank.isActive);
  } catch (error) {
    if (!isFieldAccessError(error, "is_active")) throw error;

    const res = await directusFetch<DirectusList<BankAccountRow>>(
      `/items/bank_accounts?${bankParams(false).toString()}`,
    );
    return (res.data ?? []).map(normalizeBank).filter((bank) => bank.bankId > 0);
  }
}

async function getActivePaymentMethods() {
  try {
    const res = await directusFetch<DirectusList<PaymentMethodRow>>(
      `/items/payment_methods?${paymentMethodParams(true).toString()}`,
    );
    return (res.data ?? [])
      .map(normalizePaymentMethod)
      .filter((method) => method.methodId > 0 && method.isActive);
  } catch (error) {
    if (!isFieldAccessError(error, "isActive")) throw error;

    const res = await directusFetch<DirectusList<PaymentMethodRow>>(
      `/items/payment_methods?${paymentMethodParams(false).toString()}`,
    );
    return (res.data ?? [])
      .map(normalizePaymentMethod)
      .filter((method) => method.methodId > 0);
  }
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

async function getDepositRows(bankId: number) {
  const params = new URLSearchParams();
  params.set("limit", "-1");
  params.set("fields", "total_cash,total_checks,status");
  params.set("filter[_and][0][target_bank_id][_eq]", String(bankId));
  params.set("filter[_and][1][status][_eq]", "CLEARED");

  const res = await directusFetch<DirectusList<BankDepositRow>>(
    `/items/bank_deposit?${params.toString()}`,
  );
  return res.data ?? [];
}

async function getCompletedTransferRows(bankId: number) {
  const params = new URLSearchParams();
  params.set("limit", "-1");
  params.set(
    "fields",
    "source_bank_id,destination_bank_id,amount,transfer_fee",
  );
  params.set("filter[_and][0][status][_eq]", "COMPLETED");
  params.set("filter[_and][1][_or][0][source_bank_id][_eq]", String(bankId));
  params.set(
    "filter[_and][1][_or][1][destination_bank_id][_eq]",
    String(bankId),
  );

  const res = await directusFetch<DirectusList<BankTransferRow>>(
    `/items/bank_transfers?${params.toString()}`,
  );
  return res.data ?? [];
}

async function getDisbursementRows(bankId: number) {
  const params = new URLSearchParams();
  params.set("limit", "-1");
  params.set("fields", "amount,disbursement_id");
  params.set("filter[bank_id][_eq]", String(bankId));

  const res = await directusFetch<DirectusList<DisbursementPaymentRow>>(
    `/items/disbursement_payments?${params.toString()}`,
  );
  return filterReleasedDisbursementPayments(res.data ?? []);
}

function isReleasedDisbursement(row: DisbursementRow) {
  return asString(row.status).toUpperCase() === "RELEASED";
}

async function getReleasedDisbursementIds(disbursementIds: number[]) {
  const uniqueIds = Array.from(new Set(disbursementIds)).filter(Boolean);
  if (uniqueIds.length === 0) return new Set<number>();

  const releasedIds = new Set<number>();

  for (let index = 0; index < uniqueIds.length; index += 500) {
    const chunk = uniqueIds.slice(index, index + 500);
    const params = new URLSearchParams();
    params.set("limit", "-1");
    params.set("fields", "id,status");
    params.set("filter[id][_in]", chunk.join(","));

    const res = await directusFetch<DirectusList<DisbursementRow>>(
      `/items/disbursement?${params.toString()}`,
    );

    (res.data ?? [])
      .filter(isReleasedDisbursement)
      .map((row) => asNumber(row.id) ?? 0)
      .filter(Boolean)
      .forEach((id) => releasedIds.add(id));
  }

  return releasedIds;
}

async function filterReleasedDisbursementPayments(
  payments: DisbursementPaymentRow[],
) {
  const releasedIds = await getReleasedDisbursementIds(
    payments.map((payment) => asNumber(payment.disbursement_id) ?? 0),
  );

  return payments.filter((payment) =>
    releasedIds.has(asNumber(payment.disbursement_id) ?? 0),
  );
}

async function getCurrentBankBalance(
  bank: ReturnType<typeof normalizeBank>,
) {
  const [deposits, transfers, disbursements] = await Promise.all([
    getDepositRows(bank.bankId),
    getCompletedTransferRows(bank.bankId),
    getDisbursementRows(bank.bankId),
  ]);
  const depositCredits = deposits.reduce(
    (total, row) =>
      total + (asNumber(row.total_cash) ?? 0) + (asNumber(row.total_checks) ?? 0),
    0,
  );
  const transferNet = transfers.reduce((total, row) => {
    const amount = asNumber(row.amount) ?? 0;
    const transferFee = asNumber(row.transfer_fee) ?? 0;
    const sourceBankId = asNumber(row.source_bank_id) ?? 0;
    const destinationBankId = asNumber(row.destination_bank_id) ?? 0;

    if (sourceBankId === bank.bankId) return total - amount - transferFee;
    if (destinationBankId === bank.bankId) return total + amount;
    return total;
  }, 0);
  const disbursementDebits = disbursements.reduce(
    (total, row) => total + (asNumber(row.amount) ?? 0),
    0,
  );

  return roundMoney(
    bank.openingBalance + depositCredits + transferNet - disbursementDebits,
  );
}

async function addCurrentBalances(
  banks: Array<ReturnType<typeof normalizeBank>>,
) {
  return Promise.all(
    banks.map(async (bank) => ({
      ...bank,
      currentBalance: await getCurrentBankBalance(bank),
    })),
  );
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const query = buildTransferParams(searchParams);
    const [banksWithoutBalances, paymentMethods, transfersRes] = await Promise.all([
      getActiveBanks(),
      getActivePaymentMethods(),
      directusFetch<DirectusList<BankTransferRow>>(
        `/items/bank_transfers?${query.params.toString()}`,
      ),
    ]);
    const banks = await addCurrentBalances(banksWithoutBalances);
    const bankMap = new Map(banks.map((bank) => [bank.bankId, bank]));
    const paymentMethodMap = new Map(
      paymentMethods.map((method) => [method.methodId, method]),
    );
    const total = asNumber(transfersRes.meta?.filter_count) ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / query.pageSize));

    return NextResponse.json({
      transfers: (transfersRes.data ?? [])
        .map((row) => normalizeTransfer(row, bankMap, paymentMethodMap))
        .filter((transfer) => transfer.transferId > 0),
      banks,
      paymentMethods,
      pagination: {
        page: Math.min(query.page, totalPages),
        pageSize: query.pageSize,
        total,
        totalPages,
        search: query.search,
        status: query.status || "ALL",
        transactionTypeId: query.transactionTypeId,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Retired: legacy Bank Management can no longer create transfers. */
export async function POST() {
  return NextResponse.json(
    {
      error:
        "Bank Transfer processing has been retired. Use Bank Management V2 Cash & Bank Transactions for fund transfers.",
    },
    { status: 410 },
  );
}
