"use client";

import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import type { StatementCustomerInfo } from "../types";

interface CustomerHeaderCardProps {
  customer: StatementCustomerInfo;
}

export function CustomerHeaderCard({ customer }: CustomerHeaderCardProps) {
  const initial = (customer.name.trim()[0] || "C").toUpperCase();
  const metaParts = [
    customer.tin ? `TIN ${customer.tin}` : null,
    customer.vatStatus || null,
    customer.terms || null,
    customer.email || null,
  ].filter(Boolean);

  return (
    <Card className="border-border/70 shadow-xs">
      <CardContent className="flex items-center gap-4 py-5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-lg font-semibold text-white shadow-xs">
          {initial}
        </div>
        <div className="min-w-0 space-y-0.5">
          <h2 className="truncate text-base font-semibold tracking-tight text-foreground">
            {customer.name}
          </h2>
          {customer.address ? (
            <p className="truncate text-xs text-muted-foreground">
              {customer.address}
            </p>
          ) : null}
          {metaParts.length > 0 ? (
            <p className="truncate text-xs text-muted-foreground">
              {metaParts.join(" · ")}
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
