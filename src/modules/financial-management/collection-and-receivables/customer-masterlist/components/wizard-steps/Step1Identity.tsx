"use client";

import * as React from "react";
import type { UseFormReturn } from "react-hook-form";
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
import { CUSTOMER_TYPE_OPTIONS, INDUSTRY_OPTIONS } from "../../types";
import type { CustomerFormValues } from "../../schemas/customerMasterlist.schema";

interface Step1IdentityProps {
  form: UseFormReturn<CustomerFormValues>;
}

export function Step1Identity({ form }: Step1IdentityProps) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="customerType"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Customer type</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={CUSTOMER_TYPE_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select customer type..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormDescription className="text-[11px]">
                Starts blank so entity classification is selected explicitly.
              </FormDescription>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="registrationNo"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                SEC / DTI / CDA Registration No.{" "}
                <span className="text-muted-foreground">(optional)</span>
              </FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="e.g., CS202012345"
                  className="h-9 font-mono text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField
          control={form.control}
          name="registeredName"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                Registered name <span className="text-destructive">*</span>
              </FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="Exact BIR-registered legal name"
                  className="h-9 text-xs"
                />
              </FormControl>
              <FormDescription className="text-[11px]">
                Printed on BIR Sales &amp; Service Invoices (RR 7-2024).
              </FormDescription>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="tradeName"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">
                Trade / store name{" "}
                <span className="text-muted-foreground">(DBA)</span>
              </FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="Operating or brand name (if different)"
                  className="h-9 text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <FormField
          control={form.control}
          name="industry"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Industry</FormLabel>
              <FormControl>
                <SearchableSelect
                  options={INDUSTRY_OPTIONS}
                  value={field.value || undefined}
                  onValueChange={field.onChange}
                  placeholder="Select industry..."
                  className="h-9 text-xs font-normal"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="lineOfBusiness"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Line of business</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  placeholder="e.g., Enterprise Software / Distribution"
                  className="h-9 text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="yearInBusiness"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs">Year established</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="e.g., 2018"
                  onChange={(e) =>
                    field.onChange(e.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                  className="h-9 font-mono text-xs"
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      </div>
    </div>
  );
}
