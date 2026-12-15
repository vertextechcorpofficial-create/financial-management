import { executeLedgerCommand as sendLedgerCommand, checkLedgerCommandStatus as readCommandStatus, getLedgerCommandIdentity } from "./server/commands";
import { createLedgerCommandClient, type LedgerCommandResult } from "./client-idempotency";
import { toast } from "sonner";
import { invalidateLedger } from "./refresh-events";

export const executeLedgerCommand = createLedgerCommandClient(async command => {
  const result = await sendLedgerCommand(command);
  if (result.ok) invalidateLedger();
  if (result.ok && result.projection === "pending") toast.warning("Posting saved; workflow table synchronization is pending.", {
    description: result.projectionMessage ?? "Do not resubmit the financial transaction. A synchronization retry will repair the reporting tables.",
  });
  return result;
}, undefined, readCommandStatus, getLedgerCommandIdentity);
export const listPendingLedgerCommands = executeLedgerCommand.listPendingLedgerCommands;
export const subscribePendingLedgerCommands = executeLedgerCommand.subscribePendingLedgerCommands;
export const checkLedgerCommandStatus = async (commandId: string) => {
  const result = await executeLedgerCommand.checkLedgerCommandStatus(commandId);
  if (result.state === "completed") invalidateLedger();
  return result;
};
export type { PendingLedgerCommand, LedgerCommandStatus } from "./client-idempotency";

export async function submitLedger(operation: "cash" | "reverse" | "reconciliation" | "period" | "donation-document" | "trade" | "annual-review" | "issue-certificate" | "giving" | "cgt-reconcile" | "cgt-filing" | "subscribe" | "capital" | "master" | "prices", input: unknown): Promise<LedgerCommandResult> {
  return executeLedgerCommand({ operation, input });
}
