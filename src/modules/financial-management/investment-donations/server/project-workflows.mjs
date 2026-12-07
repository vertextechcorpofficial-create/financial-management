import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { ledgerConnectionBase } from "./connection-url.mjs";
import { workflowProjectionClient } from "./workflow-projection-client.mjs";
import { synchronizeWorkflowTables } from "./workflow-projection.mjs";

export async function backfillWorkflows({ apply = false, confirmHost } = {}) {
  const host = new URL(ledgerConnectionBase(process.env.NEXT_PUBLIC_API_BASE_URL)).host;
  if (apply && confirmHost !== host) throw new Error("Confirm the exact configured host:port with --confirm-host before applying a backfill.");
  const request = workflowProjectionClient();
  const head = async () => (await request("cgl_postings", { query: { sort: "-state_revision", limit: "1", fields: "state_revision,snapshot" } }))[0];
  const before = await head();
  const hash = row => row ? createHash("sha256").update(typeof row.snapshot === "string" ? row.snapshot : JSON.stringify(row.snapshot)).digest("hex") : null;
  const result = await synchronizeWorkflowTables({ request, includeHistory: true, apply });
  const after = await head();
  const journalCount = row => {
    const state = typeof row?.snapshot === "string" ? JSON.parse(row.snapshot) : row?.snapshot;
    return state?.journal?.length ?? 0;
  };
  return { mode: apply ? "apply" : "preview", ...result, sourceRevisionBefore: Number(before?.state_revision ?? 0),
    sourceRevisionAfter: Number(after?.state_revision ?? 0), sourceJournalEntriesBefore: journalCount(before),
    sourceJournalEntriesAfter: journalCount(after), sourceSnapshotUnchanged: hash(before) === hash(after) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const confirm = process.argv.indexOf("--confirm-host");
  try {
    console.log(JSON.stringify(await backfillWorkflows({ apply: process.argv.includes("--apply"), confirmHost: confirm >= 0 ? process.argv[confirm + 1] : undefined }), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Workflow backfill failed. Financial source records were not changed.");
    process.exitCode = 1;
  }
}
