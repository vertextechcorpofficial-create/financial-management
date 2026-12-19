"use client";

import * as React from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CustomerStatus } from "../types";
import { toggleCustomerStatusApi } from "../providers/fetchProvider";

export interface StatusToggleTarget {
  id: number;
  registeredName: string;
  customerCode: string;
  status: CustomerStatus;
  liveSubscriptionCount: number;
}

interface DeactivateCustomerDialogProps {
  target: StatusToggleTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export function DeactivateCustomerDialog({
  target,
  open,
  onOpenChange,
  onSuccess,
}: DeactivateCustomerDialogProps) {
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
    }
  }, [open, target]);

  if (!target) return null;

  const isDeactivating = target.status === "ACTIVE";
  const blockedByLiveSub = isDeactivating && target.liveSubscriptionCount > 0;

  const handleConfirm = async () => {
    if (isDeactivating && !reason.trim()) {
      setError("Please enter a deactivation reason.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await toggleCustomerStatusApi(
        target.id,
        isDeactivating ? "deactivate" : "reactivate",
        reason.trim() || undefined,
      );
      toast.success(
        isDeactivating
          ? `${target.registeredName} has been set to Inactive.`
          : `${target.registeredName} has been reactivated.`,
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update customer status.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>
            {isDeactivating ? "Deactivate customer" : "Reactivate customer"}
          </DialogTitle>
          <DialogDescription>
            {isDeactivating
              ? `Deactivating "${target.registeredName}" (${target.customerCode}) stops new one-time invoices and subscription activations until reactivated.`
              : `Reactivating "${target.registeredName}" (${target.customerCode}) restores billing and subscription eligibility immediately.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          {blockedByLiveSub ? (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs">
                This customer has {target.liveSubscriptionCount} live
                subscription(s) (Active, Past Due, or Suspended) and cannot be
                deactivated. Cancel or terminate live subscriptions first.
              </AlertDescription>
            </Alert>
          ) : null}

          {error ? (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="status-reason" className="text-xs">
              {isDeactivating ? (
                <>
                  Reason for deactivation{" "}
                  <span className="text-destructive">*</span>
                </>
              ) : (
                "Remarks (optional)"
              )}
            </Label>
            <Textarea
              id="status-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={blockedByLiveSub || submitting}
              placeholder={
                isDeactivating
                  ? "e.g., Business closed, account consolidated, or contract ended..."
                  : "Optional note logged in the customer's audit history..."
              }
              rows={3}
              className="text-xs"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            className="cursor-pointer text-xs"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant={isDeactivating ? "destructive" : "default"}
            size="sm"
            onClick={() => void handleConfirm()}
            disabled={blockedByLiveSub || submitting}
            className="cursor-pointer gap-1.5 text-xs"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {isDeactivating ? "Deactivate customer" : "Reactivate customer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
