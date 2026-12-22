"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ProductionModuleData, WorkflowModule } from "../production";

export { DataTable } from "./controls";

export const choices = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
export const statusBadge = (value: string) => <Badge variant="outline">{value}</Badge>;

function formatLongDate(value: string): string {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(
      new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
    );
  }
  return value;
}

export function Summary({ items }: { items: [string, string | number][] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map(([label, value]) => (
        <Card key={label}>
          <CardContent className="p-5">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="mt-2 text-2xl font-semibold">{value}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export interface ProductionPageContext<T extends ProductionModuleData> {
  data: T;
  busy: boolean;
  reload: () => Promise<void>;
  mutate: (body: Record<string, unknown>) => Promise<T>;
}

function moduleUrl(module: WorkflowModule) {
  return `/api/fm/collection-and-receivables/${module}`;
}

export function ModulePage<T extends ProductionModuleData>({
  title,
  description,
  module,
  children,
}: {
  title: string;
  description: string;
  module: WorkflowModule;
  children: (context: ProductionPageContext<T>) => ReactNode;
}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(moduleUrl(module), { cache: "no-store" });
      const payload = (await response.json().catch(() => null)) as { data?: T; error?: string } | null;
      if (!response.ok || !payload?.data) throw new Error(payload?.error || `Live records could not be loaded (HTTP ${response.status}).`);
      setData(payload.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Live records could not be loaded.");
    } finally {
      setBusy(false);
    }
  }, [module]);

  async function mutate(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(moduleUrl(module), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => null)) as { data?: T; error?: string } | null;
      if (!response.ok || !payload?.data) throw new Error(payload?.error || "The server did not confirm this change.");
      setData(payload.data);
      return payload.data;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "The server did not confirm this change.";
      setError(message);
      throw reason;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Collection and Receivables</p>
          <h1 className="text-xl font-bold tracking-tight text-foreground">{title}</h1>
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void load()}>Reload live records</Button>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3 text-xs">
         <span>{data ? `Live records connected. Business date: ${formatLongDate(data.businessDate)}.` : "Loading live records..."}</span>
        {data && <span className="font-medium">Signed-in role: {data.actor.role}</span>}
      </div>
      {error && <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
      {data && children({ data, busy, reload: load, mutate })}
      {!busy && !data && !error && <Card><CardContent className="p-5">No live records are available.</CardContent></Card>}
    </div>
  );
}
