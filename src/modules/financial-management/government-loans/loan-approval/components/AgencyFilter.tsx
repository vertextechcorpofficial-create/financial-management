"use client";

import * as React from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export function AgencyFilter({ label, value, onChange, agencies, placeholder = "All agencies", disabled = false }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  agencies?: { id: number; name: string }[];
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const options = React.useMemo(() => [
    { value: "", label: placeholder },
    ...(agencies ?? []).map(item => ({ value: String(item.id), label: item.name })),
  ], [agencies, placeholder]);
  const selectedLabel = options.find(option => option.value === value)?.label ?? placeholder;

  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" role="combobox" aria-label={label} aria-expanded={open}
        className="w-64 justify-between" disabled={disabled}>
        <span className="truncate">{selectedLabel}</span>
        <ChevronsUpDown aria-hidden="true" className="ml-2 size-4 shrink-0 opacity-50" />
      </Button>
    </PopoverTrigger>
    <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
      <Command>
        <CommandInput placeholder={`Search ${placeholder.toLowerCase()}...`} />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandGroup>
            {options.map(option => <CommandItem key={option.value || "all"} value={option.label}
              onSelect={() => { onChange(option.value); setOpen(false); }}>
              <Check className={cn("mr-2 size-4", value === option.value ? "opacity-100" : "opacity-0")} />
              {option.label}
            </CommandItem>)}
          </CommandGroup>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>;
}
