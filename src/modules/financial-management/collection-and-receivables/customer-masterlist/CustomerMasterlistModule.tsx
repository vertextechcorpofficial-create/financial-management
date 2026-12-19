"use client";

import * as React from "react";
import {
  AlertCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  AlertTriangle,
  Wallet,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useCustomerMasterlist } from "./hooks/useCustomerMasterlist";
import { CustomerFilterBar } from "./components/CustomerFilterBar";
import { CustomerMasterlistTable } from "./components/CustomerMasterlistTable";
import { CustomerProfileSheet } from "./components/CustomerProfileSheet";
import { CustomerRegistrationWizardDialog } from "./components/CustomerRegistrationWizardDialog";
import {
  DeactivateCustomerDialog,
  type StatusToggleTarget,
} from "./components/DeactivateCustomerDialog";
import { fetchCustomerProfile } from "./providers/fetchProvider";
import type { CustomerFullProfile, CustomerMasterlistRow } from "./types";
import { formatCentavosToPhp, formatIsoDateDisplay } from "./utils/formatters";
import { toast } from "sonner";

export default function CustomerMasterlistModule() {
  const cm = useCustomerMasterlist();

  const [wizardOpen, setWizardOpen] = React.useState(false);
  const [wizardMode, setWizardMode] = React.useState<"create" | "edit">("create");
  const [editProfile, setEditProfile] = React.useState<CustomerFullProfile | null>(
    null,
  );
  const [statusTarget, setStatusTarget] =
    React.useState<StatusToggleTarget | null>(null);
  const [statusDialogOpen, setStatusDialogOpen] = React.useState(false);

  const handleOpenCreate = () => {
    setWizardMode("create");
    setEditProfile(null);
    setWizardOpen(true);
  };

  const handleOpenEditFromProfile = (profile: CustomerFullProfile) => {
    setWizardMode("edit");
    setEditProfile(profile);
    setWizardOpen(true);
  };

  const handleOpenEditFromRow = async (customerId: number) => {
    try {
      const profile = await fetchCustomerProfile(customerId);
      setWizardMode("edit");
      setEditProfile(profile);
      setWizardOpen(true);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Unable to load customer details for editing.",
      );
    }
  };

  const handleToggleStatusFromRow = (row: CustomerMasterlistRow) => {
    setStatusTarget({
      id: row.id,
      registeredName: row.registeredName,
      customerCode: row.customerCode,
      status: row.status,
      liveSubscriptionCount: row.liveSubscriptionCount,
    });
    setStatusDialogOpen(true);
  };

  const handleToggleStatusFromProfile = (target: StatusToggleTarget) => {
    setStatusTarget(target);
    setStatusDialogOpen(true);
  };

  const handleWizardSuccess = async (customerId: number) => {
    await cm.refreshAll();
    if (cm.selectedCustomerId === customerId) {
      await cm.openProfile(customerId);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Customer masterlist
          </h1>
          <p className="text-xs text-muted-foreground">
            {cm.businessDate
              ? `${formatIsoDateDisplay(cm.businessDate)} · `
              : ""}
            Single source of truth for BIR tax profiles, PSGC addresses, credit
            limits &amp; commercial terms
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={cm.loading || cm.refreshing}
            onClick={() => void cm.refreshAll()}
            className="h-9 cursor-pointer gap-2 bg-background text-xs font-normal"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-muted-foreground ${
                cm.refreshing ? "animate-spin" : ""
              }`}
            />
            <span>Refresh</span>
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={handleOpenCreate}
            className="h-9 cursor-pointer gap-1.5 bg-teal-600 text-xs text-white hover:bg-teal-700"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New customer</span>
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      {cm.loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-[92px] animate-pulse rounded-xl" />
          <Skeleton className="h-[92px] animate-pulse rounded-xl" />
          <Skeleton className="h-[92px] animate-pulse rounded-xl" />
          <Skeleton className="h-[92px] animate-pulse rounded-xl" />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border bg-card p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Active Customers</span>
              <Users className="h-4 w-4 text-teal-600" />
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums">
              {cm.kpis.activeCustomers.toLocaleString()}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {cm.kpis.totalCustomers.toLocaleString()} total ·{" "}
              {cm.kpis.inactiveCustomers.toLocaleString()} inactive
            </p>
          </div>

          <div className="rounded-xl border bg-card p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Withholding Agents (2307)</span>
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums">
              {cm.kpis.withholdingAgentCount.toLocaleString()}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Customers with default CWT / ATC profile
            </p>
          </div>

          <div className="rounded-xl border bg-card p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>With Overdue Invoices</span>
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums">
              {cm.kpis.withOverdueCount.toLocaleString()}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Accounts with past-due open principal
            </p>
          </div>

          <div className="rounded-xl border bg-card p-3.5 shadow-xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Total Open AR</span>
              <Wallet className="h-4 w-4 text-sky-600" />
            </div>
            <div className="mt-1 text-xl font-bold tabular-nums">
              {formatCentavosToPhp(cm.kpis.totalOpenArCents)}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Across all active &amp; inactive debtors
            </p>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <CustomerFilterBar
        search={cm.searchInput}
        onSearchChange={cm.setSearchInput}
        status={cm.status}
        onStatusChange={cm.setStatus}
        billingType={cm.billingType}
        onBillingTypeChange={cm.setBillingType}
        vatRegistration={cm.vatRegistration}
        onVatRegistrationChange={cm.setVatRegistration}
        withOverdue={cm.withOverdue}
        onWithOverdueChange={cm.setWithOverdue}
        hasActiveFilters={cm.hasActiveFilters}
        onClearFilters={cm.clearFilters}
      />

      {/* Error */}
      {cm.error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Unable to load customer masterlist</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{cm.error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 cursor-pointer gap-1.5 text-xs"
              onClick={() => void cm.refreshAll()}
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Table or Loading Skeleton */}
      {cm.loading ? (
        <div className="space-y-2 rounded-xl border bg-card p-4">
          <Skeleton className="h-10 w-full animate-pulse" />
          <Skeleton className="h-12 w-full animate-pulse" />
          <Skeleton className="h-12 w-full animate-pulse" />
          <Skeleton className="h-12 w-full animate-pulse" />
          <Skeleton className="h-12 w-full animate-pulse" />
        </div>
      ) : (
        <CustomerMasterlistTable
          rows={cm.rows}
          page={cm.page}
          pageSize={cm.pageSize}
          total={cm.total}
          totalPages={cm.totalPages}
          onPageChange={cm.setPage}
          onSelectCustomer={(id) => void cm.openProfile(id)}
          onEditCustomer={(id) => void handleOpenEditFromRow(id)}
          onToggleStatus={handleToggleStatusFromRow}
        />
      )}

      {/* 6-Step Registration / Edit Wizard */}
      <CustomerRegistrationWizardDialog
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        mode={wizardMode}
        editProfile={editProfile}
        lookups={cm.lookups}
        onSuccess={(id) => void handleWizardSuccess(id)}
      />

      {/* Customer Profile Drawer */}
      <CustomerProfileSheet
        open={cm.selectedCustomerId !== null}
        onOpenChange={(open) => {
          if (!open) cm.closeProfile();
        }}
        profile={cm.selectedProfile}
        loading={cm.profileLoading}
        error={cm.profileError}
        onEdit={handleOpenEditFromProfile}
        onToggleStatus={handleToggleStatusFromProfile}
      />

      {/* Deactivate / Reactivate Confirmation */}
      <DeactivateCustomerDialog
        target={statusTarget}
        open={statusDialogOpen}
        onOpenChange={setStatusDialogOpen}
        onSuccess={() => void cm.refreshAll()}
      />
    </div>
  );
}
