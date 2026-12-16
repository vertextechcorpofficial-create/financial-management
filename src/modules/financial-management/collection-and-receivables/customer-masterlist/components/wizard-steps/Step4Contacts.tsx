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
import type { CustomerFormValues } from "../../schemas/customerMasterlist.schema";

interface Step4ContactsProps {
  form: UseFormReturn<CustomerFormValues>;
}

export function Step4Contacts({ form }: Step4ContactsProps) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-muted/15 p-4">
        <div className="mb-3 space-y-0.5">
          <p className="text-xs font-semibold text-foreground">
            Accounts Payable (AP) Contact
          </p>
          <p className="text-[11px] text-muted-foreground">
            Primary recipient for invoices, Statements of Account, and
            collection follow-ups.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="apContactName"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Contact person name</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder="e.g., Maria Santos"
                    className="h-9 bg-background text-xs"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="apContactPosition"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Position / Role</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder="e.g., Accounts Payable Supervisor"
                    className="h-9 bg-background text-xs"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="apContactEmail"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Email address</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    {...field}
                    placeholder="ap@customercompany.com"
                    className="h-9 bg-background text-xs"
                  />
                </FormControl>
                <FormDescription className="text-[11px]">
                  Used when Statement of Account delivery is set to Email.
                </FormDescription>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="apContactMobile"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Mobile number</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder="09XXXXXXXXX"
                    maxLength={15}
                    onChange={(e) =>
                      field.onChange(
                        e.target.value.replace(/[^\d+\-\s]/g, "").slice(0, 15),
                      )
                    }
                    className="h-9 bg-background font-mono text-xs"
                  />
                </FormControl>
                <FormMessage className="text-xs" />
              </FormItem>
            )}
          />
        </div>
      </div>
    </div>
  );
}
