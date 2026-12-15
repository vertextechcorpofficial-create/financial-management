import "server-only";

import { z } from "zod";
import { CooperativeDocumentError } from "../../shared/documents/server/document-input";
import { readDirectusItems } from "../../server/directus";

const recordTypes = {
  membership: { collection: "cooperative_memberships", owner: "MEMBER" },
  loan: { collection: "cooperative_loans", owner: "LOAN" },
  clearance: { collection: "cooperative_clearances", owner: "CLEARANCE" },
} as const;
const recordId = z.coerce.number().int().positive();

// The Documents register previews files through the reports workspace, so a
// reports-only grant can inspect the same records the report already lists.
export function reportDocumentScope(type: string, id: string) {
  return {
    workspace: "reports" as const,
    async loadOwner(_actorId: number, operation: "read" | "upload" | "remove") {
      if (operation !== "read") return null;
      const record = recordTypes[type as keyof typeof recordTypes];
      const parsed = recordId.safeParse(id);
      if (!record || !parsed.success) throw new CooperativeDocumentError(400, "Choose a valid report record.");
      const query = new URLSearchParams({
        fields: "id", limit: "1", filter: JSON.stringify({ id: { _eq: parsed.data } }),
      });
      const { data } = z.object({ data: z.array(z.object({ id: z.number().int().positive() })).max(1) })
        .parse(await readDirectusItems(record.collection, query));
      return data[0] ? { type: record.owner, id: parsed.data } : null;
    },
  };
}
