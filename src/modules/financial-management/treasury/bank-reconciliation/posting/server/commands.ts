import { directusCreate, directusItems, directusItem, directusUpdate, BankReconciliationDirectusError } from "../../server/directus";
import { positiveId } from "./state";
import { manilaNow, parseManilaTimestamp } from "../../server/time";

export type BankReconciliationCommandStatus = "RUNNING" | "SUCCEEDED" | "FAILED";

export interface BankReconciliationCommand {
  id: number;
  period_id: number;
  request_id: string;
  action: string;
  status: BankReconciliationCommandStatus;
  payload?: unknown;
  response?: unknown;
  error?: string | null;
  started_at: string;
  completed_at?: string | null;
}

interface CommandInput {
  periodId: number;
  requestId: string;
  action: string;
  payload?: unknown;
  leaseTimeoutSeconds?: number;
}

export class BankReconciliationCommandError extends Error {
  constructor(
    message: string,
    readonly status: 409 | 503
  ) {
    super(message);
    this.name = "BankReconciliationCommandError";
  }
}

function commandId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function commandPeriodId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function commandRow(row: Record<string, unknown>): BankReconciliationCommand | null {
  const id = commandId(row.id);
  const periodId = commandPeriodId(row.period_id);
  if (!id || periodId === null) return null;
  return {
    id,
    period_id: periodId,
    request_id: String(row.request_id ?? ""),
    action: String(row.action ?? ""),
    status: String(row.status ?? "RUNNING") as BankReconciliationCommandStatus,
    payload: row.payload,
    response: row.response,
    error: row.error == null ? null : String(row.error),
    started_at: String(row.started_at ?? ""),
    completed_at: row.completed_at == null ? null : String(row.completed_at)
  };
}

async function findByRequestId(requestId: string): Promise<BankReconciliationCommand | null> {
  const rows = await directusItems<Record<string, unknown>>("bank_reconciliation_commands", {
    "filter[request_id][_eq]": requestId,
    limit: "1"
  });
  return rows[0] ? commandRow(rows[0]) : null;
}

export async function findCommand(requestId: string): Promise<BankReconciliationCommand | null> {
  return findByRequestId(requestId);
}

export async function createCommand(input: {
  periodId: number;
  requestId: string;
  action: string;
  payload?: unknown;
}): Promise<BankReconciliationCommand> {
  const command = commandRow(await directusCreate<Record<string, unknown>>("bank_reconciliation_commands", {
    period_id: input.periodId,
    request_id: input.requestId,
    action: input.action,
    status: "RUNNING",
    payload: input.payload ?? null,
    response: null,
    error: null,
    started_at: manilaNow(),
    completed_at: null
  }));
  if (!command) {
    throw new BankReconciliationDirectusError("Directus did not return the command record.", 503, "bank_reconciliation_commands");
  }
  return command;
}

async function releasePeriod(periodId: number, commandIdValue: number) {
  await directusUpdate("bank_reconciliation_periods", {
    id: { _eq: periodId },
    active_command_id: { _eq: commandIdValue }
  }, {
    active_command_id: null,
    active_command_at: null
  });
}

export async function finishCommand(
  command: BankReconciliationCommand,
  status: Exclude<BankReconciliationCommandStatus, "RUNNING">,
  response?: unknown,
  error?: string
) {
  await directusUpdate(
    "bank_reconciliation_commands",
    { id: { _eq: command.id } },
    {
      status,
      response: response ?? null,
      error: error ?? null,
      completed_at: manilaNow()
    }
  );
  await releasePeriod(command.period_id, command.id).catch(() => undefined);
}

async function ensureLeaseAvailable(periodId: number, timeoutSeconds: number) {
  const period = await directusItem<{ active_command_id?: unknown }>("bank_reconciliation_periods", periodId, {
    fields: "id,active_command_id"
  });
  const activeId = positiveId(period?.active_command_id);
  if (!activeId) return;
  const row = await directusItem<Record<string, unknown>>("bank_reconciliation_commands", activeId, {
    fields: "id,period_id,request_id,action,status,payload,response,error,started_at,completed_at"
  });
  const active = row ? commandRow(row) : null;
  if (active && active.status === "RUNNING") {
    const startedAt = parseManilaTimestamp(active.started_at);
    const ageSeconds = Number.isFinite(startedAt) ? (Date.now() - startedAt) / 1000 : 0;
    if (ageSeconds < timeoutSeconds) {
      throw new BankReconciliationCommandError("Another Bank Reconciliation operation is in progress for this period.", 409);
    }
    await finishCommand(active, "FAILED", null, "The previous Bank Reconciliation attempt timed out.").catch(() => undefined);
    return;
  }
  await releasePeriod(periodId, activeId).catch(() => undefined);
}

