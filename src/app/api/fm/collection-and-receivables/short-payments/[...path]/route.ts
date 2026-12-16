import { z } from "zod";
import { command } from "@/modules/financial-management/collection-and-receivables/short-payments/server/client";

const id = z.number().int().positive().max(2147483647);
const amount = z.number().int().positive().max(999999999999);
const empty = z.object({}).strict();
const absorbBody = z
  .object({
    crNo: z.string().regex(/^CR-\d{4}-\d{5}$/),
    invoiceId: id,
    amountCents: amount,
    reason: z.enum([
      "Bank charges deducted by customer / bank",
      "Rounding difference",
      "Immaterial - not cost-effective to collect",
      "Customer deduction accepted by management",
      "Other",
    ]),
    remarks: z.string().trim().max(500).optional(),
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
      ? /^(context|register)$/.test(path)
      : method === "POST" && path === "absorb";
  if (
    !valid ||
    url.pathname !== "/api/fm/collection-and-receivables/short-payments/" + path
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
    const result = absorbBody.safeParse(await request.json().catch(() => null));
    if (!result.success)
      return Response.json({ error: "Check the absorption fields." }, { status: 400 });
    body = result.data;
  }
  const result = await command(path, method, query.data, body);
  return Response.json(
    result.error ? { error: result.error } : { data: result.data },
    { status: result.status, headers: { "Cache-Control": "no-store" } },
  );
}
export { handle as GET, handle as POST };
