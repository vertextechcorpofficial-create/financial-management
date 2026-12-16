import { z } from "zod";
import { command } from "@/modules/financial-management/collection-and-receivables/collection-entries/server/client";

const id = z.number().int().positive().max(2147483647);
const amount = z.number().int().nonnegative().max(999999999999);
const text = z.string().trim().max(200).optional();
const line = z
  .object({ id, amount, kind: z.enum(["invoice", "debit"]) })
  .strict();
const draft = z
  .object({
    id: z.string().trim().max(30).optional(),
    customerId: id,
    remarks: z.string().trim().max(1000).default(""),
    items: z.array(line).max(500).default([]),
    credits: z
      .array(line.extend({ kind: z.enum(["memo", "return"]) }))
      .max(500)
      .default([]),
    payment: z
      .object({
        methodId: id.nullable(),
        amount,
        reference: text,
        bank: text,
        checkDate: z.string().date().nullable().optional(),
      })
      .strict()
      .default({ methodId: null, amount: 0 }),
    withholding: z
      .object({ amount, certificate: text })
      .strict()
      .default({ amount: 0 }),
    excess: z
      .object({
        amount,
        disposition: z.enum(["customer_credit", "refund_request", "other_income"]).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    shortage: z
      .object({
        amount,
        reason: z.string().trim().max(120).nullable().optional(),
        remarks: text,
        treatment: z.enum(["open", "absorb"]).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    shortageCr: z.string().regex(/^CR-\d{4}-\d{5}$/).optional(),
  })
  .strict();
const revision = z.object({ revision: id }).strict();
const reference = /^CRD-\d{4}-\d{5}$/;
const customerId = z.coerce.number().int().positive().max(2147483647);
const queryText = z.string().trim().max(100);
const empty = z.object({}).strict();

async function handle(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const path = (await params).path.join("/");
  const { method } = request;
  const url = new URL(request.url);
  const isDraft = path.startsWith("drafts/") && reference.test(path.slice(7));
  const read = method === "GET";
  const valid = read
    ? isDraft ||
      /^(context|customers(\/[1-9]\d{0,9})?|open-items|credits(\/search)?|pending-memos|payment-methods|withholding-rates|drafts)$/.test(
        path,
      )
    : method === "POST"
      ? path === "drafts" || path === "draft-check"
      : isDraft;
  if (
    !valid ||
    url.pathname !==
      "/api/fm/collection-and-receivables/collection-entries/" + path
  )
    return Response.json({ error: "Unknown operation." }, { status: 404 });
  const schema =
    path === "open-items"
      ? z
          .object({
            customerId,
            draftId: z.string().regex(reference).optional(),
          })
          .strict()
      : path === "credits" || path === "pending-memos"
        ? z.object({ customerId }).strict()
        : path === "credits/search"
          ? z.object({ q: queryText.min(2) }).strict()
          : path === "customers"
            ? z.object({ q: queryText.optional() }).strict()
            : empty;
  const query = schema.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success)
    return Response.json({ error: "Invalid search." }, { status: 400 });
  let body;
  if (!read) {
    if (
      !request.headers.get("content-type")?.startsWith("application/json") ||
      (request.headers.get("origin") &&
        ![
          `https://${request.headers.get("host")}`,
          `http://${request.headers.get("host")}`,
        ].includes(request.headers.get("origin")!))
    )
      return Response.json(
        { error: "Invalid origin or request format." },
        { status: 403 },
      );
    const result = (
      method === "DELETE"
        ? revision
        : method === "PATCH"
          ? draft.extend({ revision: id })
          : draft
    ).safeParse(await request.json().catch(() => null));
    if (!result.success)
      return Response.json(
        { error: "Check the draft fields and revision." },
        { status: 400 },
      );
    body = result.data;
  }
  const result = await command(path, method, query.data, body);
  return Response.json(
    result.error ? { error: result.error } : { data: result.data },
    { status: result.status, headers: { "Cache-Control": "no-store" } },
  );
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
