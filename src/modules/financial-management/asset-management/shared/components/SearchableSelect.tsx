"use client";

import * as React from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";

export interface SearchableSelectOption {
  label: string;
  value: string;
  subLabel?: string;
}

export interface SearchableSelectProps {
  options: SearchableSelectOption[];
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  className?: string;
  popoverClassName?: string;
  disabled?: boolean;
  maxVisibleOptions?: number;
}

const DEFAULT_MAX_VISIBLE = 60;

function SearchableSelectInner({
  options,
  value,
  onChange,
  placeholder = "Select option...",
  searchPlaceholder = "Search...",
  className,
  popoverClassName,
  disabled = false,
  maxVisibleOptions = DEFAULT_MAX_VISIBLE,
}: SearchableSelectProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [visibleLimit, setVisibleLimit] = React.useState(maxVisibleOptions);
  const deferredSearch = React.useDeferredValue(search);

  const selectedOption = React.useMemo(() => {
    if (value === undefined || value === "") return undefined;
    return options.find((opt) => opt.value === value);
  }, [options, value]);

  // Only compute filtered list when the popover is actually open
  const filteredOptions = React.useMemo(() => {
    if (!open) return [];
    const trimmed = deferredSearch.trim();
    if (!trimmed) return options;
    const q = trimmed.toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.subLabel && opt.subLabel.toLowerCase().includes(q))
    );
  }, [open, options, deferredSearch]);

  const visibleOptions = React.useMemo(() => {
    if (!open) return [];
    if (filteredOptions.length <= visibleLimit) return filteredOptions;
    return filteredOptions.slice(0, visibleLimit);
  }, [open, filteredOptions, visibleLimit]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (!nextOpen) {
        setSearch("");
        setVisibleLimit(maxVisibleOptions);
      }
    },
    [maxVisibleOptions]
  );

  const handleSelect = React.useCallback(
    (val: string) => {
      onChange(val);
      setOpen(false);
      setSearch("");
      setVisibleLimit(maxVisibleOptions);
    },
    [onChange, maxVisibleOptions]
  );

  const triggerButton = (
    <Button
      type="button"
      variant="outline"
      role="combobox"
      aria-expanded={open}
      disabled={disabled}
      onClick={!open && !disabled ? () => setOpen(true) : undefined}
      className={cn(
        "w-full justify-between h-8 text-xs px-2.5 font-normal bg-background hover:bg-muted/50 border",
        !selectedOption && "text-muted-foreground",
        disabled && "opacity-60 cursor-not-allowed bg-muted/40",
        className
      )}
    >
      <span className="truncate">
        {selectedOption ? selectedOption.label : placeholder}
      </span>
      <ChevronsUpDown className="ml-1.5 h-3.5 w-3.5 shrink-0 opacity-50" />
    </Button>
  );

  // Fast path: when closed, do NOT mount Radix Popover / Popper / Portal listeners.
  // Eliminates main-thread lag when dozens of dropdowns exist in tables or filter bars.
  if (!open) {
    return triggerButton;
  }

  const showSearch = options.length > 6;
  const remainingCount = filteredOptions.length - visibleOptions.length;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      <PopoverContent
        className={cn(
          "w-[var(--radix-popover-trigger-width)] min-w-[200px] p-0 shadow-md border rounded-md z-50 bg-popover text-popover-foreground pointer-events-auto animate-none data-[state=open]:animate-none data-[state=closed]:animate-none duration-0",
          popoverClassName
        )}
        align="start"
        onWheel={(e) => e.stopPropagation()}
      >
        {showSearch && (
          <div className="flex items-center border-b px-2.5 py-1.5 bg-muted/20">
            <Search className="mr-2 h-3.5 w-3.5 shrink-0 opacity-50" />
            <Input
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleLimit(maxVisibleOptions);
              }}
              autoFocus
              className="h-7 border-0 bg-transparent text-xs p-0 focus-visible:ring-0 focus-visible:outline-none placeholder:text-muted-foreground"
            />
          </div>
        )}

        <div
          className="max-h-56 overflow-y-auto overscroll-contain p-1 text-xs"
          onWheel={(e) => e.stopPropagation()}
        >
          {visibleOptions.length === 0 ? (
            <div className="py-3 text-center text-xs text-muted-foreground">
              No matching results.
            </div>
          ) : (
            <>
              {visibleOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    onClick={() => handleSelect(opt.value)}
                    className={cn(
                      "w-full flex items-center justify-between px-2.5 py-1.5 rounded-sm cursor-pointer select-none text-left text-xs",
                      isSelected
                        ? "bg-accent text-accent-foreground font-medium"
                        : "hover:bg-muted/60 text-foreground"
                    )}
                  >
                    <div className="flex flex-col min-w-0 pr-2">
                      <span className="truncate">{opt.label}</span>
                      {opt.subLabel && (
                        <span className="text-[10px] text-muted-foreground truncate">
                          {opt.subLabel}
                        </span>
                      )}
                    </div>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 text-primary shrink-0 ml-2" />
                    )}
                  </button>
                );
              })}

              {remainingCount > 0 && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + 60)}
                  className="w-full py-1.5 px-2 text-center text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/40 rounded-sm border-t mt-1"
                >
                  Showing {visibleOptions.length} of {filteredOptions.length} — type to filter or click to load more
                </button>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export const SearchableSelect = React.memo(SearchableSelectInner);
SearchableSelect.displayName = "SearchableSelect";
