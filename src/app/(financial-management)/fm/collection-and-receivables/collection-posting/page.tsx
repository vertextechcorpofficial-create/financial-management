import { notFound, redirect } from "next/navigation";
import { command } from "@/modules/financial-management/collection-and-receivables/collection-posting/server/client";
import Posting from "@/modules/financial-management/collection-and-receivables/collection-posting/Posting";

export default async function CollectionPostingPage() {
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
        Collection Posting is awaiting pilot activation.
      </p>
    );
  return <Posting collector={data.collector || ""} date={data.date || ""} />;
}
