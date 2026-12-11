"use client";

import type { ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function FilterBar({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <div aria-label={label} className={cn("grid gap-3 border-b border-border/50 px-4 py-3 sm:grid-cols-2 xl:grid-cols-4", className)}>
      {children}
    </div>
  );
}

export function FilterField({ label, htmlFor, children, className }: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={htmlFor} className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

export function SearchInput({ id, value, onChange, placeholder, disabled, maxLength, className, ariaLabel }: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        id={id}
        type="search"
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="pl-9"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function ClearFiltersButton({ onClick, disabled, children = "Clear filters" }: {
  onClick: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <Button type="button" variant="ghost" size="sm" className="h-9" disabled={disabled} onClick={onClick}>
      <X className="mr-1 h-4 w-4" aria-hidden="true" />
      {children}
    </Button>
  );
}
