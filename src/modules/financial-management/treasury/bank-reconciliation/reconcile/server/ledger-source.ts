import { getLedgerSource as getDirectusLedgerSource } from "./gl-feed";
import { BankReconciliationDirectusError } from "../../server/directus";
import { BankReconciliationRequestError } from "../../server/errors";

export async function getLedgerSource(
  periodId: number,
  lineId: number,
  closureId: number | null,
  signal?: AbortSignal
): Promise<unknown> {
  try {
    return await getDirectusLedgerSource(periodId, lineId, closureId, signal);
  } catch (error) {
    if (error instanceof BankReconciliationDirectusError) {
      throw new BankReconciliationRequestError(
        error.status >= 500 ? 503 : error.status,
        error.message || "Unable to load the ledger source."
      );
    }
    throw error;
  }
}
