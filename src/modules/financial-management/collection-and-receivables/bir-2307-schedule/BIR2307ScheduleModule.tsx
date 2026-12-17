"use client";

import * as React from "react";
import { AlertCircle, Copy, Download, RefreshCw } from "lucide-react";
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
import { useBIR2307Schedule } from "./hooks/useBIR2307Schedule";
import { formatQuarterLabel } from "./utils/formatters";
import { BIR2307KpiCards } from "./components/BIR2307KpiCards";
import { BIR2307ChartsRow } from "./components/BIR2307ChartsRow";
import { BIR2307ScheduleTable } from "./components/BIR2307ScheduleTable";

export default function BIR2307ScheduleModule() {
  const schedule = useBIR2307Schedule();

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            BIR Form 2307 schedule
          </h1>
          <p className="text-xs text-muted-foreground">
            Creditable withholding tax received · creditable against 1702Q /
            1702-RT
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={schedule.selectedCustomerId}
            onValueChange={schedule.setSelectedCustomerId}
          >
            <SelectTrigger className="h-9 w-[180px] bg-background text-xs">
              <SelectValue placeholder="All customers" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">
                All customers
              </SelectItem>
              {schedule.customers.map((c) => (
                <SelectItem key={c.id} value={c.id} className="text-xs">
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={schedule.selectedQuarter}
            onValueChange={schedule.setSelectedQuarter}
          >
            <SelectTrigger className="h-9 w-[145px] bg-background text-xs">
              <SelectValue placeholder="All quarters" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">
                All quarters
              </SelectItem>
              {schedule.knownQuarters.map((q) => (
                <SelectItem key={q} value={q} className="text-xs">
                  {formatQuarterLabel(q)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 cursor-pointer gap-1.5 bg-background text-xs"
            disabled={schedule.exportingCsv}
            onClick={() => void schedule.handleCopyCsv()}
          >
            <Copy className="h-3.5 w-3.5" />
            Copy CSV
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 cursor-pointer gap-1.5 bg-background text-xs"
            disabled={schedule.exportingCsv}
            onClick={() => void schedule.handleDownloadCsv()}
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
        </div>
      </div>

      {/* Error */}
      {schedule.error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Unable to load BIR Form 2307 schedule</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{schedule.error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 cursor-pointer gap-1.5 text-xs"
              onClick={() => void schedule.refresh()}
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Content */}
      {schedule.loading ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-[280px] rounded-xl" />
            <Skeleton className="h-[280px] rounded-xl" />
          </div>
          <Skeleton className="h-[260px] w-full rounded-xl" />
        </div>
      ) : schedule.data ? (
        <>
          <BIR2307KpiCards summary={schedule.data.summary} />
          <BIR2307ChartsRow
            byQuarter={schedule.data.byQuarter}
            byAtc={schedule.data.byAtc}
          />
          <BIR2307ScheduleTable
            rows={schedule.data.rows}
            totalPostedTaxWithheld={schedule.data.totalPostedTaxWithheld}
            verifyingCollectionNo={schedule.verifyingCollectionNo}
            onVerify={schedule.handleVerify}
          />
        </>
      ) : null}
    </div>
  );
}
