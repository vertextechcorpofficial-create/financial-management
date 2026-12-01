"use client";

import { useEffect, useState } from "react";
import {
  Download, ExternalLink, FileText, Loader2, RotateCw, ZoomIn, ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dateTime, fileSize } from "../../members/format";
import type { MemberDocument, MemberDocumentList } from "../../members/types";
import { ConsoleDialog, EmptyState } from "../components/ui";

export type DocumentPreviewTarget = {
  recordType: string;
  recordId: string;
  reference: string;
  memberName: string;
};

const isImage = (document: MemberDocument) => document.mimeType === "image/jpeg" || document.mimeType === "image/png";

export function DocumentPreviewDialog({ recordType, recordId, reference, memberName, onClose }: DocumentPreviewTarget & {
  onClose: () => void;
}) {
  const key = recordType + ":" + recordId;
  const [state, setState] = useState<{ key: string; data?: MemberDocumentList; error?: string }>();
  const [selected, setSelected] = useState<string>();
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ recordType, recordId, page: "1" });
    fetch("/api/fm/cooperative/reports/documents?" + params, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload) throw new Error(payload?.message || "Unable to load the documents.");
        return payload as MemberDocumentList;
      })
      .then(data => { if (!controller.signal.aborted) setState({ key, data }); })
      .catch(error => {
        if (!controller.signal.aborted) setState({ key, error: error instanceof Error ? error.message : "Unable to load the documents." });
      });
    return () => controller.abort();
  }, [key, recordType, recordId]);

  const current = state?.key === key ? state : undefined;
  const files = current?.data?.items ?? [];
  const file = files.find(item => item.id === selected) ?? files[0];

  function choose(id: string) {
    setSelected(id);
    setZoom(1);
    setRotation(0);
  }

  function fileUrl(document: MemberDocument, download = false) {
    const params = new URLSearchParams({ recordType, recordId });
    if (download) params.set("download", "1");
    return "/api/fm/cooperative/reports/documents/" + document.id + "?" + params;
  }

  return (
    <ConsoleDialog
      open
      wide
      onOpenChange={open => { if (!open) onClose(); }}
      title={"Documents · " + reference}
      description={memberName + (files.length ? " · " + files.length + " file" + (files.length === 1 ? "" : "s") + " on record" : "")}
      footer={<>
        <Button variant="outline" className="sm:mr-auto" onClick={onClose}>Close</Button>
        {file && <Button variant="outline" asChild>
          <a href={fileUrl(file, true)}><Download className="size-4" /> Download</a>
        </Button>}
        {file && <Button asChild>
          <a href={fileUrl(file)} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Open</a>
        </Button>}
      </>}
    >
      {!current && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading documents...
      </p>}
      {current?.error && <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
        {current.error}
      </div>}
      {current?.data && !files.length && <EmptyState>No documents have been uploaded for this record.</EmptyState>}
      {current?.data && files.length > 0 && <div className="grid gap-4 lg:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
        <ul className="space-y-1" aria-label="Uploaded documents">
          {files.map(item => <li key={item.id}>
            <button
              type="button"
              aria-pressed={file?.id === item.id}
              onClick={() => choose(item.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg border p-2 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40",
                file?.id === item.id ? "border-emerald-400 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30" : "hover:bg-muted/40",
              )}
            >
              {isImage(item)
                ? <>
                    {/* Private report document. Next Image optimization cannot forward the user's auth cookies. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={fileUrl(item)} alt="" className="size-9 shrink-0 rounded object-cover" />
                  </>
                : <span className="grid size-9 shrink-0 place-items-center rounded bg-muted text-muted-foreground"><FileText className="size-4" /></span>}
              <span className="min-w-0">
                <span className="block truncate font-medium">{item.documentTypeName}</span>
                <span className="block truncate text-xs text-muted-foreground">{item.filename} · {fileSize(item.size)}</span>
              </span>
            </button>
          </li>)}
        </ul>

        {file && <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            <p className="mr-auto min-w-0 truncate text-sm font-medium">{file.documentTypeName}</p>
            {isImage(file) && <>
              <Button type="button" size="icon" variant="outline" aria-label="Zoom out"
                onClick={() => setZoom(value => Math.max(0.5, Math.round((value - 0.25) * 100) / 100))}>
                <ZoomOut className="size-4" />
              </Button>
              <span className="w-11 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
              <Button type="button" size="icon" variant="outline" aria-label="Zoom in"
                onClick={() => setZoom(value => Math.min(3, Math.round((value + 0.25) * 100) / 100))}>
                <ZoomIn className="size-4" />
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setRotation(value => (value + 90) % 360)}>
                <RotateCw className="size-4" /> Rotate
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setZoom(1); setRotation(0); }}>Reset</Button>
            </>}
          </div>
          {isImage(file)
            ? <div className="flex h-[55dvh] items-center justify-center overflow-auto rounded-xl border bg-muted/20 p-3">
              {/* Private report document. Next Image optimization cannot forward the user's auth cookies. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={fileUrl(file)}
                alt={file.documentTypeName}
                style={{ transform: "scale(" + zoom + ") rotate(" + rotation + "deg)" }}
                className="max-h-full max-w-full transition-transform"
              />
            </div>
            : <iframe
              title={file.filename}
              src={fileUrl(file)}
              className="h-[55dvh] w-full rounded-xl border bg-background"
            />}
          <p className="text-xs text-muted-foreground">
            {file.filename} · {fileSize(file.size)} · Uploaded {dateTime(file.uploadedAt)}
          </p>
        </div>}
      </div>}
    </ConsoleDialog>
  );
}
