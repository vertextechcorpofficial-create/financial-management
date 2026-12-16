"use client";

import * as React from "react";
import type { UseFormReturn } from "react-hook-form";
import { CheckCircle2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  BILLING_TYPE_OPTIONS,
  BIR_REGISTRATION_OPTIONS,
  CUSTOMER_TYPE_OPTIONS,
  DISCOUNT_MODE_OPTIONS,
  INVOICE_DELIVERY_OPTIONS,
  OVERPAYMENT_POLICY_OPTIONS,
  PAYMENT_TERM_OPTIONS,
  SUBSCRIPTION_CYCLE_OPTIONS,
  VAT_TREATMENT_OPTIONS,
  type AccountOwnerOption,
  type SubscriptionPlanOption,
} from "../../types";
import type { CustomerFormValues } from "../../schemas/customerMasterlist.schema";
import { formatAddressLine } from "../../utils/formatters";

interface Step6ReviewSubmitProps {
  form: UseFormReturn<CustomerFormValues>;
  mode: "create" | "edit";
  accountOwners: AccountOwnerOption[];
  subscriptionPlans: SubscriptionPlanOption[];
  onJumpToStep: (stepIndex: number) => void;
}

function findLabel(
  options: Array<{ value: string; label: string }>,
  val: string | undefined,
): string {
  if (!val) return "Blank (not set)";
  return options.find((o) => o.value === val)?.label || val;
}

function ReviewSection({
  title,
  stepIndex,
  onJump,
  children,
}: {
  title: string;
  stepIndex: number;
  onJump: (idx: number) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border bg-card p-3.5">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-foreground">{title}</h4>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onJump(stepIndex)}
          className="h-6 cursor-pointer px-2 text-[11px] text-teal-600 hover:text-teal-700"
        >
          Edit
        </Button>
      </div>
      <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
        {children}
      </dl>
    </div>
  );
}

function ReviewItem({
  label,
  value,
  span = 1,
}: {
  label: string;
  value: React.ReactNode;
  span?: 1 | 2 | 3;
}) {
  const colClass =
    span === 3 ? "sm:col-span-3" : span === 2 ? "sm:col-span-2" : "";
  return (
    <div className={colClass}>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground">{value || "—"}</dd>
    </div>
  );
}

