"use client";

import * as React from "react";
import type { UseFormReturn } from "react-hook-form";
import { Checkbox } from "@/components/ui/checkbox";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Switch } from "@/components/ui/switch";
import {
  BILLING_TYPE_OPTIONS,
  DISCOUNT_APPLIES_OPTIONS,
  DISCOUNT_MODE_OPTIONS,
  INVOICE_DELIVERY_OPTIONS,
  OVERPAYMENT_POLICY_OPTIONS,
  PAYMENT_TERM_OPTIONS,
  SUBSCRIPTION_CYCLE_OPTIONS,
  type AccountOwnerOption,
  type DiscountApplicableDoc,
  type SubscriptionPlanOption,
} from "../../types";
import type { CustomerFormValues } from "../../schemas/customerMasterlist.schema";
import { formatCentavosToPhp } from "../../utils/formatters";

interface Step5BillingPaymentProps {
  form: UseFormReturn<CustomerFormValues>;
  mode: "create" | "edit";
  accountOwners: AccountOwnerOption[];
  subscriptionPlans: SubscriptionPlanOption[];
}

export function Step5BillingPayment({
  form,
  mode,
  accountOwners,
  subscriptionPlans,
}: Step5BillingPaymentProps) {
  const billingType = form.watch("billingType");
  const discountMode = form.watch("discountMode");
  const discountAppliesTo = form.watch("discountAppliesTo");
  const selectedPlanId = form.watch("subscriptionDraft.planId");

  const hasSubscription =
    billingType === "SUBSCRIPTION" || billingType === "BOTH";

  const ownerOptions = React.useMemo(
    () =>
      accountOwners.map((o) => ({
        value: String(o.id),
        label: o.email ? `${o.name} (${o.email})` : o.name,
      })),
    [accountOwners],
  );

  const planOptions = React.useMemo(
    () =>
      subscriptionPlans.map((p) => ({
        value: p.id,
        label: p.isCustomPricing
          ? `${p.name} (Custom pricing)`
          : `${p.name} — ${formatCentavosToPhp(p.monthlyPriceCents)}/month`,
      })),
    [subscriptionPlans],
  );

  const chosenPlan = React.useMemo(
    () => subscriptionPlans.find((p) => p.id === selectedPlanId) || null,
    [subscriptionPlans, selectedPlanId],
  );

  const allowedCycleOptions = React.useMemo(() => {
    const allowed = chosenPlan?.allowedCycles;
    return SUBSCRIPTION_CYCLE_OPTIONS.filter(
      (c) => !allowed || allowed.includes(c.value),
    ).map((c) => ({
      value: c.value,
      label: c.label,
    }));
  }, [chosenPlan]);

  const toggleDiscountDoc = (doc: DiscountApplicableDoc, checked: boolean) => {
    const current = new Set(discountAppliesTo || []);
    if (checked) current.add(doc);
    else current.delete(doc);
    form.setValue("discountAppliesTo", Array.from(current), {
      shouldValidate: true,
    });
  };

  return (
    <div className="space-y-4">
      {/* Row 1: Billing Type, Payment Terms, Credit Limit */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FormField
          control={form.control}
          name="billingType"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                Billing type <span className="text-destructive">*</span>
              </FormLabel>
              <FormControl>
                <SearchableSelect
                  options={BILLING_TYPE_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select billing type..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="paymentTerms"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Payment terms</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={PAYMENT_TERM_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select payment terms..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="creditLimitPhp"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Credit limit (₱)</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  inputMode="decimal"
                  placeholder="Blank or 0 = no limit"
                  className="h-9 font-mono text-xs"
                />
              </FormControl>
              <FormDescription className="text-[11px]">
                Blocks one-time invoices pushing open AR past limit.
              </FormDescription>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      {/* Row 2: Customer Discount */}
      <div className="space-y-3 rounded-xl border bg-muted/15 p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="discountMode"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Customer discount type</FormLabel>
                <FormControl>
                  <SearchableSelect
                    options={DISCOUNT_MODE_OPTIONS}
                    value={field.value || undefined}
                    onValueChange={(v) => {
                      field.onChange(v);
                      if (v === "NONE" || !v) {
                        form.setValue("discountValue", "");
                        form.setValue("discountAppliesTo", []);
                      } else if (
                        (form.getValues("discountAppliesTo") || []).length === 0
                      ) {
                        form.setValue("discountAppliesTo", ["SALES"]);
                      }
                    }}
                    placeholder="Select discount rule..."
                    className="h-9 bg-background text-xs font-normal"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />

          {discountMode === "PERCENT" || discountMode === "FIXED" ? (
            <FormField
              control={form.control}
              name="discountValue"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">
                    {discountMode === "PERCENT"
                      ? "Line discount (%)"
                      : "Line discount amount (₱)"}{" "}
                    <span className="text-destructive">*</span>
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      inputMode="decimal"
                      placeholder={
                        discountMode === "PERCENT" ? "e.g., 5" : "e.g., 250.00"
                      }
                      className="h-9 bg-background font-mono text-xs"
                    />
                  </FormControl>
                  <FormMessage className="text-xs" />
                </FormItem>
              )}
            />
          ) : null}
        </div>

        {discountMode === "PERCENT" || discountMode === "FIXED" ? (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">
              Applies to invoice types:
            </p>
            <div className="flex flex-wrap items-center gap-4">
              {DISCOUNT_APPLIES_OPTIONS.map((opt) => {
                const checked = (discountAppliesTo || []).includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className="flex cursor-pointer items-center gap-2 text-xs"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(c) =>
                        toggleDiscountDoc(opt.value, c === true)
                      }
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {/* Row 3: Overpayment, Penalty, Returned Check */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="overpaymentPolicy"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Overpayment policy</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={OVERPAYMENT_POLICY_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select overpayment policy..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="smallOverpaymentThresholdPhp"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                Small-overpayment threshold to other income (₱)
              </FormLabel>
              <FormControl>
                <Input
                  {...field}
                  inputMode="decimal"
                  placeholder="Optional (e.g., 10.00)"
                  className="h-9 font-mono text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="latePenaltyRatePct"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                Late-payment penalty (% per month)
              </FormLabel>
              <FormControl>
                <Input
                  {...field}
                  inputMode="decimal"
                  placeholder="Blank = system default (2%/mo)"
                  className="h-9 font-mono text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="returnedCheckChargePhp"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                Returned-check charge (₱)
              </FormLabel>
              <FormControl>
                <Input
                  {...field}
                  inputMode="decimal"
                  placeholder="Billed as debit memo on dishonored check"
                  className="h-9 font-mono text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      {/* Row 4: Delivery, Account Owner, Partial Payments */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="invoiceSoaDelivery"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                Invoice &amp; SOA delivery
              </FormLabel>
              <FormControl>
                <SearchableSelect
                  options={INVOICE_DELIVERY_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select delivery channel..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="accountOwnerId"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Account owner</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={ownerOptions}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select account owner..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      <FormField
        control={form.control}
        name="partialPaymentsAllowed"
        render={({ field }) => (
          <FormItem className="flex flex-row items-center justify-between gap-4 space-y-0 rounded-xl border bg-card p-3.5">
            <div className="space-y-0.5">
              <FormLabel className="text-xs font-semibold">
                Partial payments allowed
              </FormLabel>
              <FormDescription className="text-[11px]">
                When off, open shortages cannot be left on an invoice during
                Collection Posting.
              </FormDescription>
            </div>
            <FormControl>
              <Switch
                checked={field.value}
                onCheckedChange={field.onChange}
              />
            </FormControl>
          </FormItem>
        )}
      />

      {/* Conditional Subscription Setup */}
      {hasSubscription ? (
        <div className="space-y-3 rounded-xl border border-teal-500/30 bg-teal-500/5 p-4">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-foreground">
              {mode === "create"
                ? "Initial Draft Subscription & Recurring Policy"
                : "Recurring Subscription Policy"}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {mode === "create"
                ? "Because subscription billing is selected, the customer's first subscription will be created automatically as a Draft."
                : "Controls suspension grace period and automatic credit offset on subscription billing runs."}
            </p>
          </div>

          {mode === "create" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField
                control={form.control}
                name="subscriptionDraft.planId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">
                      Subscription plan{" "}
                      <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={planOptions}
                        value={field.value || undefined}
                        onValueChange={(v) => {
                          field.onChange(v);
                          const p = subscriptionPlans.find((item) => item.id === v);
                          if (p && p.allowedCycles.length > 0) {
                            form.setValue(
                              "subscriptionDraft.billingCycle",
                              p.allowedCycles[0],
                            );
                          }
                        }}
                        placeholder="Select active plan..."
                        className="h-9 bg-background text-xs font-normal"
                      />
                    </FormControl>
                    <FormMessage className="text-xs" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="subscriptionDraft.billingCycle"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">
                      Billing cycle <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <SearchableSelect
                        options={allowedCycleOptions}
                        value={field.value || undefined}
                        onValueChange={field.onChange}
                        placeholder="Select cycle..."
                        className="h-9 bg-background text-xs font-normal"
                      />
                    </FormControl>
                    <FormMessage className="text-xs" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="subscriptionDraft.startDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">
                      Start date <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="date"
                        {...field}
                        className="h-9 bg-background text-xs"
                      />
                    </FormControl>
                    <FormMessage className="text-xs" />
                  </FormItem>
                )}
              />
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField
              control={form.control}
              name={
                mode === "create"
                  ? "subscriptionDraft.gracePeriodDays"
                  : "gracePeriodDays"
              }
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">
                    Grace period before suspension (days)
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      inputMode="numeric"
                      placeholder="Default: 7 days"
                      onChange={(e) => {
                        const clean = e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 3);
                        field.onChange(clean);
                        if (mode === "create") {
                          form.setValue("gracePeriodDays", clean);
                        }
                      }}
                      className="h-9 bg-background font-mono text-xs"
                    />
                  </FormControl>
                  <FormMessage className="text-xs" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name={
                mode === "create"
                  ? "subscriptionDraft.autoApplyCredits"
                  : "autoApplyCredits"
              }
              render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between gap-3 space-y-0 rounded-lg border bg-background p-3">
                  <div className="space-y-0.5">
                    <FormLabel className="text-xs font-medium">
                      Auto-apply customer credits
                    </FormLabel>
                    <FormDescription className="text-[11px]">
                      Automatically offset available credits on subscription
                      billing runs.
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={Boolean(field.value)}
                      onCheckedChange={(c) => {
                        field.onChange(c);
                        if (mode === "create") {
                          form.setValue("autoApplyCredits", c);
                        }
                      }}
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
