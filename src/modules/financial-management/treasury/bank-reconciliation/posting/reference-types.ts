import type { BankReconciliationWorkspaceKey } from "../workspaces";

export type BankReconciliationContext = {
  actor: { id: number; name: string; email: string };
  workspaces: { key: BankReconciliationWorkspaceKey; title: string; path: string }[];
  canOnboard: boolean;
};

export type CompanyReference = { id: number; code: string; name: string };
export type BankAccountReference = {
  id: number;
  bankName: string;
  branch: string;
  accountNumber: string | null;
  openingBalance: string | null;
  currency: string;
  status: string;
  isActive: boolean;
  companyId?: number | null;
};
export type BankBranchReference = Pick<BankAccountReference, "bankName" | "branch">;
export type AccountReference = {
  id: number;
  code: string;
  name: string;
  status: string;
  classification: string;
};
export type DepartmentReference = { id: number; code: string; name: string; divisionId: number | null };
export type BankReconciliationReferences = {
  companies: CompanyReference;
  "bank-accounts": BankAccountReference;
  accounts: AccountReference;
  departments: DepartmentReference;
};
export type BankReconciliationReferenceResource = keyof BankReconciliationReferences;
export type BankReconciliationReferencePage<T> = { items: T[]; total: number; page: number; pageSize: number };
export type MemoOffsetSide = "DEBIT" | "CREDIT";
export type BankReconciliationReferenceQuery = { search?: string; page?: number; pageSize?: number; companyId?: number; bankName?: string; branch?: string; normalSide?: MemoOffsetSide; bankMemo?: MemoOffsetSide; excludeAccountId?: number };
