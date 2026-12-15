import "server-only";

import { cooperativeDirectus, CooperativeDirectusError } from "../../../server/directus";
import { cooperativeAuditEvent } from "../../../server/audit";
import { CooperativeDocumentError } from "../../../shared/documents/server/document-input";
import { privateCooperativeFolder } from "../../../shared/documents/server/document-storage";
import { loanDigest, writeLoanCommand, type LoanActor } from "./loan-commands";
import { LoanError, readLoanForChange } from "./loans";
import { todayManila } from "../../members/server/member-read";
import { isActive, readDocumentTypes } from "../../policies/server/policies";

/**
 * A loan saved as DRAFT is waiting only on its mandatory documents, so the upload
 * that completes them submits it. Re-read the loan instead of trusting the batch:
 * the live document set decides, and a loan already past DRAFT is never touched.
 */
async function submitDraftWhenComplete(id: number, actor: LoanActor) {
  const view = await readLoanForChange(id, todayManila(), true);
  if (view.loan.status !== "DRAFT" || view.loan.documents.blocks.length > 0) return;
  const command = {
    loanId: id, type: "LOAN_SUBMITTED",
    key: "submit:" + view.revision, hash: loanDigest([id, actor.actorId, view.revision]),
  };
  await writeLoanCommand(command, view.revision, actor, async now => {
    const audit = cooperativeAuditEvent(actor, {
      subject: { type: "LOAN", id }, action: "LOAN_SUBMITTED",
      before: { status: "DRAFT" }, after: { status: "PENDING" },
    }, now);
    return {
      result: { id, status: "PENDING" as const },
      changes: { status: "PENDING", last_event_id: { ...audit, actor_name: actor.actorName } },
    };
  });
}

export function loanDocumentScope(id: number, workspace: "loans" | "approvals" = "loans") {
  return {
    workspace,
    async loadOwner(_actor: number, operation: "read" | "upload" | "remove") {
      if (!Number.isSafeInteger(id) || id < 1 || (workspace === "approvals" && operation !== "read")) return null;
      try {
        const response = await cooperativeDirectus("/items/cooperative_loans/" + id + "?fields=id,revision");
        const result = await response.json() as { data?: { id: number; revision: number } };
        return result.data?.id === id ? { type: "LOAN" as const, id, revision: result.data.revision } : null;
      } catch (error) {
        if (error instanceof CooperativeDirectusError && error.status === 404) return null;
        throw error;
      }
    },
    async writeMetadata(
      owner: { id: number; revision?: number }, actor: LoanActor,
      change: { create: Record<string, unknown>[] } | { update: Record<string, unknown>[] },
    ) {
      if (workspace !== "loans" || owner.id !== id || owner.revision === undefined) {
        throw new CooperativeDocumentError(403, "Your access to this loan changed.");
      }
      const upload = "create" in change;
      const first = upload ? change.create[0] : change.update[0];
      const type = upload ? "LOAN_DOCUMENTS_UPLOADED" : "LOAN_DOCUMENT_REMOVED";
      const key = String(upload ? first.batch_key : first.id);
      const hash = loanDigest([id, actor.actorId, key, upload ? first.request_hash : first.removal_reason]);
      try {
        const result = await writeLoanCommand({ loanId: id, type, key, hash }, owner.revision, actor, async () => ({
          changes: { loan_documents: upload ? change : { update: change.update.map(row => ({ ...row, loan_id: id })) } },
          result: { id },
        }));
        if (upload && result.duplicate) throw new CooperativeDocumentError(409, "This upload already completed.");
      } catch (error) {
        if (error instanceof LoanError) throw new CooperativeDocumentError(error.status, error.message);
        throw error;
      }
      // The documents are filed either way; a failed submission is retried by the next upload.
      if (upload) await submitDraftWhenComplete(id, actor).catch(() => undefined);
    },
  };
}

export async function loanDocumentOptions() {
  const [folder, types] = await Promise.allSettled([privateCooperativeFolder(), readDocumentTypes()]);
  return {
    storageReady: folder.status === "fulfilled",
    uploadTypes: types.status === "fulfilled"
      ? types.value.filter(type => isActive(type.is_active)).map(type => ({ id: Number(type.id), name: String(type.name) })) : [],
  };
}