export function Step6ReviewSubmit({
  form,
  mode,
  accountOwners,
  subscriptionPlans,
  onJumpToStep,
}: Step6ReviewSubmitProps) {
  const v = form.getValues();
  const owner = accountOwners.find((o) => String(o.id) === v.accountOwnerId);
  const plan = subscriptionPlans.find(
    (p) => p.id === v.subscriptionDraft?.planId,
  );
  const hasSubscription =
    v.billingType === "SUBSCRIPTION" || v.billingType === "BOTH";

  return (
    <div className="space-y-3">
      <Alert className="border-emerald-500/30 bg-emerald-500/10">
        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
        <AlertDescription className="text-xs text-emerald-900 dark:text-emerald-200">
          {mode === "create" ? (
            <>
              This customer will be created as <strong>Active</strong>{" "}
              immediately and can be billed at once.
              {hasSubscription
                ? " An initial subscription will also be saved as a Draft."
                : ""}
            </>
          ) : (
            "All modified fields will be logged to the customer's change history with before and after values."
          )}
        </AlertDescription>
      </Alert>

      <ReviewSection title="1. Identity" stepIndex={0} onJump={onJumpToStep}>
        <ReviewItem label="Registered Name" value={v.registeredName} />
        <ReviewItem label="Trade Name" value={v.tradeName || "—"} />
        <ReviewItem
          label="Customer Type"
          value={findLabel(CUSTOMER_TYPE_OPTIONS, v.customerType)}
        />
        <ReviewItem label="Registration No." value={v.registrationNo || "—"} />
        <ReviewItem label="Industry" value={v.industry || "—"} />
        <ReviewItem
          label="Line of Business / Year"
          value={
            [v.lineOfBusiness, v.yearInBusiness].filter(Boolean).join(" · ") ||
            "—"
          }
        />
      </ReviewSection>

      <ReviewSection
        title="2. Address & Geotag"
        stepIndex={1}
        onJump={onJumpToStep}
      >
        <ReviewItem
          label="Registered Address"
          value={formatAddressLine(v.registeredAddress)}
          span={2}
        />
        <ReviewItem
          label="Coordinates"
          value={
            v.latitude && v.longitude ? `${v.latitude}, ${v.longitude}` : "—"
          }
        />
        <ReviewItem
          label="Billing Address"
          value={
            v.billingSameAsRegistered
              ? "Same as registered address"
              : formatAddressLine(v.billingAddress)
          }
          span={3}
        />
      </ReviewSection>

      <ReviewSection title="3. Tax Profile" stepIndex={2} onJump={onJumpToStep}>
        <ReviewItem
          label="BIR Registration"
          value={findLabel(BIR_REGISTRATION_OPTIONS, v.birRegistration)}
        />
        <ReviewItem label="TIN" value={v.tin || "Not entered"} />
        <ReviewItem label="RDO Code" value={v.rdoCode || "—"} />
        <ReviewItem
          label="VAT Treatment"
          value={findLabel(VAT_TREATMENT_OPTIONS, v.vatTreatment)}
        />
        <ReviewItem
          label="Withholding Agent"
          value={
            v.isWithholdingAgent
              ? `Yes (${v.defaultAtc || "No default ATC"})`
              : "No"
          }
        />
        {v.vatTreatment === "ZERO_RATED" || v.vatTreatment === "EXEMPT" ? (
          <ReviewItem
            label="Exemption Basis & Validity"
            value={`${v.vatExemptionLegalBasis} (until ${v.vatCertificateValidUntil})`}
          />
        ) : null}
      </ReviewSection>

      <ReviewSection
        title="4. Accounts Payable Contact"
        stepIndex={3}
        onJump={onJumpToStep}
      >
        <ReviewItem
          label="Contact Person"
          value={
            [v.apContactName, v.apContactPosition]
              .filter(Boolean)
              .join(" · ") || "—"
          }
        />
        <ReviewItem label="Email" value={v.apContactEmail || "—"} />
        <ReviewItem label="Mobile No." value={v.apContactMobile || "—"} />
      </ReviewSection>

      <ReviewSection
        title="5. Billing & Payment"
        stepIndex={4}
        onJump={onJumpToStep}
      >
        <ReviewItem
          label="Billing Type"
          value={findLabel(BILLING_TYPE_OPTIONS, v.billingType)}
        />
        <ReviewItem
          label="Payment Terms"
          value={findLabel(PAYMENT_TERM_OPTIONS, v.paymentTerms)}
        />
        <ReviewItem
          label="Credit Limit"
          value={
            v.creditLimitPhp && Number(v.creditLimitPhp) > 0
              ? `₱${Number(v.creditLimitPhp).toLocaleString("en-PH", {
                  minimumFractionDigits: 2,
                })}`
              : "No limit"
          }
        />
        <ReviewItem
          label="Customer Discount"
          value={findLabel(DISCOUNT_MODE_OPTIONS, v.discountMode)}
        />
        <ReviewItem
          label="Overpayment Policy"
          value={findLabel(OVERPAYMENT_POLICY_OPTIONS, v.overpaymentPolicy)}
        />
        <ReviewItem
          label="Account Owner"
          value={owner ? owner.name : "Blank (not set)"}
        />
        <ReviewItem
          label="Penalty / Bounced Check"
          value={`${v.latePenaltyRatePct ? `${v.latePenaltyRatePct}%/mo` : "Default"} · ${
            v.returnedCheckChargePhp ? `₱${v.returnedCheckChargePhp}` : "Default"
          }`}
        />
        <ReviewItem
          label="Delivery / Partial Pay"
          value={`${findLabel(INVOICE_DELIVERY_OPTIONS, v.invoiceSoaDelivery)} · ${
            v.partialPaymentsAllowed ? "Partial allowed" : "Full payment only"
          }`}
          span={2}
        />
        {mode === "create" && hasSubscription && v.subscriptionDraft ? (
          <ReviewItem
            label="Initial Subscription Draft"
            value={`${plan?.name || v.subscriptionDraft.planId} · ${findLabel(
              SUBSCRIPTION_CYCLE_OPTIONS,
              v.subscriptionDraft.billingCycle,
            )} · Starts ${v.subscriptionDraft.startDate}`}
            span={3}
          />
        ) : null}
      </ReviewSection>
    </div>
  );
}
