"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

export type SelectOption = {
  value: string;
  label: string;
  sublabel?: string;
};

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  disabled = false,
  emptyText = "No results found.",
  onSearchChange,
  loading = false,
}: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  emptyText?: string;
  onSearchChange?: (query: string) => void;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const onSearchRef = useRef(onSearchChange);

  useEffect(() => {
    onSearchRef.current = onSearchChange;
  }, [onSearchChange]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!onSearchRef.current || !open) return;
    const timer = setTimeout(() => {
      onSearchRef.current?.(query.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [query, open]);

  const selected = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value],
  );

  const filtered = useMemo(() => {
    if (onSearchChange) return options;
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)),
    );
  }, [options, query, onSearchChange]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!disabled) {
            setOpen((prev) => !prev);
            setQuery("");
          }
        }}
        className="flex h-9 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-1.5 text-left text-sm shadow-xs transition-colors hover:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={selected ? "truncate text-foreground" : "truncate text-muted-foreground"}>
          {selected ? selected.label : placeholder}
        </span>
        <span className="ml-2 text-xs text-muted-foreground">▾</span>
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-50 mt-1 rounded-md border bg-popover text-popover-foreground shadow-md">
          <div className="border-b p-1.5">
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-sm border bg-background px-2.5 py-1 text-sm outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
          <div className="max-h-56 overflow-y-auto p-1">
            {loading ? (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">Searching...</div>
            ) : filtered.length === 0 ? (
              <div className="px-2.5 py-2 text-xs text-muted-foreground">{emptyText}</div>
            ) : (
              filtered.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full flex-col rounded-sm px-2.5 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground ${
                      isSelected ? "bg-accent/60 font-medium" : ""
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {opt.sublabel ? (
                      <span className="truncate text-xs text-muted-foreground">
                        {opt.sublabel}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
