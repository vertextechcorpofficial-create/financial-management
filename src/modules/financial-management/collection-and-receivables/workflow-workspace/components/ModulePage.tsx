"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkflowPreview } from "../hooks/useWorkflowPreview";
import { DEMO_ACTORS } from "../fixtures/demo";
import type { AREngine } from "../domain/engine";
import type { ARState, Actor } from "../types";
import { DataTable, TextField } from "./controls";

export const choices = (values: readonly string[]) =>
  values.map((value) => ({ value, label: value }));
export const statusBadge = (value: string) => (
  <Badge variant="outline">{value}</Badge>
);
export type PageContext = {
  state: ARState;
  actor: Actor;
  busy: boolean;
  save: (work: (engine: AREngine) => unknown) => Promise<void>;
  modal: (title: string, body: ReactNode) => void;
  action: (
    title: string,
    fields: { key: string; label: string; value?: string; type?: string }[],
    work: (engine: AREngine, values: Record<string, string>) => unknown,
  ) => void;
  history: (ids: string[], title?: string) => void;
};

export function ActionForm({
  fields,
  submit,
  onSubmit,
}: {
  fields: { key: string; label: string; value?: string; type?: string }[];
  submit: string;
  onSubmit: (values: Record<string, string>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(fields.map((f) => [f.key, f.value || ""])),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        void onSubmit(values)
          .catch((error) =>
            setError(error instanceof Error ? error.message : "Action failed"),
          )
          .finally(() => setBusy(false));
      }}
    >
      {fields.map((f) => (
        <TextField
          key={f.key}
          label={f.label}
          type={f.type}
          value={values[f.key]}
          onChange={(value) => setValues({ ...values, [f.key]: value })}
        />
      ))}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Button disabled={busy}>{submit}</Button>
    </form>
  );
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

export function ModulePage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: (context: PageContext) => ReactNode;
}) {
  const [actorId, setActorId] = useState("demo-fm");
  const actor = DEMO_ACTORS.find((a) => a.id === actorId)!;
  const { state, error, busy, execute, reload, openPreview } =
    useWorkflowPreview(actor);
  const [dialog, setDialog] = useState<{
    title: string;
    body: ReactNode;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const modal = (title: string, body: ReactNode) => setDialog({ title, body });
  async function save(work: (engine: AREngine) => unknown) {
    await execute(work);
    setNotice("Saved in local demo storage. No production posting performed.");
    setDialog(null);
  }
  const context: PageContext | null = state
    ? {
        state,
        actor,
        busy,
        save,
        modal,
        action: (title, fields, work) =>
          modal(
            title,
            <ActionForm
              fields={fields}
              submit={title}
              onSubmit={(values) => save((engine) => work(engine, values))}
            />,
          ),
        history: (ids, title = "Read-only audit history") =>
          modal(
            title,
            <DataTable
              headers={["Timestamp", "Actor", "Action", "Details"]}
              rows={state.audit
                .filter((a) => ids.includes(a.recordId))
                .slice()
                .reverse()
                .map((a) => [
                  a.timestamp,
                  a.actorName,
                  a.action,
                  <pre
                    key={a.id}
                    className="max-w-md whitespace-pre-wrap break-words text-xs"
                  >
                    {JSON.stringify(
                      { before: a.before, after: a.after },
                      null,
                      2,
                    )}
                  </pre>,
                ])}
            />,
          ),
      }
    : null;
  return (
    <div className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">
            Collection and Receivables
          </p>
          <h1 className="text-xl font-bold tracking-tight text-foreground">{title}</h1>
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void reload()}>
          Reload
        </Button>
      </header>
      <nav
        aria-label="Collection feature pages"
        className="flex flex-wrap gap-4 text-sm"
      >
        {[
          ["collection-follow-ups", "Collection Follow Ups"],
          ["subscription-plans", "Subscription Plans"],
          ["period-close-ecl", "Period Close & ECL"],
        ].map(([path, label]) => (
          <a
            className="text-primary underline underline-offset-4"
            key={path}
            href={`/fm/collection-and-receivables/${path}`}
          >
            {label}
          </a>
        ))}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3 text-xs">
        <span>
          Local demo only. Browser storage and simulated roles; no remote
          posting or message delivery.
          {state && ` Business date: ${state.businessDate}.`}
        </span>
        <label className="flex items-center gap-2">
          Demo workflow role
          <select
            aria-label="Demo workflow role"
            className="rounded border bg-background p-2"
            value={actorId}
            onChange={(event) => setActorId(event.target.value)}
          >
            {DEMO_ACTORS.filter((a) => ["AR", "FM", "GM"].includes(a.role)).map(
              (a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ),
            )}
          </select>
        </label>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      {context ? children(context) : (
        <Card>
          <CardContent className="space-y-3 p-5">
            <p className="font-medium">Live workflow persistence is not configured</p>
            <p className="text-sm text-muted-foreground">
              These workflows require authenticated transactional commands before live use.
              The isolated preview uses sample records, simulated roles and separate browser
              storage. It does not read or change the customer masterlist, receipt register,
              subscription records or accounting ledger.
            </p>
            <Button disabled={busy} onClick={() => void openPreview()}>
              Open Isolated Workflow Preview
            </Button>
          </CardContent>
        </Card>
      )}
      <Dialog
        open={!!dialog}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{dialog?.title}</DialogTitle>
            <DialogDescription>
              Local demo workflow. History is read-only; financial actions are
              validated before saving.
            </DialogDescription>
          </DialogHeader>
          {dialog?.body}
        </DialogContent>
      </Dialog>
    </div>
  );
}
