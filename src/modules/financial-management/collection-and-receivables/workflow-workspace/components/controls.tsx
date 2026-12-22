"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { parseMoney } from "../domain/money";

export function Field({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <span className="font-medium text-slate-600">{label}</span>
      {children}
    </div>
  );
}
export function TextField({
  label,
  value,
  onChange,
  type = "text",
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <label htmlFor={id} className="font-medium text-slate-600">
        {label}
      </label>
      <Input
        id={id}
        type={type}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
export function MoneyField({
  label,
  value,
  onChange,
  nullable = false,
  hideError = false,
  onError,
  required = false,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  nullable?: boolean;
  hideError?: boolean;
  onError?: (message: string) => void;
  required?: boolean;
}) {
  const [text, setText] = useState(
    value === null ? "" : (value / 100).toFixed(2),
  );
  const [error, setError] = useState("");
  const [previous, setPrevious] = useState(value);
  if (!Object.is(previous, value)) {
    setPrevious(value);
    let parsed: number | null = Number.NaN;
    try {
      parsed = text === "" && nullable ? null : parseMoney(text);
    } catch {
      /* Keep incomplete user input until corrected. */
    }
    if (!Object.is(parsed, value)) {
      setText(value === null ? "" : (value / 100).toFixed(2));
      setError("");
    }
  }
  return (
    <Field label={<>{label}{required && <span className="text-destructive"> *</span>}</>}>
      <Input
        aria-label={label}
        inputMode="decimal"
        value={text}
        aria-invalid={!!error}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          try {
            onChange(next === "" && nullable ? null : parseMoney(next));
            setError("");
          } catch {
            const message = "Use a nonnegative amount with up to two decimals.";
            setError(message);
            onError?.(message);
            onChange(Number.NaN);
          }
        }}
      />
      {error && !hideError && (
        <span role="alert" className="text-xs text-red-700">
          {error}
        </span>
      )}
    </Field>
  );
}
export function SelectField({
  label,
  value,
  options,
  onChange,
  blank = "Select...",
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  blank?: string;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <label className="font-medium text-slate-600" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 min-w-0 rounded-md border bg-background px-3"
      >
        <option value="">{blank}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
export function SearchSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Field label={label}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-label={label}
            aria-expanded={open}
            className="w-full min-w-0 justify-between truncate font-normal"
          >
            {options.find((o) => o.value === value)?.label ||
              "Search and select..."}
            <span aria-hidden> v</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-0" align="start">
          <Command>
            <CommandInput placeholder={`Search ${label.toLowerCase()}`} />
            <CommandList>
              <CommandEmpty>No matching records.</CommandEmpty>
              <CommandItem
                value="Clear selection"
                onSelect={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                Clear selection
              </CommandItem>
              {options.map((o) => (
                <CommandItem
                  key={o.value}
                  value={`${o.label} ${o.value}`}
                  onSelect={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                >
                  {o.label}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </Field>
  );
}
export function CheckField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        className="size-4 accent-teal-700"
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
export function DataTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {headers.map((h) => (
              <th key={h} className="whitespace-nowrap px-4 py-3 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr className="border-t align-top hover:bg-slate-50/60" key={index}>
              {row.map((cell, column) => (
                <td key={column} className="px-4 py-3">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td
                className="p-10 text-center text-slate-500"
                colSpan={headers.length}
              >
                No records match these filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
export function FormGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
}
