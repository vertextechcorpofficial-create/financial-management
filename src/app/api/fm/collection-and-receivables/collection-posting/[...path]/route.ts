import { z } from "zod";
import { command } from "@/modules/financial-management/collection-and-receivables/collection-posting/server/client";

const id = z.number().int().positive().max(2147483647);
const reference = /^CRD-\d{4}-\d{5}$/;
const empty = z.object({}).strict();
const postBody = z
  .object({
    draftId: z.string().regex(reference),
    revision: id.optional(),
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
      ? /^(context|queue|recent)$/.test(path) || /^drafts\/CRD-\d{4}-\d{5}\/history$/.test(path)
      : method === "POST" && path === "post";
  if (
    !valid ||
    url.pathname !==
      "/api/fm/collection-and-receivables/collection-posting/" + path
  )
    return Response.json({ error: "Unknown operation." }, { status: 404 });
  const query = empty.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success)
    return Response.json({ error: "Invalid search." }, { status: 400 });
  let body;
  if (!method.startsWith("GET")) {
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
    const result = postBody.safeParse(await request.json().catch(() => null));
    if (!result.success)
      return Response.json(
        { error: "Check the posting fields and revision." },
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
export { handle as GET, handle as POST };
