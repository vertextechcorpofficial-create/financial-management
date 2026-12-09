"use client";

// --- AUTH & USER ---
export interface CurrentUser {
    id: string;
    name: string;
    email: string;
}

// 🚀 NEW: Simplified UserDto for the UI
export interface UserDto {
    id: number | string;
    firstName: string;
    lastName: string;
    email?: string;
    position?: string;
    department?: number;
    name?: string; // Optional: Combines first & last for easy dropdown rendering
}

// --- MASTER DATA ---
export interface Bank {
    id: number;
    bankName: string;
}

export interface COA {
    id?: number;
    coaId?: number;
    glCode: string;
    accountTitle: string;
    isPayment?: boolean | number;
    isPaymentDuplicate?: boolean;
}

export interface Salesman {
    id: number | string;
    salesmanCode: string;
    salesmanName: string;
}

export interface Denomination {
    id: number;
    amount: number; // Face value (1000, 500, etc.)
}

export interface PaymentMethod {
    methodId: number | string;
    methodName: string;
    coaId?: number | string;
}

export interface Customer {
    id: number | string;
    customerCode?: string;
    code?: string;
    customerName?: string;
    name?: string;
}

// --- CASHIERING / POUCH MODULE ---
export interface CollectionSummary {
    id: number;
    docNo: string;
    date: string;
    encodedDate: string;
    collectedBy: string;
    salesmanCode: string;
    salesmanName: string;
    amount: number;
    appliedAmount: number;
    status: string;
}

export interface CashBucketDto {
    amount?: number;
    paymentMethod?: string;
    balanceTypeId?: number;
    referenceNo?: string;
    bankName?: string;
    checkNo?: string;
    checkDate?: string;
    tempId?: string;
}

export interface CashieringRequestDto {
    id?: number;
    salesmanId: number | string;
    collectedBy?: number | string; // 🚀 Added
    crNo?: string;                 // 🚀 Added
    collectionDate: string;
    remarks: string;
    cashBuckets: CashBucketDto[];
    allocations: SettlementAllocation[];
}

// --- AR SETTLEMENT & FORENSICS ---
export interface PaymentHistory {
    date: string;
    type: string;
    reference: string;
    amount: number;
}

export interface UnpaidInvoice {
    id: number;
    invoiceId?: number; // Added for backwards compatibility in UI
    invoiceNo: string;
    customerCode?: string;
    customerName: string;
    transactionDate: string;
    dueDate: string;
    agingDays: number;

    // FORENSIC TOTALS
    originalAmount: number;
    totalPayments: number;
    totalMemos: number;
    totalReturns: number;
    remainingBalance: number;
    maxSettleableAmount?: number;

    // AUDIT TRAIL
    history?: PaymentHistory[];

    matchSource?: "invoice" | "customer" | "collection_check";
    matchedCheckNo?: string;
    matchedCheckAmount?: number;
    matchedCollectionDetailId?: number;
    matchedCollectionCustomerName?: string;
}

export interface SettlementAllocation {
    invoiceId: number;
    invoiceNo: string;
    customerCode?: string;
    customerName: string;
    transactionDate: string;
    dueDate: string;
    agingDays: number;

    // FORENSIC DATA
    originalAmount: number;
    totalPayments: number;
    totalMemos: number;
    totalReturns: number;
    remainingBalance: number;
    maxSettleableAmount?: number;

    // HISTORY POPUP
    history?: PaymentHistory[];

    // CURRENT SESSION DATA
    amountApplied: number;
    allocationType: string;
    paymentMethodName?: string;
    sourceTempId: string;
}

// --- STATE & PAYLOADS ---
export interface NewAdjustmentDto {
    findingId?: number;
    amount: number;
    balanceTypeId: number;
    remarks: string;
    invoiceId: number | null;
    tempId: string;
}

export interface NewEwtDto {
    amount: number;
    referenceNo: string;
    tempId: string;
}

export interface SettlementPayload {
    newAdjustments: NewAdjustmentDto[];
    newEwts: NewEwtDto[];
    allocations: SettlementAllocation[];
}
