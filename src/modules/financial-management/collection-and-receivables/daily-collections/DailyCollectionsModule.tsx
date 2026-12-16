"use client";

import * as React from "react";
import { AlertCircle, Calendar as CalendarIcon, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useDailyCollections } from "./hooks/useDailyCollections";
import {
  formatDateMMDDYYYY,
  formatLocalDateToIso,
  parseIsoDateToLocal,
} from "./utils/formatters";
import { DailyCollectionsKpiCards } from "./components/DailyCollectionsKpiCards";
import { DailyCollectionsTrendRow } from "./components/DailyCollectionsTrendRow";
import { DailyCollectionsBottomRow } from "./components/DailyCollectionsBottomRow";

export default function DailyCollectionsModule() {
  const dc = useDailyCollections();
  const [calendarOpen, setCalendarOpen] = React.useState(false);

  const selectedDateObj = React.useMemo(
    () => parseIsoDateToLocal(dc.selectedDate),
    [dc.selectedDate],
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold tracking-tight text-foreground">
            Daily collections
          </h1>
          <p className="text-xs text-muted-foreground">
            {formatDateMMDDYYYY(dc.selectedDate)} · receipts posted that day
          </p>
        </div>

        <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 min-w-[140px] cursor-pointer justify-between gap-2 bg-background text-xs font-normal tabular-nums"
            >
              <span>{formatDateMMDDYYYY(dc.selectedDate)}</span>
              <CalendarIcon className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="end">
            <Calendar
              mode="single"
              selected={selectedDateObj}
              defaultMonth={selectedDateObj}
              onSelect={(date) => {
                if (!date) return;
                dc.setSelectedDate(formatLocalDateToIso(date));
                setCalendarOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      </div>

      {/* Error */}
      {dc.error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Unable to load daily collections</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{dc.error}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 cursor-pointer gap-1.5 text-xs"
              onClick={() => void dc.refresh()}
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Content */}
      {dc.loading ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
            <Skeleton className="h-[116px] rounded-xl" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-[300px] rounded-xl lg:col-span-7" />
            <Skeleton className="h-[300px] rounded-xl lg:col-span-5" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-[260px] rounded-xl" />
            <Skeleton className="h-[260px] rounded-xl" />
          </div>
        </div>
      ) : dc.data ? (
        <>
          <DailyCollectionsKpiCards summary={dc.data.summary} />
          <DailyCollectionsTrendRow
            last14Days={dc.data.last14Days}
            byPaymentChannel={dc.data.byPaymentChannel}
            onSelectDate={dc.setSelectedDate}
          />
          <DailyCollectionsBottomRow
            turnoverItems={dc.data.turnoverItems}
            turnoverCwtAmount={dc.data.turnoverCwtAmount}
            receipts={dc.data.receipts}
          />
        </>
      ) : null}
    </div>
  );
}
