"use client";

import * as React from "react";
import { AlertCircle, Printer, RefreshCw, Send } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useStatementOfAccount } from "./hooks/useStatementOfAccount";
import { CustomerHeaderCard } from "./components/CustomerHeaderCard";
import { StatementKpiCards } from "./components/StatementKpiCards";
import { AgingBreakdownCard } from "./components/AgingBreakdownCard";
import { StatementLedgerTable } from "./components/StatementLedgerTable";
import { StatementsSentCard } from "./components/StatementsSentCard";
import { PrintStatementDialog } from "./components/PrintStatementDialog";
import { SendStatementDialog } from "./components/SendStatementDialog";

export default function StatementOfAccountModule() {
  const soa = useStatementOfAccount();
  const [printOpen, setPrintOpen] = React.useState(false);
  const [sendOpen, setSendOpen] = React.useState(false);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Statement of account
          </h1>
          <p className="text-xs text-muted-foreground">
            {soa.statement?.asOfLabel || "Loading statement date..."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={soa.selectedCustomerId}
            onValueChange={soa.handleSelectCustomer}
            disabled={soa.customersLoading || soa.customers.length === 0}
          >
            <SelectTrigger className="h-9 w-[230px] bg-background text-xs">
              <SelectValue
                placeholder={
                  soa.customersLoading
                    ? "Loading customers..."
                    : "Select customer"
                }
              />
            </SelectTrigger>
            <SelectContent>
              {soa.customers.map((c) => (
                <SelectItem key={c.id} value={c.id} className="text-xs">
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 cursor-pointer gap-1.5 bg-background text-xs"
            disabled={!soa.statement || soa.loading}
            onClick={() => setSendOpen(true)}
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </Button>

          <Button
            type="button"
            size="sm"
            className="h-9 cursor-pointer gap-1.5 bg-teal-600 text-xs text-white hover:bg-teal-700"
            disabled={!soa.statement || soa.loading}
            onClick={() => setPrintOpen(true)}
          >
            <Printer className="h-3.5 w-3.5" />
            Print
          </Button>
        </div>
      </div>

      {/* Error State */}
      {soa.error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Unable to load statement of account</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{soa.error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 cursor-pointer gap-1.5 text-xs"
              onClick={() => void soa.refresh()}
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Loading Skeleton */}
      {soa.loading ? (
        <div className="space-y-4">
          <Skeleton className="h-[88px] w-full rounded-xl" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
          </div>
          <Skeleton className="h-[96px] w-full rounded-xl" />
          <Skeleton className="h-[320px] w-full rounded-xl" />
        </div>
      ) : soa.statement ? (
        <>
          <CustomerHeaderCard customer={soa.statement.customer} />
          <StatementKpiCards summary={soa.statement.summary} />
          <AgingBreakdownCard aging={soa.statement.aging} />
          <StatementLedgerTable lines={soa.statement.lines} />
          <StatementsSentCard
            records={soa.statement.statementsSent}
            onOpenSend={() => setSendOpen(true)}
          />

          <PrintStatementDialog
            open={printOpen}
            onOpenChange={setPrintOpen}
            statement={soa.statement}
            templates={soa.templates}
            selectedTemplateId={soa.selectedTemplateId}
            onSelectTemplate={soa.setSelectedTemplateId}
            activeTemplate={soa.activeTemplate}
            onSaveTemplate={soa.saveTemplate}
          />

          <SendStatementDialog
            open={sendOpen}
            onOpenChange={setSendOpen}
            statement={soa.statement}
            bulkCandidates={soa.bulkCandidates}
            bulkLoading={soa.bulkLoading}
            onLoadBulkCandidates={soa.loadBulkCandidates}
            sending={soa.sending}
            onSendSingle={soa.handleSendStatement}
            onSendBulk={soa.handleSendBulkStatements}
          />
        </>
      ) : null}
    </div>
  );
}
