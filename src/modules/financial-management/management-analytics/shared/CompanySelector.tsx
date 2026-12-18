"use client";

import { useEffect, useState } from "react";
import { Building2 } from "lucide-react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface CompanyOption {
  code: string;
  name: string;
}

let cachedCompanies: CompanyOption[] | null = null;
let companiesRequest: Promise<CompanyOption[]> | null = null;

function loadCompanies(): Promise<CompanyOption[]> {
  if (cachedCompanies) return Promise.resolve(cachedCompanies);
  if (!companiesRequest) {
    companiesRequest = fetch("/api/fm/management-analytics/companies", { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as
          | { success: true; data: { companies?: CompanyOption[] } }
          | { success: false }
          | null;
        if (!res.ok || !body || body.success !== true) return [];
        const list = (body.data.companies ?? [])
          .map((row) => ({ code: row.code.toLowerCase(), name: row.name || row.code }))
          .filter((row) => row.code && row.code !== "grp");
        if (list.length > 0) cachedCompanies = list;
        return list;
      })
      .catch(() => [])
      .finally(() => {
        companiesRequest = null;
      });
  }
  return companiesRequest;
}

/**
 * Global company switcher shown in the Management Analytics control strip so a company can be
 * changed on any screen without returning to Group Overview.
 */
export function CompanySelector({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [companies, setCompanies] = useState<CompanyOption[]>(() => cachedCompanies ?? []);

  useEffect(() => {
    let alive = true;
    void loadCompanies().then((list) => {
      if (alive) setCompanies(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const normalized = value && value.toUpperCase() !== "ALL" ? value.toLowerCase() : "ALL";

  return (
    <div className="flex items-center gap-1.5 px-2.5 py-1">
      <Building2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <Select value={normalized} onValueChange={onChange}>
        <SelectTrigger
          aria-label="Company"
          className="h-6 w-[200px] min-w-0 overflow-hidden border-0 bg-transparent px-1 text-xs font-medium shadow-none focus:ring-0 [&>span]:truncate"
        >
          <SelectValue placeholder="Every company" />
        </SelectTrigger>
        <SelectContent
          position="popper"
          sideOffset={4}
          className="max-h-72 [&_[data-slot=select-item]]:whitespace-nowrap"
        >
          <SelectItem value="ALL">Every company</SelectItem>
          {companies.map((company) => (
            <SelectItem key={company.code} value={company.code}>
              {company.code.toUpperCase()} · {company.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
