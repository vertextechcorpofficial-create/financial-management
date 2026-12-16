import { z } from "zod";
import { command } from "@/modules/financial-management/collection-and-receivables/refunds-and-credits/server/client";

const id = z.number().int().positive().max(2147483647);
const amount = z.number().int().positive().max(999999999999);
const empty = z.object({}).strict();
const createBody = z
  .object({
    customerId: id,
    kind: z.enum(["refund", "income"]),
    sourceKind: z.enum(["memo", "return"]),
    sourceId: id,
    amountCents: amount,
    reason: z.string().trim().min(1).max(500),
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
      ? /^(context|credits|requests)$/.test(path)
      : method === "POST" && path === "create-request";
  if (
    !valid ||
    url.pathname !== "/api/fm/collection-and-receivables/refunds-and-credits/" + path
  )
    return Response.json({ error: "Unknown operation." }, { status: 404 });
  const query = empty.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success)
    return Response.json({ error: "Invalid search." }, { status: 400 });
  let body;
  if (method === "POST") {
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
    const result = createBody.safeParse(await request.json().catch(() => null));
    if (!result.success)
      return Response.json({ error: "Check the request fields." }, { status: 400 });
    body = result.data;
  }
  const result = await command(path, method, query.data, body);
  return Response.json(
    result.error ? { error: result.error } : { data: result.data },
    { status: result.status, headers: { "Cache-Control": "no-store" } },
  );
}
export { handle as GET, handle as POST };
