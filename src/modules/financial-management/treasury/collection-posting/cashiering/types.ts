import type { Bank, COA, CollectionSummary, Customer, Denomination, PaymentMethod, Salesman, UnpaidInvoice } from "@/modules/financial-management/treasury/collection-posting/types";

export interface CashieringState {
    isSheetOpen: boolean;
    setIsSheetOpen: (open: boolean) => void;
    isLoading: boolean;
    isLookupsLoading: boolean;
    isSheetLoading: boolean;
    isSubmitting: boolean;
    submissionError: string | null;
    listError: string | null;
    editingId: number | null;
    masterList: CollectionSummary[];
    totalElements: number;
    totalPages: number;
    currentPage: number;
    salesmen: Salesman[];
    users: CollectorOption[];
    collectorLookupError: string | null;
    banks: Bank[];
    coas: COA[];
    paymentMethods: PaymentMethod[];
    customers: Customer[];
    customerInvoices: Record<string, UnpaidInvoice[]>;
    routeInvoices: UnpaidInvoice[];

    salesmanId: string;
    setSalesmanId: (id: string) => void;

    collectedBy: string;             // 🚀 Added
    collectedByName: string;
    setCollectedBy: (id: string) => void; // 🚀 Added

    crNo: string;                    // 🚀 Added
    setCrNo: (val: string) => void;  // 🚀 Added

    collectionDate: string;
    setCollectionDate: (date: string) => void;
    remarks: string;
    setRemarks: (remarks: string) => void;
    denominations: Record<number, number>;
    handleDenomChange: (id: number, qty: string) => void;
    denominationMaster: Denomination[];
    checks: CheckDetail[];
    addCheck: () => void;
    updateCheck: (index: number, field: keyof CheckDetail, value: string) => void;
    removeCheck: (index: number) => void;
    handlePaymentMethodSelect: (index: number, methodId: string) => void;
    handleCustomerSelect: (index: number, customerId: string) => void;
    handleInvoiceSelect: (index: number, invoiceId: string) => void;
    totalCash: number;
    totalChecks: number;
    grandTotal: number;
    handleSubmit: () => Promise<void>;
    loadPouchForEdit: (id: number) => Promise<void>;
    resetForm: () => void;
    refreshList: () => Promise<void>;
    loadModalLookups: () => Promise<void>;
}

export interface CheckDetail {
    tempId: string;
    coaId: string;
    bankId: string;
    checkNo: string;
    amount: string;
    chequeDate: string;
    paymentMethodId?: string;
    customerId?: string;
    invoiceId?: string;
}

export interface CollectorOption {
    id: number | string;
    name: string;
}

export interface PaginatedCollectionResponse {
    content: CollectionSummary[];
    totalElements: number;
    totalPages: number;
    currentPage: number;
}
