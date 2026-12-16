import { notFound, redirect } from "next/navigation";
import { command } from "@/modules/financial-management/collection-and-receivables/receipt-register/server/client";
import Register from "@/modules/financial-management/collection-and-receivables/receipt-register/Register";

export default async function ReceiptRegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ cr?: string | string[] }>;
}) {
  const params = await searchParams;
  const initialCr =
    typeof params.cr === "string" && /^CR-\d{4}-\d{5}$/.test(params.cr) ? params.cr : undefined;
  const result = await command("context");
  if (result.status === 401) redirect("/login");
  if (result.status === 403) notFound();
  if (result.error)
    return (
      <p role="alert" className="p-6">
        {result.error}
      </p>
    );
  const data = result.data as
    | { enabled?: boolean; collector?: string; date?: string }
    | undefined;
  if (!data?.enabled)
    return (
      <p role="status" className="p-6">
        Receipt Register is awaiting pilot activation.
      </p>
    );
  return (
    <Register collector={data.collector || ""} date={data.date || ""} initialCr={initialCr} />
  );
}
