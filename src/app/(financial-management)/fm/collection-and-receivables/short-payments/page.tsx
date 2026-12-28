import { notFound, redirect } from "next/navigation";
import { command } from "@/modules/financial-management/collection-and-receivables/short-payments/server/client";
import ShortPayments from "@/modules/financial-management/collection-and-receivables/short-payments/ShortPayments";

export default async function ShortPaymentsPage() {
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
        Short Payments is awaiting pilot activation.
      </p>
    );
  return <ShortPayments collector={data.collector || ""} date={data.date || ""} />;
}
