"use client";

import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { dateTime } from "../shared/format";
import type { MemberPolicyVersion } from "./types";

const PAGE_SIZE = 10;

function versionLabel(version: MemberPolicyVersion) {
  return `${version.label} · ${version.status === "ACTIVE" ? "Active" : "Archived"} · ${dateTime(version.effectiveAt)}`;
}

export function PolicyVersionSelect({
  value,
  versions,
  onChange,
  disabled = false,
}: {
  /** Selected version id as a string, or "" when none is selected yet. */
  value: string;
  versions: readonly MemberPolicyVersion[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const options = useMemo(
    () => versions.map(version => ({ id: String(version.id), label: versionLabel(version) })),
    [versions],
  );

  // Filtering is done here rather than by cmdk so the filtered count is known and
  // the list can be paginated. Pages reset whenever the search changes.
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? options.filter(option => option.label.toLowerCase().includes(term)) : options;
  }, [options, search]);

  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  // Clamp for rendering; every search reset also resets `page`, so the stored
  // value can never leave the view past the end.
  const currentPage = Math.min(page, pageCount);
  const visible = matches.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const from = matches.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const to = Math.min(currentPage * PAGE_SIZE, matches.length);
  const selectedLabel = options.find(option => option.id === value)?.label;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setSearch("");
      setPage(1);
    }
  }

  function onSearchChange(next: string) {
    setSearch(next);
    setPage(1);
  }

  function select(next: string) {
    onChange(next);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange} modal>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-labelledby="cooperative-policy-version-label"
          disabled={disabled}
          className="h-9 w-full justify-between font-normal"
        >
          <span className={cn("truncate", !selectedLabel && "text-muted-foreground")}>
            {selectedLabel ?? (!versions.length ? "Loading versions…" : "Select policy version")}
          </span>
          <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={4} className="w-[var(--radix-popover-trigger-width)] p-0">
        {/* shouldFilter is off: this component owns filtering so it can paginate. */}
        <Command shouldFilter={false}>
          <CommandInput
            autoFocus
            aria-label="Search policy versions"
            placeholder="Search policy versions..."
            value={search}
            onValueChange={onSearchChange}
          />
          <CommandList
            className="max-h-72 overflow-y-auto overscroll-contain"
            onWheel={event => event.stopPropagation()}
            onTouchMove={event => event.stopPropagation()}
          >
            {visible.length > 0 && (
              <CommandGroup>
                {visible.map(option => (
                  <CommandItem key={option.id} value={option.id} onSelect={() => select(option.id)}>
                    <Check className={cn("mr-1 size-4 shrink-0", value === option.id ? "opacity-100" : "opacity-0")} />
                    <span className="truncate">{option.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {matches.length === 0 && (
              // A plain element, not CommandEmpty: with shouldFilter off cmdk
              // cannot know the list is empty, so CommandEmpty never renders.
              <div className="py-4 text-center text-xs text-muted-foreground">
                No policy versions match this search.
              </div>
            )}
          </CommandList>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t p-2">
            <span className="text-xs text-muted-foreground">
              {matches.length ? `Showing ${from}-${to} of ${matches.length}` : "No policy versions"}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={currentPage <= 1}
                onClick={() => setPage(current => Math.max(1, current - 1))}
              >
                Previous
              </Button>
              <span className="min-w-12 text-center text-xs">Page {currentPage}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={currentPage >= pageCount}
                onClick={() => setPage(current => Math.min(pageCount, current + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
