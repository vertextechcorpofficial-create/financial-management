import { proxySpring } from "@/app/api/fm/financial-statements/adjusting-journal-entries/_spring";
import { BankReconciliationRequestError } from "./errors";

const ROOT = "/api/v1/treasury/bank-reconciliation";

export async function getLedgerSource(
  periodId: number,
  lineId: number,
  closureId: number | null,
  signal?: AbortSignal
): Promise<unknown> {
  const query = new URLSearchParams({ lineId: String(lineId) });
  if (closureId !== null) query.set("closureId", String(closureId));
  const response = await proxySpring(
    `${ROOT}/periods/${periodId}/ledger/feed/source?${query}`,
    { cache: "no-store", signal },
    undefined,
    60000
  );
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string } | null;
    throw new BankReconciliationRequestError(
      response.status >= 500 ? 503 : response.status,
      body?.message || "Unable to load the ledger source."
    );
  }
  return response.json();
}
