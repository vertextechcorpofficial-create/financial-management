import "server-only";
import { z } from "zod";
import { ledgerDatabase } from "./database";
import { ledgerClient, ledgerRows } from "./directus-ledger.mjs";
import { readCommittedSnapshot } from "./committed-snapshot";

const document = z.object({ form: z.string().min(1).max(200).default("BIR filing"), journalNo: z.number().int().positive().optional(), reference: z.string(),
  status: z.enum(["reference-only", "filed-manually"]).optional(), filedOn: z.string().nullable().optional(),
  receiptReference: z.string().nullable().optional(), evidenceReference: z.string().nullable().optional(),
  evidenceFileId: z.string().uuid().nullable().optional(),
  evidenceFile: z.object({ id: z.string().uuid(), filename: z.string(), type: z.string(), size: z.number().positive() }).nullable().optional(),
  documents: z.object({ cert: z.boolean().optional(), f1800: z.boolean().optional(), deed: z.boolean().optional() }).optional() });
export type DonationDocument = z.infer<typeof document>;

export async function readDonationDocuments(cgt: boolean | "all" = false): Promise<Record<string, DonationDocument> | null> {
  try {
    const actions = cgt === "all" ? ["cgt_filing", "gift_document"] : [cgt ? "cgt_filing" : "gift_document"];
    let snapshot = null;
    if (!process.env.CGL_MYSQL_URL) {
      try { snapshot = await readCommittedSnapshot(); }
      catch (error) { if (!/HTTP (403|404)/.test(error instanceof Error ? error.message : "")) throw error; }
    }
    // Committed snapshots carry the complete event history. Never mix them
    // with a delayed normalized projection, or scan every historical snapshot.
    const rows = snapshot ? (snapshot.auditEvents ?? []).filter((row: { action?: string }) => actions.includes(row.action ?? "")) :
      process.env.CGL_MYSQL_URL ? await ledgerDatabase()("cgl_audit_events").whereIn("action", actions).orderBy("id").select("entry_id", "after_state") :
        await ledgerRows(ledgerClient(), "cgl_audit_events", "id", { action: { _in: actions } });
    return Object.fromEntries(rows.slice().sort((a: { revision?: unknown }, b: { revision?: unknown }) => Number(a.revision ?? 0) - Number(b.revision ?? 0)).flatMap((row: { entry_id?: string; after_state?: unknown }) => {
      const parsed = document.parse(typeof row.after_state === "string" ? JSON.parse(row.after_state) : row.after_state);
      if (parsed.status === "filed-manually" && !parsed.evidenceFileId) {
        parsed.status = "reference-only";
      }
      return [[row.entry_id, parsed], ...(parsed.journalNo ? [[`journal:${parsed.journalNo}`, parsed]] : [])];
    }));
  } catch {
    return null;
  }
}
