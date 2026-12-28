"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  BILLING_TYPE_OPTIONS,
  BIR_REGISTRATION_OPTIONS,
  type BillingType,
  type BirRegistrationType,
  type CustomerStatus,
} from "../types";

interface CustomerFilterBarProps {
  search: string;
  onSearchChange: (val: string) => void;
  status: "ALL" | CustomerStatus;
  onStatusChange: (val: "ALL" | CustomerStatus) => void;
  billingType: "ALL" | BillingType;
  onBillingTypeChange: (val: "ALL" | BillingType) => void;
  vatRegistration: "ALL" | BirRegistrationType;
  onVatRegistrationChange: (val: "ALL" | BirRegistrationType) => void;
  withOverdue: boolean;
  onWithOverdueChange: (val: boolean) => void;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
}

const BILLING_FILTER_OPTIONS = [
  { value: "ALL", label: "All billing types" },
  ...BILLING_TYPE_OPTIONS,
];

const VAT_FILTER_OPTIONS = [
  { value: "ALL", label: "All BIR registrations" },
  ...BIR_REGISTRATION_OPTIONS,
];

export function CustomerFilterBar({
  search,
  onSearchChange,
  status,
  onStatusChange,
  billingType,
  onBillingTypeChange,
  vatRegistration,
  onVatRegistrationChange,
  withOverdue,
  onWithOverdueChange,
  hasActiveFilters,
  onClearFilters,
}: CustomerFilterBarProps) {
  return (
    <div className="rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-2.5">
        {/* Search */}
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search name, trade name, code, TIN, or AP contact..."
            className="h-9 bg-background pl-8 text-xs"
          />
        </div>

        {/* Status — standard dropdown (not searchable per spec page 5) */}
        <Select
          value={status}
          onValueChange={(v) => onStatusChange(v as "ALL" | CustomerStatus)}
        >
          <SelectTrigger className="h-9 w-[140px] bg-background text-xs">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL" className="text-xs">
              All statuses
            </SelectItem>
            <SelectItem value="ACTIVE" className="text-xs">
              Active
            </SelectItem>
            <SelectItem value="INACTIVE" className="text-xs">
              Inactive
            </SelectItem>
          </SelectContent>
        </Select>

        {/* Billing type — searchable dropdown */}
        <div className="w-[185px]">
          <SearchableSelect
            options={BILLING_FILTER_OPTIONS}
            value={billingType}
            onValueChange={(v) =>
              onBillingTypeChange((v || "ALL") as "ALL" | BillingType)
            }
            placeholder="Billing type"
            className="h-9 bg-background text-xs font-normal"
          />
        </div>

        {/* VAT registration — searchable dropdown */}
        <div className="w-[185px]">
          <SearchableSelect
            options={VAT_FILTER_OPTIONS}
            value={vatRegistration}
            onValueChange={(v) =>
              onVatRegistrationChange(
                (v || "ALL") as "ALL" | BirRegistrationType,
              )
            }
            placeholder="VAT registration"
            className="h-9 bg-background text-xs font-normal"
          />
        </div>

        {/* With overdue invoices */}
        <div className="flex h-9 items-center gap-2 rounded-md border bg-background px-3">
          <Checkbox
            id="filter-with-overdue"
            checked={withOverdue}
            onCheckedChange={(checked) => onWithOverdueChange(checked === true)}
          />
          <Label
            htmlFor="filter-with-overdue"
            className="cursor-pointer text-xs font-normal select-none"
          >
            With overdue invoices
          </Label>
        </div>

        {/* Clear filters button once any filter is set */}
        {hasActiveFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClearFilters}
            className="h-9 cursor-pointer gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
            Clear filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}