export async function acquireCommandLease(input: CommandInput): Promise<{
  command: BankReconciliationCommand;
  replay: boolean;
}> {
  const timeoutSeconds = input.leaseTimeoutSeconds ?? 120;
  const existing = await findByRequestId(input.requestId);
  if (existing) {
    if (existing.status === "SUCCEEDED") return { command: existing, replay: true };
    if (existing.status === "RUNNING") {
      const startedAt = parseManilaTimestamp(existing.started_at);
      const ageSeconds = Number.isFinite(startedAt) ? (Date.now() - startedAt) / 1000 : 0;
      if (ageSeconds < timeoutSeconds) {
        throw new BankReconciliationCommandError("A Bank Reconciliation operation is already running for this request.", 409);
      }
      await ensureLeaseAvailable(input.periodId, timeoutSeconds);
      const startedAtValue = manilaNow();
      const reset = await directusUpdate(
        "bank_reconciliation_commands",
        { id: { _eq: existing.id } },
        {
          status: "RUNNING",
          payload: input.payload ?? existing.payload ?? null,
          response: null,
          error: null,
          started_at: startedAtValue,
          completed_at: null
        }
      );
      if (reset.length === 0) {
        throw new BankReconciliationCommandError("The previous Bank Reconciliation attempt is still running. Retry shortly.", 409);
      }
      let leased: Record<string, unknown>[];
      try {
        leased = await leasePeriod(input.periodId, existing.id);
      } catch (error) {
        await finishCommand(existing, "FAILED", null, "Unable to acquire the period lease.").catch(() => undefined);
        throw error;
      }
      if (leased.length === 0) {
        await finishCommand(existing, "FAILED", null, "Another Bank Reconciliation operation holds the period lease.");
        throw new BankReconciliationCommandError("Another Bank Reconciliation operation is in progress for this period.", 409);
      }
      return {
        command: { ...existing, status: "RUNNING", started_at: startedAtValue, completed_at: null, error: null, response: null },
        replay: false
      };
    }
    throw new BankReconciliationCommandError(
      existing.error || "The previous Bank Reconciliation operation failed. Retry with a new request.",
      409
    );
  }

  await ensureLeaseAvailable(input.periodId, timeoutSeconds);
  const command = commandRow(await directusCreate<Record<string, unknown>>("bank_reconciliation_commands", {
    period_id: input.periodId,
    request_id: input.requestId,
    action: input.action,
    status: "RUNNING",
    payload: input.payload ?? null,
    response: null,
    error: null,
    started_at: manilaNow(),
    completed_at: null
  }));
  if (!command) {
    throw new BankReconciliationDirectusError("Directus did not return the command record.", 503, "bank_reconciliation_commands");
  }

  let leased: Record<string, unknown>[];
  try {
    leased = await leasePeriod(input.periodId, command.id);
  } catch (error) {
    await finishCommand(
      command,
      "FAILED",
      null,
      error instanceof Error ? error.message : "Unable to acquire the period lease."
    ).catch(() => undefined);
    throw error;
  }
  if (leased.length === 0) {
    await finishCommand(command, "FAILED", null, "Another Bank Reconciliation operation holds the period lease.");
    throw new BankReconciliationCommandError("Another Bank Reconciliation operation is in progress for this period.", 409);
  }
  return { command, replay: false };
}

async function leasePeriod(periodId: number, commandId: number): Promise<Record<string, unknown>[]> {
  return directusUpdate(
    "bank_reconciliation_periods",
    {
      id: { _eq: periodId },
      active_command_id: { _null: true }
    },
    {
      active_command_id: commandId,
      active_command_at: manilaNow()
    }
  );
}

export async function withCommandLease<T>(
  input: CommandInput,
  run: (command: BankReconciliationCommand) => Promise<T>
): Promise<T> {
  const { command, replay } = await acquireCommandLease(input);
  if (replay) return command.response as T;
  try {
    const result = await run(command);
    await finishCommand(command, "SUCCEEDED", result);
    return result;
  } catch (error) {
    await finishCommand(command, "FAILED", null, error instanceof Error ? error.message : "Bank Reconciliation command failed.");
    throw error;
  }
}
