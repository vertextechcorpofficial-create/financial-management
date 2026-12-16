import "server-only";
import { cache } from "react";
import { ledgerClient } from "./directus-ledger.mjs";
import { latestPostingSnapshot } from "./read-postings.mjs";

// React cache is request-scoped, not a cross-request financial data cache.
export const readCommittedSnapshot = cache(async () => {
  try { return await latestPostingSnapshot(ledgerClient()); }
  catch (error) {
    if (/HTTP (403|404)/.test(error instanceof Error ? error.message : "")) return null;
    throw error;
  }
});
