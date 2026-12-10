import type { UnpaidInvoice } from "@/modules/financial-management/treasury/collection-posting/types";

export interface UnpaidInvoiceSearchResponse {
    items: UnpaidInvoice[];
    hasMore: boolean;
    nextCursor: number | null;
}
