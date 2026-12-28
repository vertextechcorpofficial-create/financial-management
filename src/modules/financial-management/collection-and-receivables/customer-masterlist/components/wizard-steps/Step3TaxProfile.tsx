"use client";

import * as React from "react";
import type { UseFormReturn } from "react-hook-form";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  BIR_REGISTRATION_OPTIONS,
  COMMON_RDO_OPTIONS,
  VAT_TREATMENT_OPTIONS,
  type AtcRateOption,
} from "../../types";
import type { CustomerFormValues } from "../../schemas/customerMasterlist.schema";
import { formatTinInput, normalizeTinOnBlur } from "../../utils/formatters";

interface Step3TaxProfileProps {
  form: UseFormReturn<CustomerFormValues>;
  atcOptions: AtcRateOption[];
}

export function Step3TaxProfile({ form, atcOptions }: Step3TaxProfileProps) {
  const birRegistration = form.watch("birRegistration");
  const tin = form.watch("tin");
  const vatTreatment = form.watch("vatTreatment");
  const isWithholdingAgent = form.watch("isWithholdingAgent");

  const requiresExemptionDocs =
    vatTreatment === "ZERO_RATED" || vatTreatment === "EXEMPT";

  const atcSelectOptions = React.useMemo(
    () =>
      atcOptions.map((a) => ({
        value: a.code,
        label: a.label,
      })),
    [atcOptions],
  );

  return (
    <div className="space-y-4">
      {birRegistration === "VAT_REGISTERED" && !tin.trim() ? (
        <Alert className="border-amber-500/40 bg-amber-500/10">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <AlertDescription className="text-xs text-amber-800 dark:text-amber-200">
            RR 7-2024 notice: Sales of ₱1,000 or more to a VAT-registered buyer
            without a TIN will be flagged on invoice posting.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FormField
          control={form.control}
          name="birRegistration"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">BIR registration</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={BIR_REGISTRATION_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={(v) => {
                    field.onChange(v);
                    if (v === "VAT_REGISTERED" && !form.getValues("vatTreatment")) {
                      form.setValue("vatTreatment", "VATABLE");
                    }
                  }}
                  placeholder="Select BIR status..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="tin"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                TIN &amp; Branch Code{" "}
                <span className="text-muted-foreground">(optional)</span>
              </FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="000-000-000-00000"
                  maxLength={17}
                  onChange={(e) =>
                    field.onChange(formatTinInput(e.target.value))
                  }
                  onBlur={(e) =>
                    field.onChange(normalizeTinOnBlur(e.target.value))
                  }
                  className="h-9 font-mono text-xs"
                />
              </FormControl>
              <FormDescription className="text-[11px]">
                9-digit TIN + 5-digit branch code (defaults to 00000 on blur).
              </FormDescription>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="rdoCode"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">RDO Code</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={COMMON_RDO_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select RDO..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      {/* VAT Treatment */}
      <div className="space-y-3 rounded-xl border bg-muted/15 p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <FormField
            control={form.control}
            name="vatTreatment"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">
                  VAT treatment of sales to customer
                </FormLabel>
                <FormControl>
                  <SearchableSelect
                    options={VAT_TREATMENT_OPTIONS}
                    value={field.value || undefined}
                    onValueChange={field.onChange}
                    placeholder="Select VAT treatment..."
                    className="h-9 bg-background text-xs font-normal"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />

          {requiresExemptionDocs ? (
            <>
              <FormField
                control={form.control}
                name="vatExemptionLegalBasis"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">
                      Legal basis / certificate no.{" "}
                      <span className="text-destructive">*</span>
                    </FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder="e.g., PEZA Cert. / BOI / Senior / Diplomatic"
                        className="h-9 bg-background text-xs"
                      />
                    </FormControl>
                    <FormMessage className="text-xs" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="vatCertificateValidUntil"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs">
                      Certificate valid until{" "}
                      <span className="text-destructive">*</span>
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
            </>
          ) : null}
        </div>
      </div>

      {/* Withholding Agent & ATC */}
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <FormField
          control={form.control}
          name="isWithholdingAgent"
          render={({ field }) => (
            <FormItem className="flex flex-row items-center justify-between gap-4 space-y-0">
              <div className="space-y-0.5">
                <FormLabel className="text-xs font-semibold">
                  Creditable Withholding Tax (CWT) Agent
                </FormLabel>
                <FormDescription className="text-[11px]">
                  Enable if this customer deducts CWT and issues BIR Form 2307
                  certificates on payment.
                </FormDescription>
              </div>
              <FormControl>
                <Switch
                  checked={field.value}
                  onCheckedChange={(checked) => {
                    field.onChange(checked);
                    if (!checked) form.setValue("defaultAtc", "");
                  }}
                />
              </FormControl>
            </FormItem>
          )}
        />

        {isWithholdingAgent ? (
          <FormField
            control={form.control}
            name="defaultAtc"
            render={({ field }) => (
              <FormItem className="pt-2">
                <FormLabel className="text-xs">Default ATC</FormLabel>
                <FormControl>
                  <SearchableSelect
                    options={atcSelectOptions}
                    value={field.value || undefined}
                    onValueChange={field.onChange}
                    placeholder="Select default ATC code..."
                    className="h-9 text-xs font-normal"
                  />
                </FormControl>
                <FormDescription className="text-[11px]">
                  Used by Collection Entry to suggest CWT amounts and match Form
                  2307 schedules.
                </FormDescription>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />
        ) : null}
      </div>
    </div>
  );
}
