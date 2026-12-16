import { z } from "zod";
import { jsPDF } from "jspdf";
import { command } from "@/modules/financial-management/collection-and-receivables/receipt-register/server/client";

const crRef = /^CR-\d{4}-\d{5}$/;
const empty = z.object({}).strict();
const listQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: z.string().trim().max(30).optional(),
    customerId: z.coerce.number().int().positive().max(2147483647).optional(),
    collectorId: z.coerce.number().int().positive().max(2147483647).optional(),
    mode: z.string().trim().max(60).optional(),
    checkType: z.string().trim().max(30).optional(),
    from: z.string().date().optional(),
    to: z.string().date().optional(),
  })
  .strict();
const actionBody = (withReason: boolean) =>
  z
    .object({
      crNo: z.string().regex(crRef),
      ...(withReason
        ? { reason: z.string().trim().min(1).max(500) }
        : {}),
    })
    .strict();

type Detail = {
  receipt: {
    crNo: string;
    date: string;
    status: string;
    mode: string | null;
    checkType: string;
    bank: string;
    reference: string;
    checkDate: string | null;
    cashCents: number;
    cwtCents: number;
    creditCents: number;
    excessCents: number;
    disposition: string | null;
    shortageCents: number;
    certStatus: string | null;
    withholdingCertificate: string | null;
    atc: string | null;
  };
  customer: { name: string; code: string; tin: string | null } | null;
  allocations: {
    kind: string;
    label: string;
    date: string | null;
    amountCents: number;
    penaltyCents: number;
    principalCents: number;
  }[];
};

const fmt = (cents: number) => `PHP ${(cents / 100).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function pesoWords(c: number): string {
  const o = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const t = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const h = (n: number): string =>
    n < 20 ? o[n] : n < 100 ? t[Math.floor(n / 10)] + (n % 10 ? "-" + o[n % 10] : "") : o[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + h(n % 100) : "");
  const w = (n: number): string =>
    !n
      ? "Zero"
      : ([[1000000000, "Billion"], [1000000, "Million"], [1000, "Thousand"], [1, ""]] as [number, string][])
          .map(([v, l]) => { const q = Math.floor(n / v); return q ? h(q) + (l ? " " + l : "") : ""; })
          .filter(Boolean)
          .join(" ");
  return `${w(Math.floor(c / 100))} Pesos and ${String(c % 100).padStart(2, "0")}/100`;
}

function receiptPdf(detail: Detail): ArrayBuffer {
  const doc = new jsPDF({ unit: "pt", format: [612, 936] });
  const { receipt: r, customer, allocations } = detail;
  let y = 56;
  const line = (text: string, size = 11, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.text(text, 48, y);
    y += size + 6;
  };
  line("COLLECTION RECEIPT", 16, true);
  y += 6;
  line(`Date: ${r.date || ""}`);
  line(`CR No.: ${r.crNo}`);
  line(`Received from: ${customer?.name || ""}`);
  if (customer?.tin) line(`TIN: ${customer.tin}`);
  const payParts = [r.mode, r.bank, r.reference, r.checkType ? `${r.checkType}${r.checkDate ? ` ${r.checkDate}` : ""}` : ""].filter(Boolean);
  line(`Payment: ${payParts.join(" · ")}`);
  line(`Amount: ${pesoWords(r.cashCents)} (${fmt(r.cashCents)})`);
  y += 10;
  line("Applied to:", 12, true);
  line("Description".padEnd(44) + "Date".padEnd(14) + "Applied", 10, true);
  for (const a of allocations) {
    if (a.kind === "return" || a.kind === "memo") continue;
    const desc = `${a.label}${a.penaltyCents > 0 ? " (incl. penalty)" : ""}`;
    line(`${desc}`.slice(0, 44).padEnd(44) + `${a.date || ""}`.padEnd(14) + fmt(a.penaltyCents + a.principalCents), 10);
  }
  if (r.excessCents > 0) {
    const label =
      r.disposition === "refund_request"
        ? "Excess payment — refund request"
        : r.disposition === "other_income"
          ? "Excess payment — other income"
          : "Excess payment — customer credit";
    line(`${label}`.slice(0, 44).padEnd(44) + "".padEnd(14) + fmt(r.excessCents), 10);
  }
  y += 10;
  line(`Amount received: ${fmt(r.cashCents)}`);
  if (r.cwtCents > 0) line(`Creditable withholding tax (BIR 2307): ${fmt(r.cwtCents)}`);
  if (r.creditCents > 0) line(`Customer credits applied: ${fmt(r.creditCents)}`);
  line(`TOTAL SETTLED: ${fmt(r.cashCents + r.cwtCents + r.creditCents)}`, 12, true);
  if (r.cwtCents > 0)
    line(`BIR Form 2307: ${r.withholdingCertificate || ""}${r.atc ? ` · ATC ${r.atc}` : ""} (${r.certStatus || ""})`);
  y += 18;
  line("Received the amount above in payment of the invoices listed.");
  y += 36;
  line("Cashier / Authorized Representative");
  doc.setFontSize(9);
  doc.text('" THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX"', 48, y + 24);
  return doc.output("arraybuffer") as ArrayBuffer;
}

async function handle(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const path = (await params).path.join("/");
  const { method } = request;
  const url = new URL(request.url);
  const printMatch = method === "GET" ? /^receipts\/(CR-\d{4}-\d{5})\/print$/.exec(path) : null;
  const detailMatch = method === "GET" ? /^receipts\/(CR-\d{4}-\d{5})$/.exec(path) : null;
  const valid =
    printMatch ||
    detailMatch ||
    (method === "GET" && /^(context|receipts)$/.test(path)) ||
    (method === "POST" && /^(verify-2307|request-void|dishonor)$/.test(path));
  if (
    !valid ||
    url.pathname !== "/api/fm/collection-and-receivables/receipt-register/" + path
  )
    return Response.json({ error: "Unknown operation." }, { status: 404 });

  if (printMatch) {
    const result = await command(`receipts/${printMatch[1]}`, "GET", {}, undefined);
    if (result.error)
      return Response.json({ error: result.error }, { status: result.status });
    const detail = result.data as Detail;
    if (detail.receipt.status === "Voided")
      return Response.json({ error: "A voided receipt cannot be printed." }, { status: 409 });
    return new Response(receiptPdf(detail), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${printMatch[1]}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const query = (path === "receipts" && method === "GET" ? listQuery : empty).safeParse(
    Object.fromEntries(url.searchParams),
  );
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
    const result = actionBody(path !== "verify-2307").safeParse(
      await request.json().catch(() => null),
    );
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
