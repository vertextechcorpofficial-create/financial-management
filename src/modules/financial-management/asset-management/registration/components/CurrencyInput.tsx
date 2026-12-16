"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

interface CurrencyInputProps {
  value: number | undefined | null;
  onChange: (value: number | undefined) => void;
  onBlur?: () => void;
  name?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  emptyOnZero?: boolean;
}

function formatWithCommas(val: number): string {
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatLiveTyping(raw: string): string {
  // Keep digits and at most one decimal point
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const parts = cleaned.split(".");
  const intPart = parts[0] || "";
  const decPart = parts.length > 1 ? parts.slice(1).join("").slice(0, 2) : null;

  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (decPart !== null) {
    return `${formattedInt}.${decPart}`;
  }
  return formattedInt;
}

export const CurrencyInput = React.memo(function CurrencyInput({
  value,
  onChange,
  onBlur,
  name,
  placeholder = "0.00",
  disabled = false,
  className,
  emptyOnZero = false,
}: CurrencyInputProps) {
  const isFocusedRef = React.useRef(false);

  const getDisplay = React.useCallback(
    (v: number | undefined | null) => {
      if (v === undefined || v === null || Number.isNaN(v)) return "";
      if (emptyOnZero && v === 0) return "";
      return formatWithCommas(v);
    },
    [emptyOnZero]
  );

  const [text, setText] = React.useState(() => getDisplay(value));

  React.useEffect(() => {
    if (isFocusedRef.current) return;
    setText(getDisplay(value));
  }, [value, getDisplay]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (!raw.trim()) {
      setText("");
      onChange(undefined);
      return;
    }

    const formatted = formatLiveTyping(raw);
    setText(formatted);

    const numeric = Number(formatted.replace(/,/g, ""));
    if (!Number.isNaN(numeric)) {
      onChange(numeric);
    }
  };

  const handleFocus = () => {
    isFocusedRef.current = true;
  };

  const handleBlur = () => {
    isFocusedRef.current = false;
    const trimmed = text.replace(/,/g, "").trim();
    if (!trimmed) {
      setText("");
      onChange(undefined);
    } else {
      const numeric = Number(trimmed);
      if (!Number.isNaN(numeric)) {
        setText(emptyOnZero && numeric === 0 ? "" : formatWithCommas(numeric));
        onChange(numeric);
      }
    }
    onBlur?.();
  };

  return (
    <Input
      type="text"
      inputMode="decimal"
      name={name}
      value={text}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      placeholder={placeholder}
      disabled={disabled}
      className={cn("font-mono", className)}
    />
  );
});
