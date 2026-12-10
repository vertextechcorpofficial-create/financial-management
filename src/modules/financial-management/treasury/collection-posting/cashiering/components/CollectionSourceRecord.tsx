"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

function formatCollectionAmount(value: number) {
  return currency.format(Number.isFinite(value) ? value : 0);
}

const sourceErrors: Partial<Record<number, string>> = {
  401: "Please sign in to inspect this record.",
  403: "You do not have access to this source record.",
  404: "Source record no longer exists.",
};

function useCollectionSource() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const id = params.get("sourceId");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; record?: CollectionRecord; error?: string }>();
  const key = JSON.stringify([id, attempt]);
  const invalidId = id !== null && (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647);

  useEffect(() => {
    if (id === null || invalidId) return;
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(20000);
    const signal = AbortSignal.any([controller.signal, timeout]);
    void (async () => {
      try {
        const response = await fetch("/api/fm/treasury/collection-posting/cashiering/collections/" + id + "/source-record", { cache: "no-store", signal });
        if (!response.ok) throw new Error(sourceErrors[response.status] ?? "Unable to load the source record. Please retry.");
        const record = await response.json() as CollectionRecord;
        if (!controller.signal.aborted) setResult({ key, record });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult({ key, error: timeout.aborted ? "The source request timed out. Please retry."
          : error instanceof Error ? error.message : "Unable to load the source record." });
      }
    })();
    return () => controller.abort();
  }, [id, invalidId, key]);

  return {
    id,
    record: id !== null && result?.key === key ? result.record : undefined,
    error: invalidId ? "Invalid source record ID." : result?.key === key ? result.error : undefined,
    retry: () => setAttempt(value => value + 1),
    close: () => {
      const next = new URLSearchParams(params.toString());
      next.delete("sourceId");
      router.replace(next.size ? pathname + "?" + next.toString() : pathname, { scroll: false });
    },
  };
}

function CollectionSourceFeedback({ source }: { source: ReturnType<typeof useCollectionSource> }) {
  if (source.id === null || source.record) return null;
  return (
    <Dialog open onOpenChange={open => { if (!open) source.close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Source record</DialogTitle>
          <DialogDescription>Inspect the original document referenced by the journal.</DialogDescription>
        </DialogHeader>
        {source.error
          ? <p role="alert" className="text-sm text-destructive">{source.error}</p>
          : <p role="status" className="text-sm text-muted-foreground">Loading source record...</p>}
        <div className="flex justify-end gap-2">
          {source.error && <Button variant="outline" onClick={source.retry}>Retry source record</Button>}
          <Button variant="outline" onClick={source.close}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}


interface CollectionRecord {
  id: number; docNo: string; isPosted: boolean; collectionDate: string | null; crNo: string | null; collectedByName: string | null; remarks: string | null;
  cashBuckets: { detailId: number; referenceNo: string | null; customerName: string | null; bankName: string | null; amount: number | null; quantity: number | null; chequeDate: string | null }[];
  allocations: { invoiceId: number; invoiceNo: string | null; customerName: string | null; amountApplied: number | null; allocationType: string | null }[];
}
export function CollectionSourceRecord() {
  const source = useCollectionSource();
  const record = source.record;
  return <><CollectionSourceFeedback source={source} />{record && <Sheet open onOpenChange={open => { if (!open) source.close(); }}><SheetContent className="w-full overflow-y-auto sm:max-w-3xl"><SheetHeader><SheetTitle>Collection {record.docNo}</SheetTitle><SheetDescription>Read-only original collection record.</SheetDescription></SheetHeader><div className="space-y-5 p-4"><dl className="grid gap-4 text-sm sm:grid-cols-2">{[["Collection date", record.collectionDate], ["Receipt number", record.crNo], ["Collected by", record.collectedByName], ["Status", record.isPosted ? "Posted" : "Unposted"], ["Remarks", record.remarks]].map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 break-words">{value || "Not recorded"}</dd></div>)}</dl>
  <section><h3 className="mb-2 font-semibold">Cash and payment details</h3><div className="overflow-x-auto rounded-md border"><table className="w-full min-w-[600px] text-sm"><thead className="bg-muted/40"><tr>{["Reference", "Customer", "Bank", "Cheque date", "Quantity", "Amount"].map(label => <th key={label} className="p-3 text-left">{label}</th>)}</tr></thead><tbody>{record.cashBuckets?.map((line, index) => <tr key={index} className="border-t"><td className="p-3">{line.referenceNo || "-"}</td><td className="p-3">{line.customerName || "-"}</td><td className="p-3">{line.bankName || "-"}</td><td className="p-3">{line.chequeDate || "-"}</td><td className="p-3">{line.quantity ?? "-"}</td><td className="p-3 tabular-nums">{line.amount == null ? "-" : formatCollectionAmount(line.amount)}</td></tr>)}</tbody></table></div>{!record.cashBuckets?.length && <p className="p-3 text-sm text-muted-foreground">No payment details recorded.</p>}</section>
  <section><h3 className="mb-2 font-semibold">Invoice allocations</h3><div className="overflow-x-auto rounded-md border"><table className="w-full min-w-[450px] text-sm"><thead className="bg-muted/40"><tr>{["Invoice", "Customer", "Type", "Amount applied"].map(label => <th key={label} className="p-3 text-left">{label}</th>)}</tr></thead><tbody>{record.allocations?.map((line, index) => <tr key={index} className="border-t"><td className="p-3">{line.invoiceNo || "-"}</td><td className="p-3">{line.customerName || "-"}</td><td className="p-3">{line.allocationType || "-"}</td><td className="p-3 tabular-nums">{line.amountApplied == null ? "-" : formatCollectionAmount(line.amountApplied)}</td></tr>)}</tbody></table></div>{!record.allocations?.length && <p className="p-3 text-sm text-muted-foreground">No allocations recorded.</p>}</section><div className="flex justify-end"><Button variant="outline" onClick={source.close}>Close</Button></div></div></SheetContent></Sheet>}</>;
}
