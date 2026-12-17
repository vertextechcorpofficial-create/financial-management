import type { Actor, ARState } from "../types";
import { AREngine, assertIntegrity, transact } from "../domain/engine";
import { requireValue } from "../domain/money";

export interface ARRepository {
  readonly mode: "local-demo" | "server";
  load(): Promise<ARState | null>;
  commit(expectedRevision: number | null, next: ARState): Promise<void>;
}

export function decodeState(serialized: string): ARState {
  const parsed: unknown = JSON.parse(serialized);
  requireValue(
    parsed &&
      typeof parsed === "object" &&
      "version" in parsed &&
      parsed.version === 1 &&
      "revision" in parsed &&
      Number.isSafeInteger(parsed.revision),
    "Unsupported or invalid AR snapshot. Existing data has not been replaced.",
  );
  const state = parsed as ARState;
  for (const key of [
    "customers",
    "plans",
    "items",
    "subscriptions",
    "invoices",
    "drafts",
    "receipts",
    "shortages",
    "memos",
    "refunds",
    "approvals",
    "followUps",
    "journals",
    "audit",
    "eclReviews",
    "templates",
    "outbox",
  ] as const)
    requireValue(
      Array.isArray(state[key]),
      `Invalid ${key} data. Existing data has not been replaced.`,
    );
  requireValue(
    state.periods &&
      state.sequence &&
      Array.isArray(state.eclRates) &&
      state.eclRates.length === 5,
    "Incomplete AR snapshot.",
  );
  assertIntegrity(state);
  return state;
}

// Demo storage is neither an authorization boundary nor tamper-resistant accounting storage.
export class LocalDemoRepository implements ARRepository {
  readonly mode = "local-demo" as const;
  private readonly storage: Pick<Storage, "getItem" | "setItem">;
  private readonly namespace: string;
  constructor(
    storage: Pick<Storage, "getItem" | "setItem">,
    namespace = "vos.collection-and-receivables.workflow-preview.v1",
  ) {
    this.storage = storage;
    this.namespace = namespace;
  }
  async load() {
    const value = this.storage.getItem(this.namespace);
    return value === null ? null : decodeState(value);
  }
  async commit(expectedRevision: number | null, next: ARState) {
    const commitOnce = async () => {
      const current = await this.load();
      requireValue(
        (current?.revision ?? null) === expectedRevision,
        "Data changed in another tab. Reload before trying again.",
      );
      assertIntegrity(next);
      requireValue(
        expectedRevision === null || next.revision === expectedRevision + 1,
        "Invalid revision transition.",
      );
      this.storage.setItem(this.namespace, JSON.stringify(next));
    };

    if (typeof navigator !== "undefined" && navigator.locks) {
      await navigator.locks.request(this.namespace, commitOnce);
      return;
    }

    // Web Locks is unavailable on insecure LAN origins. The revision check still
    // protects normal single-tab demo use; production posting is server-side only.
    await commitOnce();
  }
}

export class MemoryRepository implements ARRepository {
  readonly mode = "local-demo" as const;
  private state: ARState | null = null;
  async load() {
    return structuredClone(this.state);
  }
  async commit(expectedRevision: number | null, next: ARState) {
    requireValue(
      (this.state?.revision ?? null) === expectedRevision,
      "Concurrent revision conflict.",
    );
    requireValue(
      expectedRevision === null || next.revision === expectedRevision + 1,
      "Invalid revision transition.",
    );
    assertIntegrity(next);
    this.state = structuredClone(next);
  }
}

export class ARService {
  readonly repository: ARRepository;
  constructor(repository: ARRepository) {
    this.repository = repository;
    requireValue(
      repository.mode === "local-demo",
      "Server execution must use authenticated server-side commands, database transactions, unique constraints and idempotency keys, not client-computed snapshots.",
    );
  }
  async initialize(initial: ARState): Promise<ARState> {
    const current = await this.repository.load();
    if (current) return current;
    try {
      await this.repository.commit(null, initial);
    } catch (error) {
      const concurrent = await this.repository.load();
      if (concurrent) return concurrent;
      throw error;
    }
    return structuredClone(initial);
  }
  async execute<T>(
    expectedRevision: number,
    actor: Actor,
    work: (engine: AREngine) => T,
  ): Promise<{ state: ARState; result: T }> {
    const current = await this.repository.load();
    requireValue(
      current && current.revision === expectedRevision,
      "Stale workspace. Reload before posting.",
    );
    const transaction = transact(current, actor, work);
    await this.repository.commit(expectedRevision, transaction.state);
    return transaction;
  }
}

// Implement on a trusted server only. This port intentionally does not accept arbitrary ledger snapshots.
export interface ProductionCommandGateway<Command> {
  execute(
    command: Command,
    options: { expectedRevision: number; idempotencyKey: string },
  ): Promise<{ revision: number; recordId: string }>;
  read(): Promise<ARState>;
}
