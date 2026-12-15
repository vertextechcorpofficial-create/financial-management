"use client";

import { useEffect, useState } from "react";
import { Download, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type PreviewState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; url: string; kind: "image" | "pdf" | "other" };

export function EvidencePreview({ name, url, kindLabel, meta }: { name: string; url: string; kindLabel: string; meta?: string }) {
  const [open, setOpen] = useState(false);
  const notifyDownload = () => toast.success(`Downloading ${name}…`);
  return <>
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <button type="button" onClick={() => setOpen(true)}
        className="min-w-0 break-words text-left text-primary underline underline-offset-2 hover:no-underline">
        {name}
      </button>
      {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
      <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setOpen(true)}>
        Preview
      </Button>
      <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" asChild>
        <a href={url} download={name} onClick={notifyDownload}>Download</a>
      </Button>
    </div>
    {open && <EvidencePreviewDialog onOpenChange={setOpen} name={name} url={url} kindLabel={kindLabel} onDownload={notifyDownload} />}
  </>;
}

function EvidencePreviewDialog({ onOpenChange, name, url, kindLabel, onDownload }: {
  onOpenChange: (open: boolean) => void; name: string; url: string; kindLabel: string; onDownload: () => void;
}) {
  const [state, setState] = useState<PreviewState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;

    void (async () => {
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.message || `The document could not be loaded (${response.status}).`);
        }
        const blob = await response.blob();
        const type = (blob.type || response.headers.get("content-type") || "").split(";")[0].trim();
        objectUrl = URL.createObjectURL(blob);
        setState({
          status: "ready", url: objectUrl,
          kind: type.startsWith("image/") ? "image" : type === "application/pdf" ? "pdf" : "other",
        });
      } catch (cause) {
        if (controller.signal.aborted) return;
        setState({ status: "error", message: cause instanceof Error ? cause.message : "The document could not be loaded." });
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  return <Dialog open onOpenChange={onOpenChange}>
    <DialogContent className="flex max-h-[92dvh] flex-col overflow-hidden sm:max-w-4xl">
      <DialogHeader>
        <DialogTitle>{kindLabel}</DialogTitle>
        <DialogDescription className="break-all">{name}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border bg-muted/20 p-3">
        {state.status === "loading" && <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading document…
        </p>}
        {state.status === "error" && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {state.message}
        </p>}
        {state.status === "ready" && state.kind === "image" &&
          // Private evidence file; Next Image cannot forward the user's session cookie.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={state.url} alt={name} className="mx-auto max-h-[70dvh] max-w-full object-contain" />}
        {state.status === "ready" && state.kind === "pdf" &&
          <iframe title={name} src={state.url} className="h-[70dvh] w-full rounded-md border bg-background" />}
        {state.status === "ready" && state.kind === "other" && <p className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <FileText className="size-4" /> This file type cannot be previewed. Download it to view it.
        </p>}
      </div>
      <DialogFooter>
        <Button variant="outline" asChild>
          <a href={url} download={name} onClick={onDownload}><Download className="size-4" /> Download</a>
        </Button>
        <DialogClose asChild><Button variant="outline">Close</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
