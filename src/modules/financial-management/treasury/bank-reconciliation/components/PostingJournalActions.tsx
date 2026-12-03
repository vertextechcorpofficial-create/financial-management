"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PostingAction, PostingCommand, PostingEntry } from "../posting-types";

type Selection = Pick<PostingCommand, "sourceKeys" | "journalId" | "acknowledgeWithdrawal">;
export function PostingJournalActions({ entry, disabled, dateDisabled = false, hidden = false, run }: { entry: PostingEntry; disabled: boolean; dateDisabled?: boolean; hidden?: boolean; run: (action: PostingAction, selection: Selection) => Promise<void> }) {
  const [dialog, setDialog] = useState<"reverse" | "withdraw" | null>(null), [acknowledged, setAcknowledged] = useState(false);
  return <div className="flex flex-wrap gap-2">
    {entry.canPost && <Button type="button" data-posting-date-action size="sm" disabled={disabled || dateDisabled} onClick={() => { void run("post", { sourceKeys: [entry.key] }); }}>Post</Button>}
    {entry.canReverse && <Button type="button" data-posting-date-action size="sm" variant="outline" disabled={disabled || dateDisabled} onClick={() => setDialog("reverse")}>Reverse</Button>}
    {entry.canRetry && <Button type="button" data-posting-date-action size="sm" disabled={disabled || dateDisabled} onClick={() => { void run("retry", { journalId: entry.workbenchId }); }}>Retry</Button>}
    {entry.canWithdraw && <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => { setAcknowledged(false); setDialog("withdraw"); }}>Withdraw attempt</Button>}
    <Dialog open={dialog !== null && !hidden} onOpenChange={open => { if (!open) setDialog(null); }}><DialogContent><DialogHeader><DialogTitle>{dialog === "reverse" ? `Reverse ${entry.workbenchNumber}?` : `Withdraw ${entry.workbenchNumber}?`}</DialogTitle><DialogDescription>{dialog === "reverse" ? "Post an opposite GL journal on the current posting date. The original remains in history; the source unlocks after the reversal is confirmed." : "This action releases an unconfirmed attempt. An already imported GL journal must be verified or reconciled first."}</DialogDescription></DialogHeader>
      {dialog === "withdraw" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} /><span>I have confirmed the file was not imported and it must not be imported later.</span></label>}
      <DialogFooter><Button type="button" variant="outline" onClick={() => setDialog(null)}>Cancel</Button><Button type="button" data-posting-date-action={dialog === "reverse" || undefined} disabled={disabled || dialog === "reverse" && dateDisabled || dialog === "withdraw" && !acknowledged} onClick={async () => { if (dialog) await run(dialog, { journalId: entry.workbenchId, ...(dialog === "withdraw" ? { acknowledgeWithdrawal: true } : {}) }); setDialog(null); }}>{dialog === "reverse" ? "Post reversal" : "Withdraw attempt"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>;
}
