"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { VoucherAttachment, VoucherRevision } from "../voucher-types";

const fileTypes: Record<string, string> = { "image/jpeg": "JPG", "image/png": "PNG", "application/pdf": "PDF" };

export function VoucherSupportingDocuments({ revision, resource }: { revision: VoucherRevision; resource: string }) {
  const [selected, setSelected] = useState<number | null>(null);
  const files = revision.attachments.filter(file => file.state !== "REMOVED");
  const active = files.find(file => file.id === selected && file.state === "READY");

  return <section className="space-y-2">
    <h2 className="font-medium">Supporting documents</h2>
    {files.length === 0 ? <p className="text-sm text-muted-foreground">No supporting documents were attached to this revision.</p>
      : <ul className="divide-y rounded-lg border">{files.map(file => {
        const line = revision.saved.lines.find(line => line.id === file.lineId);
        const url = `${resource}/attachments/${file.id}`;
        const type = fileTypes[file.mimeType] ?? file.mimeType;
        return <li key={file.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
          <div className="min-w-0 flex-1 basis-48 break-words">
            <p className="font-medium">{file.filename}</p>
            <p className="text-muted-foreground">{line ? `${line.documentType.replaceAll("_", " ")} ${line.receiptNo}` : "Receipt line unavailable"} · {type}</p>
          </div>
          {file.state === "READY" ? <>
            <Button type="button" variant="outline" size="sm" aria-label={`Preview ${file.filename}`} onClick={() => setSelected(file.id)}>Preview</Button>
            <Button type="button" variant="outline" size="sm" asChild><a href={url} aria-label={`Download ${file.filename}`}>Download</a></Button>
          </> : <span className="text-muted-foreground">Upload incomplete</span>}
        </li>;
      })}</ul>}
    {active && <VoucherDocumentPreview key={`${revision.id}:${active.id}`} file={active} url={`${resource}/attachments/${active.id}`} onClose={() => setSelected(null)} />}
  </section>;
}

function VoucherDocumentPreview({ file, url, onClose }: { file: VoucherAttachment; url: string; onClose: () => void }) {
  const [source, setSource] = useState<string>();
  const [error, setError] = useState<string>();
  const pdf = file.mimeType === "application/pdf";

  useEffect(() => {
    if (pdf && !navigator.pdfViewerEnabled) return;
    const abort = new AbortController();
    let objectUrl: string | undefined;
    async function load() {
      try {
        const response = await fetch(`${url}?view=preview`, { cache: "no-store", signal: abort.signal });
        if (!response.ok || response.headers.get("Content-Type") !== file.mimeType) throw new Error("Preview unavailable");
        const bytes = await response.blob();
        if (abort.signal.aborted) return;
        objectUrl = URL.createObjectURL(bytes);
        setSource(objectUrl);
      } catch {
        if (!abort.signal.aborted) setError("The preview could not be loaded. Try the download.");
      }
    }
    void load();
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.mimeType, pdf, url]);

  const message = pdf && !navigator.pdfViewerEnabled ? "This browser cannot display PDFs. Download the file to view it." : error;
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-2rem)] min-w-0 flex-col overflow-hidden sm:max-w-4xl">
      <DialogHeader className="shrink-0"><DialogTitle className="break-all pr-5">{file.filename}</DialogTitle><DialogDescription>Supporting document preview</DialogDescription></DialogHeader>
      <div className="min-h-0 overflow-auto">
        {message ? <p role="status" className="rounded-md border p-3 text-sm">{message}</p>
          : !source ? <p role="status" className="text-sm">Loading preview…</p>
          : pdf ? <iframe title={file.filename} src={source} className="h-[62dvh] w-full rounded-md border" onError={() => setError("The PDF could not be displayed. Try the download.")} />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={source} alt={file.filename} className="max-h-[62dvh] w-full object-contain" onError={() => setError("The image could not be displayed. Try the download.")} />}
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" asChild><a href={url}>Download</a></Button>
        <Button type="button" variant="outline" onClick={onClose}>Close preview</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
