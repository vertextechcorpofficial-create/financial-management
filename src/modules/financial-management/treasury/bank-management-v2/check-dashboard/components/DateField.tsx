"use client";

import { useState } from "react";
import { CalendarIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * The house date picker, adapted from `check-clearing-management/components/DateField`:
 * the trigger prints MM/DD/YYYY and the calendar closes on a pick. Copied rather than
 * imported because that module's copy prints `Nov 06, 2026` and stays open, and a module
 * this lane does not own must not be edited for a formatting preference.
 */

/** `2026-11-06` → local midnight, so a calendar pick never shifts a day. */
function parseDateValue(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function formatDateValue(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function displayDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}/${day}/${date.getFullYear()}`;
}

type Props = {
  id?: string;
  /** `YYYY-MM-DD`, PHT wall clock. Empty string means "no date picked". */
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  minDate?: string;
  maxDate?: string;
  className?: string;
  "aria-label"?: string;
};

export function DateField({ id, value, onChange, placeholder = "Pick a date", disabled, minDate, maxDate, className, ...aria }: Props) {
  const [open, setOpen] = useState(false);
  const selected = parseDateValue(value);
  const min = parseDateValue(minDate ?? "");
  const max = parseDateValue(maxDate ?? "");
  const blocked = [...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : [])];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-label={aria["aria-label"]}
          className={cn("h-9 w-full justify-start gap-2 text-left font-normal tabular-nums", !selected && "text-muted-foreground", className)}
        >
          <CalendarIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{selected ? displayDate(selected) : placeholder}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          disabled={blocked.length > 0 ? blocked : undefined}
          onSelect={(date) => {
            if (!date) return;
            onChange(formatDateValue(date));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
