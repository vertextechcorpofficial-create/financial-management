import { z } from "zod";
import { command } from "@/modules/financial-management/collection-and-receivables/approvals/server/client";

const empty = z.object({}).strict();
const decideBody = z
  .object({
    approvalId: z.string().uuid(),
    decision: z.enum(["approve", "decline"]),
    reason: z.string().trim().max(500).optional(),
    payoutMethod: z.string().trim().max(60).optional(),
    payoutReference: z.string().trim().max(200).optional(),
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
      ? /^(context|queue)$/.test(path)
      : method === "POST" && path === "decide";
  if (
    !valid ||
    url.pathname !== "/api/fm/collection-and-receivables/approvals/" + path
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
    const result = decideBody.safeParse(await request.json().catch(() => null));
    if (!result.success)
      return Response.json({ error: "Check the decision fields." }, { status: 400 });
    body = result.data;
  }
  const result = await command(path, method, query.data, body);
  return Response.json(
    result.error ? { error: result.error } : { data: result.data },
    { status: result.status, headers: { "Cache-Control": "no-store" } },
  );
}
export { handle as GET, handle as POST };
