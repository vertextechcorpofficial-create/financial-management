"use client";

import * as React from "react";
import {
  AlertTriangle,
  Building2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Pencil,
  Power,
  ShieldAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BILLING_TYPE_OPTIONS,
  CUSTOMER_TYPE_OPTIONS,
  type CustomerMasterlistRow,
} from "../types";
import { formatCentavosToPhp } from "../utils/formatters";

interface CustomerMasterlistTableProps {
  rows: CustomerMasterlistRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onSelectCustomer: (customerId: number) => void;
  onEditCustomer: (customerId: number) => void;
  onToggleStatus: (row: CustomerMasterlistRow) => void;
}

function getBillingTypeLabel(type: CustomerMasterlistRow["billingType"]): string {
  if (!type) return "—";
  if (type === "BOTH") return "One-time & Sub";
  return BILLING_TYPE_OPTIONS.find((o) => o.value === type)?.label || type;
}

function getCustomerTypeShort(type: CustomerMasterlistRow["customerType"]): string | null {
  if (!type) return null;
  return CUSTOMER_TYPE_OPTIONS.find((o) => o.value === type)?.label || type;
}

export function CustomerMasterlistTable({
  rows,
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onSelectCustomer,
  onEditCustomer,
  onToggleStatus,
}: CustomerMasterlistTableProps) {
  const startItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endItem = Math.min(page * pageSize, total);

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="text-xs font-semibold">Customer</TableHead>
              <TableHead className="text-xs font-semibold">
                Tax Profile &amp; TIN
              </TableHead>
              <TableHead className="text-xs font-semibold">
                Billing &amp; Terms
              </TableHead>
              <TableHead className="text-right text-xs font-semibold">
                Open AR / Credit Limit
              </TableHead>
              <TableHead className="text-xs font-semibold">
                Account Owner
              </TableHead>
              <TableHead className="text-xs font-semibold">Status</TableHead>
              <TableHead className="w-[120px] text-right text-xs font-semibold">
                Actions
              </TableHead>
            </TableRow>
          </TableHeader>

          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="h-36 text-center">
                  <div className="flex flex-col items-center justify-center gap-1.5 text-muted-foreground">
                    <Building2 className="h-7 w-7 opacity-40" />
                    <p className="text-sm font-medium text-foreground">
                      No customers found
                    </p>
                    <p className="text-xs">
                      Adjust your filters or click &ldquo;New customer&rdquo; to
                      register a customer profile.
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const typeLabel = getCustomerTypeShort(row.customerType);
                const overCreditLimit =
                  row.creditLimitCents !== null &&
                  row.creditLimitCents > 0 &&
                  row.openArCents > row.creditLimitCents;

                return (
                  <TableRow
                    key={row.id}
                    onClick={() => onSelectCustomer(row.id)}
                    className="cursor-pointer transition-colors hover:bg-muted/40"
                  >
                    {/* Customer Identity */}
                    <TableCell className="max-w-[270px] py-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-foreground">
                            {row.registeredName}
                          </span>
                        </div>
                        {row.tradeName &&
                        row.tradeName.toLowerCase() !==
                          row.registeredName.toLowerCase() ? (
                          <p className="truncate text-[11px] text-muted-foreground">
                            DBA: {row.tradeName}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className="font-mono">{row.customerCode}</span>
                          {typeLabel ? <span>· {typeLabel}</span> : null}
                          {row.cityProvinceLabel ? (
                            <span className="truncate">
                              · {row.cityProvinceLabel}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>

                    {/* Tax Profile & TIN */}
                    <TableCell className="py-3">
                      <div className="space-y-1">
                        <div className="font-mono text-xs text-foreground">
                          {row.tinFormatted || (
                            <span className="font-sans text-muted-foreground">
                              No TIN recorded
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {row.birRegistration === "VAT_REGISTERED" ? (
                            <Badge
                              variant="secondary"
                              className="h-4.5 px-1.5 text-[10px] font-medium"
                            >
                              VAT-Reg
                            </Badge>
                          ) : row.birRegistration === "NON_VAT" ? (
                            <Badge
                              variant="outline"
                              className="h-4.5 px-1.5 text-[10px] font-normal"
                            >
                              Non-VAT
                            </Badge>
                          ) : null}

                          {row.vatTreatment &&
                          row.vatTreatment !== "VATABLE" ? (
                            <Badge
                              variant="outline"
                              className="h-4.5 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                            >
                              {row.vatTreatment === "ZERO_RATED"
                                ? "Zero-Rated"
                                : "Exempt"}
                            </Badge>
                          ) : null}

                          {row.isWithholdingAgent ? (
                            <Badge
                              variant="outline"
                              className="h-4.5 border-teal-500/40 bg-teal-500/10 px-1.5 text-[10px] text-teal-700 dark:text-teal-300"
                            >
                              WHT{row.defaultAtc ? ` · ${row.defaultAtc}` : ""}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>

                    {/* Billing & Terms */}
                    <TableCell className="py-3">
                      <div className="space-y-0.5 text-xs">
                        <div className="font-medium text-foreground">
                          {getBillingTypeLabel(row.billingType)}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {row.paymentTermLabel || "No terms set"}
                        </div>
                      </div>
                    </TableCell>

                    {/* Open AR / Credit Limit */}
                    <TableCell className="py-3 text-right">
                      <div className="space-y-0.5">
                        <div
                          className={`text-xs font-semibold tabular-nums ${
                            overCreditLimit
                              ? "text-destructive"
                              : "text-foreground"
                          }`}
                        >
                          {formatCentavosToPhp(row.openArCents)}
                        </div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          Limit:{" "}
                          {row.creditLimitCents && row.creditLimitCents > 0
                            ? formatCentavosToPhp(row.creditLimitCents)
                            : "No limit"}
                        </div>
                        {row.hasOverdueInvoices ? (
                          <div className="inline-flex items-center gap-1 text-[11px] font-medium text-destructive">
                            <AlertTriangle className="h-3 w-3" />
                            <span>
                              {formatCentavosToPhp(row.overdueArCents)} overdue (
                              {row.overdueInvoiceCount})
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </TableCell>

                    {/* Account Owner */}
                    <TableCell className="py-3">
                      <div className="space-y-0.5 text-xs">
                        <div className="text-foreground">
                          {row.accountOwnerName || (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </div>
                        {row.apContactName ? (
                          <div className="truncate text-[11px] text-muted-foreground">
                            AP: {row.apContactName}
                          </div>
                        ) : null}
                      </div>
                    </TableCell>

                    {/* Status */}
                    <TableCell className="py-3">
                      <div className="flex flex-col items-start gap-1">
                        {row.status === "ACTIVE" ? (
                          <Badge className="bg-emerald-600/15 text-[11px] font-medium text-emerald-700 hover:bg-emerald-600/20 dark:text-emerald-300">
                            Active
                          </Badge>
                        ) : (
                          <Badge
                            variant="secondary"
                            className="text-[11px] font-medium text-muted-foreground"
                          >
                            Inactive
                          </Badge>
                        )}
                        {row.creditHold ? (
                          <Badge
                            variant="destructive"
                            className="gap-1 px-1.5 py-0 text-[10px]"
                          >
                            <ShieldAlert className="h-2.5 w-2.5" />
                            Credit Hold
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>

                    {/* Actions */}
                    <TableCell
                      className="py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 cursor-pointer"
                          title="View profile"
                          onClick={() => onSelectCustomer(row.id)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 cursor-pointer"
                          title="Edit customer"
                          onClick={() => onEditCustomer(row.id)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 cursor-pointer"
                          title={
                            row.status === "ACTIVE"
                              ? "Deactivate customer"
                              : "Reactivate customer"
                          }
                          onClick={() => onToggleStatus(row)}
                        >
                          <Power
                            className={`h-3.5 w-3.5 ${
                              row.status === "ACTIVE"
                                ? "text-amber-600"
                                : "text-emerald-600"
                            }`}
                          />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
        <div>
          Showing <span className="font-medium text-foreground">{startItem}</span>
          –<span className="font-medium text-foreground">{endItem}</span> of{" "}
          <span className="font-medium text-foreground">{total}</span> customers
        </div>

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
          <span className="px-2 tabular-nums">
            Page {page} of {totalPages}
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
    </div>
  );
}
