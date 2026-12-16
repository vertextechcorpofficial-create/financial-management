import { notFound, redirect } from "next/navigation";
import { command } from "@/modules/financial-management/collection-and-receivables/collection-entries/server/client";
import Entries from "@/modules/financial-management/collection-and-receivables/collection-entries/Entries";

export default async function CollectionEntriesPage({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string | string[] }>;
}) {
  const params = await searchParams;
  const initialDraftId =
    typeof params.draft === "string" && /^CRD-\d{4}-\d{5}$/.test(params.draft)
      ? params.draft
      : undefined;
  const result = await command("context");
  if (result.status === 401) redirect("/login");
  if (result.status === 403) notFound();
  if (result.error)
    return (
      <p role="alert" className="p-6">
        {result.error}
      </p>
    );
  if (!result.data?.enabled)
    return (
      <p role="status" className="p-6">
        Collection Entries is awaiting pilot activation.
      </p>
    );
  return (
    <Entries
      collector={result.data.collector}
      date={result.data.date}
      initialDraftId={initialDraftId}
    />
  );
}
