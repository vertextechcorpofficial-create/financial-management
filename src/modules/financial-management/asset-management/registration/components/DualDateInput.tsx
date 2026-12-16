"use client";

import * as React from "react";
import { format, isValid, parse } from "date-fns";
import { CalendarIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

interface DualDateInputProps {
  value: Date | null | undefined;
  onChange: (date: Date | null | undefined) => void;
  placeholder?: string;
  nullable?: boolean;
  disabled?: boolean;
  className?: string;
}

function parseFlexibleDate(text: string): Date | null {
  const match = text.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const mm = match[1].padStart(2, "0");
  const dd = match[2].padStart(2, "0");
  const yyyy = match[3];
  const normalized = `${mm}/${dd}/${yyyy}`;
  const parsed = parse(normalized, "MM/dd/yyyy", new Date());
  if (!isValid(parsed)) return null;
  // Guard against rollover dates like 02/31/2026
  if (format(parsed, "MM/dd/yyyy") !== normalized) return null;
  const yr = parsed.getFullYear();
  if (yr < 1900 || yr > 2100) return null;
  return parsed;
}

function formatFromScratch(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export const DualDateInput = React.memo(function DualDateInput({
  value,
  onChange,
  placeholder = "mm/dd/yyyy",
  nullable = false,
  disabled = false,
  className,
}: DualDateInputProps) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState(() =>
    value && isValid(value) ? format(value, "MM/dd/yyyy") : ""
  );
  const [invalidText, setInvalidText] = React.useState(false);
  const isFocusedRef = React.useRef(false);

  // Sync external value changes only when the user isn't mid-edit inside the input
  React.useEffect(() => {
    if (isFocusedRef.current) return;
    if (value && isValid(value)) {
      setText(format(value, "MM/dd/yyyy"));
      setInvalidText(false);
    } else if (!value) {
      setText("");
      setInvalidText(false);
    }
  }, [value]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (!raw.trim()) {
      setText("");
      setInvalidText(false);
      onChange(nullable ? null : undefined);
      return;
    }

    // Keep only digits and slashes
    const cleaned = raw.replace(/[^\d/]/g, "");
    const slashCount = (cleaned.match(/\//g) || []).length;

    let nextText = cleaned;

    if (slashCount >= 2) {
      // Editing an existing mm/dd/yyyy value: preserve each segment independently
      // so editing month or day NEVER shifts digits into the year!
      const parts = cleaned.split("/");
      const mm = (parts[0] || "").slice(0, 2);
      const dd = (parts[1] || "").slice(0, 2);
      const yyyy = (parts[2] || "").slice(0, 4);
      nextText = `${mm}/${dd}/${yyyy}`;
    } else if (slashCount === 0) {
      // Typing digits continuously from scratch (e.g. "05272024" -> "05/27/2024")
      const isDeleting = cleaned.length < text.length;
      nextText = isDeleting ? cleaned.slice(0, 8) : formatFromScratch(cleaned);
    } else {
      // 1 slash present (e.g. "05/27" or "05/272024")
      const parts = cleaned.split("/");
      const mm = (parts[0] || "").slice(0, 2);
      const rest = parts[1] || "";
      const isDeleting = cleaned.length < text.length;
      if (!isDeleting && rest.length > 2) {
        nextText = `${mm}/${rest.slice(0, 2)}/${rest.slice(2, 6)}`;
      } else {
        nextText = `${mm}/${rest.slice(0, 2)}`;
      }
    }

    setText(nextText);

    const parsed = parseFlexibleDate(nextText);
    if (parsed) {
      setInvalidText(false);
      onChange(parsed);
    } else if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(nextText)) {
      setInvalidText(true);
    } else {
      setInvalidText(false);
    }
  };

  const handleFocus = () => {
    isFocusedRef.current = true;
  };

  const handleBlur = () => {
    isFocusedRef.current = false;
    if (!text.trim()) {
      setInvalidText(false);
      return;
    }
    const parsed = parseFlexibleDate(text);
    if (!parsed) {
      setInvalidText(true);
    } else {
      setInvalidText(false);
      setText(format(parsed, "MM/dd/yyyy"));
      onChange(parsed);
    }
  };

  return (
    <div className={cn("relative flex items-center", className)}>
      <Input
        type="text"
        inputMode="numeric"
        value={text}
        onChange={handleTextChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={10}
        className={cn(
          "h-10 text-sm pr-10 font-mono",
          invalidText && "border-destructive focus-visible:ring-destructive"
        )}
      />

      {!open ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled}
          onClick={() => setOpen(true)}
          aria-label="Open calendar"
          className="absolute right-0.5 h-8 w-8 text-muted-foreground hover:text-foreground"
        >
          <CalendarIcon className="h-4 w-4" />
        </Button>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              aria-label="Open calendar"
              className="absolute right-0.5 h-8 w-8 text-muted-foreground hover:text-foreground"
            >
              <CalendarIcon className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className="w-auto p-0 animate-none data-[state=open]:animate-none data-[state=closed]:animate-none duration-0"
            align="end"
          >
            <Calendar
              mode="single"
              selected={value && isValid(value) ? value : undefined}
              onSelect={(d) => {
                if (d) {
                  setText(format(d, "MM/dd/yyyy"));
                  setInvalidText(false);
                  onChange(d);
                } else if (nullable) {
                  setText("");
                  setInvalidText(false);
                  onChange(null);
                }
                setOpen(false);
              }}
              initialFocus
            />
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
});
