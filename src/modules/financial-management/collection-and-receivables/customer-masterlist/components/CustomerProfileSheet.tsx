"use client";

import * as React from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  History,
  MapPin,
  Pencil,
  Power,
  ShieldAlert,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  BILLING_TYPE_OPTIONS,
  BIR_REGISTRATION_OPTIONS,
  CUSTOMER_TYPE_OPTIONS,
  DISCOUNT_MODE_OPTIONS,
  INVOICE_DELIVERY_OPTIONS,
  OVERPAYMENT_POLICY_OPTIONS,
  PAYMENT_TERM_OPTIONS,
  VAT_TREATMENT_OPTIONS,
  type CustomerFullProfile,
} from "../types";
import {
  formatAddressLine,
  formatCentavosToPhp,
  formatDateTimeDisplay,
  formatIsoDateDisplay,
} from "../utils/formatters";
import type { StatusToggleTarget } from "./DeactivateCustomerDialog";

interface CustomerProfileSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: CustomerFullProfile | null;
  loading: boolean;
  error: string | null;
  onEdit: (profile: CustomerFullProfile) => void;
  onToggleStatus: (target: StatusToggleTarget) => void;
}

function labelFor<T extends string>(
  list: Array<{ value: T; label: string }>,
  val: T | null | undefined,
): string {
  if (!val) return "—";
  return list.find((item) => item.value === val)?.label || val;
}

function FieldPair({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="space-y-0.5">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd
        className={`text-xs font-medium text-foreground ${
          mono ? "font-mono" : ""
        }`}
      >
        {value || "—"}
      </dd>
    </div>
  );
}

