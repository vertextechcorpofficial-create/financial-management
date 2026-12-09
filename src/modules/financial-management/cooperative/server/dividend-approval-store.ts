import "server-only";

import { z } from "zod";
import { cooperativeDirectus, readDirectusItems } from "./directus";
import type { DividendApproval } from "../console/dividends/types";

const collection = "cooperative_dividend_approvals";
const id = z.number().int().positive();
const decimal = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,10}\.\d{2}$/));
const approvalStatus = z.enum(["PENDING", "APPROVED", "REJECTED", "REVISION", "POSTED"]);

const rowSchema = z.object({
  id,
  calendar_year: z.number().int().positive(),
  draft_id: id,
  net_surplus: decimal,
  status: approvalStatus,
  submitted_by: id,
  submitted_by_name: z.string(),
  submitted_on: z.string(),
  submitted_at: z.string(),
  decided_by: id.nullable(),
  decided_by_name: z.string().nullable(),
  decided_at: z.string().nullable(),
  decision_reason: z.string().nullable(),
  posted_at: z.string().nullable(),
  posted_by: id.nullable(),
  request_key: z.string(),
  decision_key: z.string().nullable(),
});
type Row = z.output<typeof rowSchema>;
const fields = Object.keys(rowSchema.shape).join(",");

export function toDividendApproval(row: Row): DividendApproval {
  return {
    id: row.id,
    year: row.calendar_year,
    draftId: row.draft_id,
    netSurplus: row.net_surplus,
    status: row.status,
    submittedBy: row.submitted_by,
    submittedByName: row.submitted_by_name,
    submittedOn: row.submitted_on,
    submittedAt: row.submitted_at,
    decidedBy: row.decided_by,
    decidedByName: row.decided_by_name,
    decidedAt: row.decided_at,
    reason: row.decision_reason,
    postedAt: row.posted_at,
    postedBy: row.posted_by,
  };
}

async function readOne(filter: object, sort = "id") {
  const query = new URLSearchParams({ fields, limit: "1", sort, filter: JSON.stringify(filter) });
  const { data: [row] } = z.object({ data: rowSchema.array().max(1) }).parse(await readDirectusItems(collection, query));
  return row ? toDividendApproval(row) : null;
}

export async function readLatestApproval(year: number) {
  return readOne({ calendar_year: { _eq: year } }, "-id");
}

export async function readApprovalByDraft(draftId: number) {
  return readOne({ draft_id: { _eq: draftId } });
}

export async function readApprovalByRequestKey(requestKey: string) {
  return readOne({ request_key: { _eq: requestKey } });
}

export async function readApprovalByDecisionKey(decisionKey: string) {
  return readOne({ decision_key: { _eq: decisionKey } });
}

export async function createDividendApproval(input: {
  year: number;
  draftId: number;
  netSurplus: string;
  submittedBy: number;
  submittedByName: string;
  submittedOn: string;
  submittedAt: string;
  requestKey: string;
}) {
  const response = await cooperativeDirectus(`/items/${collection}?fields=${fields}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      calendar_year: input.year,
      draft_id: input.draftId,
      net_surplus: input.netSurplus,
      status: "PENDING",
      submitted_by: input.submittedBy,
      submitted_by_name: input.submittedByName.slice(0, 255),
      submitted_on: input.submittedOn,
      submitted_at: input.submittedAt,
      request_key: input.requestKey,
    }),
  }, 30_000);
  const { data } = z.object({ data: rowSchema }).parse(await response.json());
  return toDividendApproval(data);
}

export async function updateDividendApproval(approvalId: number, changes: Record<string, unknown>) {
  const response = await cooperativeDirectus(`/items/${collection}/${approvalId}?fields=${fields}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  }, 30_000);
  const { data } = z.object({ data: rowSchema }).parse(await response.json());
  return toDividendApproval(data);
}

export async function readDividendApprovalPage(filter: object, limit: number, offset: number) {
  const query = new URLSearchParams({
    fields, filter: JSON.stringify(filter), sort: "-submitted_at,-id",
    limit: String(limit), offset: String(offset),
  });
  const { data } = z.object({ data: rowSchema.array() }).parse(await readDirectusItems(collection, query));
  return data.map(toDividendApproval);
}

export async function countDividendApprovals(filter: object) {
  const query = new URLSearchParams({ "aggregate[count]": "*", filter: JSON.stringify(filter) });
  const count = z.union([z.number(), z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().nonnegative());
  const { data } = z.object({ data: z.array(z.object({ count })).length(1) }).parse(await readDirectusItems(collection, query));
  return data[0].count;
}
