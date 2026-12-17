import { z } from "zod";
import { command } from "@/modules/financial-management/collection-and-receivables/credit-and-debit-memo/server/client";

const id = z.number().int().positive().max(2147483647);
const amount = z.number().int().positive().max(999999999999);
const empty = z.object({}).strict();

const createMemoBody = z
  .object({
    memoType: z.enum(["credit", "debit"]),
    customerId: id,
    invoiceId: id.nullable().optional(),
    category: z.string().trim().min(1).max(100),
    reason: z.string().trim().min(1).max(500),
    amountCentavos: amount,
    dueDate: z.string().trim().max(20).nullable().optional(),
  })
  .strict();

const customersQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
  })
  .strict();

const invoicesQuery = z
  .object({
    customerCode: z.string().trim().min(1).max(50),
  })
  .strict();

const historyQuery = z
  .object({
    memoId: z.string().regex(/^\d+$/),
  })
  .strict();

const printBody = z
  .object({
    memoId: id,
    templateCode: z.enum(["TPL-CM", "TPL-DMM"]),
  })
  .strict();

async function handle(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const path = (await params).path.join("/");
  const { method } = request;
  const url = new URL(request.url);
  const valid =
    method === "GET"
      ? /^(context|memos|customers|invoices|history)$/.test(path)
      : method === "POST" && /^(create-memo|log-print)$/.test(path);

  if (
    !valid ||
    url.pathname !==
      "/api/fm/collection-and-receivables/credit-and-debit-memo/" + path
  ) {
    return Response.json({ error: "Unknown operation." }, { status: 404 });
  }

  const rawQuery = Object.fromEntries(url.searchParams);
  const querySchema =
    path === "customers"
      ? customersQuery
      : path === "invoices"
        ? invoicesQuery
        : path === "history"
          ? historyQuery
          : empty;
  const queryResult = querySchema.safeParse(rawQuery);
  if (!queryResult.success) {
    return Response.json({ error: "Invalid search." }, { status: 400 });
  }

  let body;
  if (method === "POST") {
    if (
      !request.headers.get("content-type")?.startsWith("application/json") ||
      (request.headers.get("origin") &&
        ![
          `https://${request.headers.get("host")}`,
          `http://${request.headers.get("host")}`,
        ].includes(request.headers.get("origin")!))
    ) {
      return Response.json(
        { error: "Invalid origin or request format." },
        { status: 403 },
      );
    }
    const parsed =
      path === "create-memo"
        ? createMemoBody.safeParse(await request.json().catch(() => null))
        : printBody.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json({ error: "Check the request fields." }, { status: 400 });
    }
    body = parsed.data;
  }

  const result = await command(path, method, queryResult.data, body);
  return Response.json(
    result.error ? { error: result.error } : { data: result.data },
    { status: result.status, headers: { "Cache-Control": "no-store" } },
  );
}

export { handle as GET, handle as POST };
