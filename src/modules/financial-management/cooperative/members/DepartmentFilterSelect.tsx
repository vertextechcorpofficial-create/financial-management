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

const ALL_DEPARTMENTS = "All departments";
const PAGE_SIZE = 10;

export function DepartmentFilterSelect({
  value,
  departments,
  onChange,
  disabled = false,
}: {
  /** Selected department name, or "" for no department filter. */
  value: string;
  departments: readonly string[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Filtering is done here rather than by cmdk so the filtered count is known and
  // the list can be paginated. Pages reset whenever the search changes.
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = term ? departments.filter(name => name.toLowerCase().includes(term)) : [...departments];
    return list;
  }, [departments, search]);

  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  // Clamp for rendering; every search reset also resets `page`, so the stored
  // value can never leave the view past the end.
  const currentPage = Math.min(page, pageCount);
  const visible = matches.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const from = matches.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const to = Math.min(currentPage * PAGE_SIZE, matches.length);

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
          aria-labelledby="cooperative-member-department-label"
          disabled={disabled}
          className="h-9 w-full justify-between font-normal"
        >
          <span className="truncate">{value || ALL_DEPARTMENTS}</span>
          <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={4} className="w-[var(--radix-popover-trigger-width)] p-0">
        {/* shouldFilter is off: this component owns filtering so it can paginate. */}
        <Command shouldFilter={false}>
          <CommandInput
            autoFocus
            aria-label="Search departments"
            placeholder="Search departments..."
            value={search}
            onValueChange={onSearchChange}
          />
          <CommandList
            className="max-h-72 overflow-y-auto overscroll-contain"
            onWheel={event => event.stopPropagation()}
            onTouchMove={event => event.stopPropagation()}
          >
            {/* Pinned so clearing the filter is always one click away. */}
            <CommandGroup>
              <CommandItem value={ALL_DEPARTMENTS} onSelect={() => select("")}>
                <Check className={cn("mr-1 size-4 shrink-0", value === "" ? "opacity-100" : "opacity-0")} />
                <span className="truncate">{ALL_DEPARTMENTS}</span>
              </CommandItem>
            </CommandGroup>
            {visible.length > 0 && (
              <CommandGroup>
                {visible.map(name => (
                  <CommandItem key={name} value={name} onSelect={() => select(name)}>
                    <Check className={cn("mr-1 size-4 shrink-0", value === name ? "opacity-100" : "opacity-0")} />
                    <span className="truncate">{name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {matches.length === 0 && (
              // A plain element, not CommandEmpty: with shouldFilter off cmdk
              // cannot know the list is empty, so CommandEmpty never renders.
              <div className="py-4 text-center text-xs text-muted-foreground">
                No departments match this search.
              </div>
            )}
          </CommandList>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t p-2">
            <span className="text-xs text-muted-foreground">
              {matches.length ? `Showing ${from}-${to} of ${matches.length}` : "No departments"}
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
