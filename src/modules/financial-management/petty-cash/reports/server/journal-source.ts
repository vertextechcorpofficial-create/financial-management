import "server-only";

import { z } from "zod";
import { pettyCashAccess } from "../../server/access";
import { directusId, readPettyCashRows } from "../../server/directus";

export async function pettyCashJournalSource(jeNo: string, actor: number, reference: string | null, signal: AbortSignal) {
  const [entry] = await readPettyCashRows("adjusting_entries", z.object({ id: directusId }), {
    fields: "id", limit: "1", filter: JSON.stringify({
      je_no: { _eq: jeNo }, entry_origin: { _eq: "SYSTEM" }, source_module: { _eq: "PETTY_CASH" },
    }),
  }, signal);
  if (!entry) return null;
  const access = await pettyCashAccess(actor, signal);
  if (access.status === 503) throw new Error("Unable to verify Petty Cash access.");
  const base = { type: "Petty Cash", id: null, reference, pettyCashFundId: null };
  if (access.status !== 200 || !access.context.workspaces.some(workspace => workspace.key === "master-list"))
    return { ...base, state: "FORBIDDEN", message: "You do not have access to the Petty Cash Master List." };
  const links = await readPettyCashRows("petty_cash_journal_links", z.object({
    event_id: z.object({ context_fund_id: directusId.nullable() }),
  }), { fields: "event_id.context_fund_id", limit: "2", filter: JSON.stringify({
    journal_id: { _eq: entry.id }, event_id: { context_fund_id: { _nnull: true } },
  }) }, signal);
  const fund = links.length === 1 ? links[0].event_id.context_fund_id : null;
  const [selected] = fund === null ? [] : await readPettyCashRows("petty_cash_funds", z.object({ doc_no: z.string() }), {
    fields: "doc_no", limit: "1", filter: JSON.stringify({ id: { _eq: fund } }),
  }, signal);
  return selected ? { ...base, reference: selected.doc_no, pettyCashFundId: String(fund), state: "RESOLVED", message: null }
    : { ...base, state: "MISSING", message: "The linked Petty Cash fund could not be found." };
}
