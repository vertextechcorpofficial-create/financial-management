"use client";

import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function LedgerDialog({ open, onOpenChange, title, description, children, wide = false }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: ReactNode; wide?: boolean;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent data-ledger-dialog className={wide ? "max-h-[90vh] overflow-y-auto sm:max-w-3xl" : "max-h-[90vh] overflow-y-auto sm:max-w-xl"}>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription className={description ? undefined : "sr-only"}>{description ?? `Complete the ${title.toLowerCase()} form. Fields marked with an asterisk are required.`}</DialogDescription></DialogHeader>
      {children}
      <style jsx global>{`
        [data-ledger-dialog] label { min-width: 0; position: relative; }
        [data-ledger-dialog] label:has(input[required]):not(:has(input[type="checkbox"]))::before,
        [data-ledger-dialog] label:has(select[required])::before,
        [data-ledger-dialog] label:has(textarea[required])::before { content: "*"; color: #dc2626; position: absolute; left: -0.65rem; top: 0; }
        [data-ledger-dialog] select { width: 100%; min-width: 0; max-width: 100%; }
        [data-ledger-dialog] form:not([data-transfer-form]) { grid-template-columns: minmax(0, 1fr); }
        [data-ledger-dialog] form:not([data-transfer-form]) > * { grid-column: 1 / -1; }
        [data-ledger-dialog] form:not([data-transfer-form]) > div.grid:not([data-criteria]) { grid-template-columns: minmax(0, 1fr); }
      `}</style>
    </DialogContent>
  </Dialog>;
}