function TabPagination({
  page,
  totalItems,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}) {
  if (totalItems <= pageSize) return null;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);

  return (
    <div className="flex items-center justify-between border-t bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
      <span>
        Showing <span className="font-medium text-foreground">{start}</span>–
        <span className="font-medium text-foreground">{end}</span> of{" "}
        <span className="font-medium text-foreground">{totalItems}</span>
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="h-7 cursor-pointer gap-1 px-2 text-xs"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Prev
        </Button>
        <span className="px-1.5 tabular-nums">
          {page} / {totalPages}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="h-7 cursor-pointer gap-1 px-2 text-xs"
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

const TAB_PAGE_SIZE = 10;

export function CustomerProfileSheet({
  open,
  onOpenChange,
  profile,
  loading,
  error,
  onEdit,
  onToggleStatus,
}: CustomerProfileSheetProps) {
  const [invoicesPage, setInvoicesPage] = React.useState(1);
  const [receiptsPage, setReceiptsPage] = React.useState(1);
  const [creditsPage, setCreditsPage] = React.useState(1);
  const [historyPage, setHistoryPage] = React.useState(1);

  React.useEffect(() => {
    setInvoicesPage(1);
    setReceiptsPage(1);
    setCreditsPage(1);
    setHistoryPage(1);
  }, [profile?.id]);

  const pagedInvoices = React.useMemo(() => {
    if (!profile) return [];
    const start = (invoicesPage - 1) * TAB_PAGE_SIZE;
    return profile.invoices.slice(start, start + TAB_PAGE_SIZE);
  }, [profile, invoicesPage]);

  const pagedReceipts = React.useMemo(() => {
    if (!profile) return [];
    const start = (receiptsPage - 1) * TAB_PAGE_SIZE;
    return profile.receipts.slice(start, start + TAB_PAGE_SIZE);
  }, [profile, receiptsPage]);

  const pagedCredits = React.useMemo(() => {
    if (!profile) return [];
    const start = (creditsPage - 1) * TAB_PAGE_SIZE;
    return profile.creditItems.slice(start, start + TAB_PAGE_SIZE);
  }, [profile, creditsPage]);

  const pagedHistory = React.useMemo(() => {
    if (!profile) return [];
    const start = (historyPage - 1) * TAB_PAGE_SIZE;
    return profile.history.slice(start, start + TAB_PAGE_SIZE);
  }, [profile, historyPage]);
  const liveSubCount = React.useMemo(() => {
    if (!profile) return 0;
    return profile.subscriptions.filter((s) =>
      ["Active", "Past Due", "Suspended"].includes(s.status),
    ).length;
  }, [profile]);

  const formatDiscountSummary = (p: CustomerFullProfile) => {
    if (!p.discountMode || p.discountMode === "NONE") return "No discount";
    const base = labelFor(DISCOUNT_MODE_OPTIONS, p.discountMode);
    if (p.discountMode === "PERCENT" && p.discountValueCentsOrBps != null) {
      return `${(p.discountValueCentsOrBps / 100).toFixed(2)}% per line (${
        p.discountAppliesTo.join(", ") || "All"
      })`;
    }
    if (p.discountMode === "FIXED" && p.discountValueCentsOrBps != null) {
      return `${formatCentavosToPhp(p.discountValueCentsOrBps)} per line (${
        p.discountAppliesTo.join(", ") || "All"
      })`;
    }
    return base;
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl"
      >
        <SheetHeader className="border-b bg-muted/20 px-6 py-4">
          {loading && !profile ? (
            <div className="space-y-2">
              <SheetTitle className="sr-only">
                Loading customer profile
              </SheetTitle>
              <Skeleton className="h-6 w-64" />
              <Skeleton className="h-4 w-40" />
            </div>
          ) : profile ? (
            <div className="flex flex-wrap items-start justify-between gap-3 pr-6">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle className="text-base font-bold">
                    {profile.registeredName}
                  </SheetTitle>
                  {profile.status === "ACTIVE" ? (
                    <Badge className="bg-emerald-600/15 text-[11px] text-emerald-700 dark:text-emerald-300">
                      Active
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="text-[11px]">
                      Inactive
                    </Badge>
                  )}
                  {profile.creditHold ? (
                    <Badge
                      variant="destructive"
                      className="gap-1 text-[11px]"
                    >
                      <ShieldAlert className="h-3 w-3" />
                      Credit Hold
                    </Badge>
                  ) : null}
                </div>
                <SheetDescription className="text-xs">
                  <span className="font-mono">{profile.customerCode}</span>
                  {profile.tradeName &&
                  profile.tradeName !== profile.registeredName
                    ? ` · Trade name: ${profile.tradeName}`
                    : ""}
                  {profile.tinFormatted ? ` · TIN ${profile.tinFormatted}` : ""}
                </SheetDescription>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onEdit(profile)}
                  className="h-8 cursor-pointer gap-1.5 text-xs"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    onToggleStatus({
                      id: profile.id,
                      registeredName: profile.registeredName,
                      customerCode: profile.customerCode,
                      status: profile.status,
                      liveSubscriptionCount: liveSubCount,
                    })
                  }
                  className="h-8 cursor-pointer gap-1.5 text-xs"
                >
                  <Power className="h-3.5 w-3.5" />
                  {profile.status === "ACTIVE" ? "Deactivate" : "Reactivate"}
                </Button>
              </div>
            </div>
          ) : (
            <SheetTitle className="text-base">Customer profile</SheetTitle>
          )}
        </SheetHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 p-6">
            {error ? (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            ) : null}

            {loading && !profile ? (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  <Skeleton className="h-20 rounded-xl" />
                  <Skeleton className="h-20 rounded-xl" />
                  <Skeleton className="h-20 rounded-xl" />
                </div>
                <Skeleton className="h-64 rounded-xl" />
              </div>
            ) : profile ? (
              <>
                {profile.status === "INACTIVE" && profile.deactivationReason ? (
                  <Alert>
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription className="text-xs">
                      <span className="font-semibold">Deactivated:</span>{" "}
                      {profile.deactivationReason}
                      {profile.deactivatedAt
                        ? ` (${formatDateTimeDisplay(profile.deactivatedAt)})`
                        : ""}
                    </AlertDescription>
                  </Alert>
                ) : null}

                {/* KPI Summary Cards */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border bg-muted/20 p-3">
                    <p className="text-[11px] text-muted-foreground">Open AR</p>
                    <p className="mt-0.5 text-base font-bold tabular-nums">
                      {formatCentavosToPhp(profile.openArCents)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Limit:{" "}
                      {profile.creditLimitCents && profile.creditLimitCents > 0
                        ? formatCentavosToPhp(profile.creditLimitCents)
                        : "No limit"}
                    </p>
                  </div>

                  <div className="rounded-xl border bg-muted/20 p-3">
                    <p className="text-[11px] text-muted-foreground">
                      Overdue Principal
                    </p>
                    <p
                      className={`mt-0.5 text-base font-bold tabular-nums ${
                        profile.overdueArCents > 0
                          ? "text-destructive"
                          : "text-foreground"
                      }`}
                    >
                      {formatCentavosToPhp(profile.overdueArCents)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Terms:{" "}
                      {labelFor(PAYMENT_TERM_OPTIONS, profile.paymentTerms)}
                    </p>
                  </div>

                  <div className="rounded-xl border bg-muted/20 p-3">
                    <p className="text-[11px] text-muted-foreground">
                      Customer Credit Balance
                    </p>
                    <p className="mt-0.5 text-base font-bold text-teal-600 tabular-nums dark:text-teal-400">
                      {formatCentavosToPhp(profile.unappliedCreditBalanceCents)}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {profile.creditItems.length} unapplied credit item(s)
                    </p>
                  </div>
                </div>

                {/* Profile Tabs: Overview, Invoices, Receipts, Credit Balance, History */}
                <Tabs defaultValue="overview" className="w-full">
                  <TabsList className="grid w-full grid-cols-5">
                    <TabsTrigger value="overview" className="text-xs">
                      Overview
                    </TabsTrigger>
                    <TabsTrigger value="invoices" className="text-xs">
                      Invoices ({profile.invoices.length})
                    </TabsTrigger>
                    <TabsTrigger value="receipts" className="text-xs">
                      Receipts ({profile.receipts.length})
                    </TabsTrigger>
                    <TabsTrigger value="credits" className="text-xs">
                      Credits ({profile.creditItems.length})
                    </TabsTrigger>
                    <TabsTrigger value="history" className="text-xs">
                      History ({profile.history.length})
                    </TabsTrigger>
                  </TabsList>

                  {/* 1. OVERVIEW TAB */}
                  <TabsContent value="overview" className="mt-4 space-y-4">
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                          Identity &amp; Accounts Payable Contact
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                          <FieldPair
                            label="Customer Type"
                            value={labelFor(
                              CUSTOMER_TYPE_OPTIONS,
                              profile.customerType,
                            )}
                          />
                          <FieldPair
                            label="SEC / DTI / CDA Reg. No."
                            value={profile.registrationNo}
                            mono
                          />
                          <FieldPair
                            label="Year in Business"
                            value={profile.yearInBusiness}
                          />
                          <FieldPair
                            label="Industry"
                            value={profile.industry}
                          />
                          <FieldPair
                            label="Line of Business"
                            value={profile.lineOfBusiness}
                          />
                          <FieldPair
                            label="Account Owner"
                            value={profile.accountOwnerName}
                          />
                          <FieldPair
                            label="AP Contact Person"
                            value={
                              profile.apContactName
                                ? `${profile.apContactName}${
                                    profile.apContactPosition
                                      ? ` (${profile.apContactPosition})`
                                      : ""
                                  }`
                                : null
                            }
                          />
                          <FieldPair
                            label="AP Email"
                            value={profile.apContactEmail}
                          />
                          <FieldPair
                            label="AP Mobile No."
                            value={profile.apContactMobile}
                            mono
                          />
                        </dl>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                          Address &amp; Geotag
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <FieldPair
                            label="Registered Address"
                            value={formatAddressLine(profile.registeredAddress)}
                          />
                          <FieldPair
                            label="Billing Address"
                            value={
                              profile.billingSameAsRegistered
                                ? "Same as registered address"
                                : formatAddressLine(profile.billingAddress)
                            }
                          />
                          <FieldPair
                            label="Landmark"
                            value={profile.registeredAddress.landmark}
                          />
                          <FieldPair
                            label="Coordinates"
                            value={
                              profile.latitude !== null &&
                              profile.longitude !== null
                                ? `${profile.latitude}, ${profile.longitude}`
                                : null
                            }
                            mono
                          />
                        </dl>
                        {profile.googleMapsLink ? (
                          <a
                            href={profile.googleMapsLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-600 hover:underline dark:text-teal-400"
                          >
                            <MapPin className="h-3.5 w-3.5" />
                            Open pinned location in Google Maps
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : null}
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                          BIR Tax Profile &amp; Commercial Policy
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                          <FieldPair
                            label="BIR Registration"
                            value={labelFor(
                              BIR_REGISTRATION_OPTIONS,
                              profile.birRegistration,
                            )}
                          />
                          <FieldPair
                            label="TIN (with Branch Code)"
                            value={profile.tinFormatted}
                            mono
                          />
                          <FieldPair
                            label="RDO Code"
                            value={profile.rdoCode}
                            mono
                          />
                          <FieldPair
                            label="VAT Treatment"
                            value={labelFor(
                              VAT_TREATMENT_OPTIONS,
                              profile.vatTreatment,
                            )}
                          />
                          <FieldPair
                            label="Legal Basis / Exemption"
                            value={profile.vatExemptionLegalBasis}
                          />
                          <FieldPair
                            label="Certificate Validity"
                            value={formatIsoDateDisplay(
                              profile.vatCertificateValidUntil,
                            )}
                          />
                          <FieldPair
                            label="Withholding Agent / ATC"
                            value={
                              profile.isWithholdingAgent
                                ? `Yes${
                                    profile.defaultAtc
                                      ? ` (${profile.defaultAtc})`
                                      : ""
                                  }`
                                : "No"
                            }
                          />
                          <FieldPair
                            label="Billing Type"
                            value={labelFor(
                              BILLING_TYPE_OPTIONS,
                              profile.billingType,
                            )}
                          />
                          <FieldPair
                            label="Partial Payments"
                            value={
                              profile.partialPaymentsAllowed
                                ? "Allowed"
                                : "Full-payment only"
                            }
                          />
                          <FieldPair
                            label="Customer Discount"
                            value={formatDiscountSummary(profile)}
                          />
                          <FieldPair
                            label="Overpayment Policy"
                            value={labelFor(
                              OVERPAYMENT_POLICY_OPTIONS,
                              profile.overpaymentPolicy,
                            )}
                          />
                          <FieldPair
                            label="Small Overpayment Threshold"
                            value={formatCentavosToPhp(
                              profile.smallOverpaymentThresholdCents,
                            )}
                          />
                          <FieldPair
                            label="Late-Payment Penalty"
                            value={
                              profile.latePenaltyRateBps != null
                                ? `${(profile.latePenaltyRateBps / 100).toFixed(
                                    2,
                                  )}% / month`
                                : null
                            }
                          />
                          <FieldPair
                            label="Returned-Check Charge"
                            value={formatCentavosToPhp(
                              profile.returnedCheckChargeCents,
                            )}
                          />
                          <FieldPair
                            label="Invoice & SOA Delivery"
                            value={labelFor(
                              INVOICE_DELIVERY_OPTIONS,
                              profile.invoiceSoaDelivery,
                            )}
                          />
                        </dl>
                      </CardContent>
                    </Card>

                    {profile.subscriptions.length > 0 ? (
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                            Subscriptions ({profile.subscriptions.length})
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="p-0">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="text-xs">
                                  Subscription No.
                                </TableHead>
                                <TableHead className="text-xs">Plan</TableHead>
                                <TableHead className="text-xs">Cycle</TableHead>
                                <TableHead className="text-right text-xs">
                                  Amount
                                </TableHead>
                                <TableHead className="text-xs">
                                  Status
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {profile.subscriptions.map((sub) => (
                                <TableRow key={sub.id}>
                                  <TableCell className="font-mono text-xs">
                                    {sub.subscriptionNo}
                                  </TableCell>
                                  <TableCell className="text-xs">
                                    {sub.planName}
                                  </TableCell>
                                  <TableCell className="text-xs">
                                    {sub.billingCycle}
                                  </TableCell>
                                  <TableCell className="text-right text-xs tabular-nums">
                                    {formatCentavosToPhp(sub.amountCents)}
                                  </TableCell>
                                  <TableCell>
                                    <Badge
                                      variant="outline"
                                      className="text-[10px]"
                                    >
                                      {sub.status}
                                    </Badge>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </CardContent>
                      </Card>
                    ) : null}
                  </TabsContent>

                  {/* 2. INVOICES TAB */}
                  <TabsContent value="invoices" className="mt-4">
                    <div className="overflow-hidden rounded-xl border">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/30">
                            <TableHead className="text-xs">
                              Invoice No.
                            </TableHead>
                            <TableHead className="text-xs">Date</TableHead>
                            <TableHead className="text-xs">Due Date</TableHead>
                            <TableHead className="text-right text-xs">
                              Net Receivable
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Open Balance
                            </TableHead>
                            <TableHead className="text-xs">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {profile.invoices.length === 0 ? (
                            <TableRow>
                              <TableCell
                                colSpan={6}
                                className="h-24 text-center text-xs text-muted-foreground"
                              >
                                No invoices recorded for this customer.
                              </TableCell>
                            </TableRow>
                          ) : (
                            pagedInvoices.map((inv) => (
                              <TableRow key={inv.invoiceId}>
                                <TableCell className="font-mono text-xs font-medium">
                                  {inv.invoiceNo}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {formatIsoDateDisplay(inv.invoiceDate)}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {formatIsoDateDisplay(inv.dueDate)}
                                  {inv.daysOverdue > 0 ? (
                                    <span className="ml-1 text-[10px] font-medium text-destructive">
                                      ({inv.daysOverdue}d overdue)
                                    </span>
                                  ) : null}
                                </TableCell>
                                <TableCell className="text-right text-xs tabular-nums">
                                  {formatCentavosToPhp(inv.netReceivableCents)}
                                </TableCell>
                                <TableCell className="text-right text-xs font-semibold tabular-nums">
                                  {formatCentavosToPhp(inv.balanceCents)}
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    variant={
                                      inv.status === "Paid"
                                        ? "secondary"
                                        : inv.daysOverdue > 0
                                          ? "destructive"
                                          : "outline"
                                    }
                                    className="text-[10px]"
                                  >
                                    {inv.status}
                                  </Badge>
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                      <TabPagination
                        page={invoicesPage}
                        totalItems={profile.invoices.length}
                        pageSize={TAB_PAGE_SIZE}
                        onPageChange={setInvoicesPage}
                      />
                    </div>
                  </TabsContent>

                  {/* 3. RECEIPTS TAB */}
                  <TabsContent value="receipts" className="mt-4">
                    <div className="overflow-hidden rounded-xl border">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/30">
                            <TableHead className="text-xs">
                              Receipt No.
                            </TableHead>
                            <TableHead className="text-xs">Date</TableHead>
                            <TableHead className="text-xs">Mode</TableHead>
                            <TableHead className="text-right text-xs">
                              Amount
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              CWT (2307)
                            </TableHead>
                            <TableHead className="text-xs">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {profile.receipts.length === 0 ? (
                            <TableRow>
                              <TableCell
                                colSpan={6}
                                className="h-24 text-center text-xs text-muted-foreground"
                              >
                                No collection receipts recorded for this
                                customer.
                              </TableCell>
                            </TableRow>
                          ) : (
                            pagedReceipts.map((rcpt) => (
                              <TableRow key={rcpt.id}>
                                <TableCell className="font-mono text-xs font-medium">
                                  {rcpt.receiptNo}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {formatIsoDateDisplay(rcpt.collectionDate)}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {rcpt.paymentMode}
                                </TableCell>
                                <TableCell className="text-right text-xs font-semibold tabular-nums">
                                  {formatCentavosToPhp(rcpt.amountCents)}
                                </TableCell>
                                <TableCell className="text-right text-xs tabular-nums">
                                  {formatCentavosToPhp(rcpt.cwtCents)}
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    variant="outline"
                                    className="text-[10px]"
                                  >
                                    {rcpt.status}
                                  </Badge>
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                      <TabPagination
                        page={receiptsPage}
                        totalItems={profile.receipts.length}
                        pageSize={TAB_PAGE_SIZE}
                        onPageChange={setReceiptsPage}
                      />
                    </div>
                  </TabsContent>

                  {/* 4. CREDIT BALANCE TAB */}
                  <TabsContent value="credits" className="mt-4">
                    <div className="overflow-hidden rounded-xl border">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-muted/30">
                            <TableHead className="text-xs">
                              Document No.
                            </TableHead>
                            <TableHead className="text-xs">Source</TableHead>
                            <TableHead className="text-xs">Date</TableHead>
                            <TableHead className="text-xs">Reason</TableHead>
                            <TableHead className="text-right text-xs">
                              Available Credit
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {profile.creditItems.length === 0 ? (
                            <TableRow>
                              <TableCell
                                colSpan={5}
                                className="h-24 text-center text-xs text-muted-foreground"
                              >
                                No unapplied customer credits.
                              </TableCell>
                            </TableRow>
                          ) : (
                            pagedCredits.map((cr) => (
                              <TableRow key={cr.id}>
                                <TableCell className="font-mono text-xs font-medium">
                                  {cr.documentNo}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {cr.sourceType === "CREDIT_MEMO"
                                    ? "Credit Memo"
                                    : "Sales Return"}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {formatIsoDateDisplay(cr.date)}
                                </TableCell>
                                <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">
                                  {cr.reason || "—"}
                                </TableCell>
                                <TableCell className="text-right text-xs font-semibold text-teal-600 tabular-nums dark:text-teal-400">
                                  {formatCentavosToPhp(cr.unappliedCents)}
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                      <TabPagination
                        page={creditsPage}
                        totalItems={profile.creditItems.length}
                        pageSize={TAB_PAGE_SIZE}
                        onPageChange={setCreditsPage}
                      />
                    </div>
                  </TabsContent>

                  {/* 5. HISTORY TAB */}
                  <TabsContent value="history" className="mt-4 space-y-3">
                    {profile.history.length === 0 ? (
                      <div className="flex h-28 flex-col items-center justify-center gap-1 rounded-xl border text-xs text-muted-foreground">
                        <History className="h-5 w-5 opacity-40" />
                        <span>No change history recorded yet.</span>
                      </div>
                    ) : (
                      <>
                        {pagedHistory.map((h) => (
                          <div
                            key={h.id}
                            className="space-y-2 rounded-xl border bg-card p-3.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant="outline"
                                  className="text-[10px]"
                                >
                                  {h.action}
                                </Badge>
                                <span className="font-medium text-foreground">
                                  {h.actorName}
                                </span>
                              </div>
                              <span className="text-[11px] text-muted-foreground">
                                {formatDateTimeDisplay(h.createdAt)}
                              </span>
                            </div>

                            {h.reason ? (
                              <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                                Reason: {h.reason}
                              </p>
                            ) : null}

                            {h.changes.length > 0 ? (
                              <div className="divide-y rounded-lg border bg-muted/15">
                                {h.changes.map((chg, idx) => (
                                  <div
                                    key={`${h.id}-${chg.field}-${idx}`}
                                    className="grid grid-cols-12 gap-2 px-3 py-1.5 text-[11px]"
                                  >
                                    <span className="col-span-4 font-medium text-muted-foreground">
                                      {chg.label}
                                    </span>
                                    <span className="col-span-4 truncate text-muted-foreground line-through">
                                      {chg.oldValue ?? "Blank"}
                                    </span>
                                    <span className="col-span-4 truncate font-medium text-foreground">
                                      {chg.newValue ?? "Blank"}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))}
                        <div className="overflow-hidden rounded-xl border">
                          <TabPagination
                            page={historyPage}
                            totalItems={profile.history.length}
                            pageSize={TAB_PAGE_SIZE}
                            onPageChange={setHistoryPage}
                          />
                        </div>
                      </>
                    )}
                  </TabsContent>
                </Tabs>
              </>
            ) : null}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
