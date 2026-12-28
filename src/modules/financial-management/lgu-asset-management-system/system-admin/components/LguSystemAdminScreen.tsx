"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RowActions } from "../../shared/RowActions";

/**
 * The LGU asset management system's own administration. Owns the LGU reference data only:
 * asset classes, conditions and offices. User access is managed in VOS User Management.
 */

const API = "/api/fm/lgu-asset-management-system/system-admin";
const JSON_HEADERS = { "Content-Type": "application/json" };

type Kind = "class" | "condition" | "office";

interface Row {
  id: number;
  values: Record<string, string>;
  /** retired rows stay for old assets but are hidden from new ones */
  status?: string;
  /** how many assets point at this row. Above zero, delete is refused */
  usage?: number;
}

interface ListsPayload {
  classes: Row[];
  conditions: Row[];
  offices: Row[];
  usage: Record<string, number>;
}

interface Column {
  field: string;
  label: string;
  kind: "text" | "select";
  options?: { value: string; label: string }[];
}

const YES_NO = [
  { value: "1", label: "Yes" },
  { value: "0", label: "No" },
];

async function call(path: string, init?: RequestInit) {
  const res = await fetch(API + path, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body && body.message) || "Request failed");
  return body;
}

function valueOf(values: Record<string, string>, field: string): string {
  return values[field] ?? "";
}

function ListCard({
  kind,
  title,
  hint,
  columns,
  rows,
  onSaved,
  setError,
  setNotice,
}: {
  kind: Kind;
  title: string;
  hint: string;
  columns: Column[];
  rows: Row[];
  onSaved: () => Promise<void>;
  setError: (v: string | null) => void;
  setNotice: (v: string | null) => void;
}) {
  const [edits, setEdits] = React.useState<Record<number, Record<string, string>>>({});
  const [fresh, setFresh] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);

  async function act(row: Row, action: "retire" | "restore" | "delete") {
    if (action === "delete") {
      const ok = window.confirm(
        "Remove this row from the " + title.toLowerCase() + " list?\n\nThis cannot be undone. It is only allowed while no asset points at it."
      );
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      const kindName =
        action === "retire" ? "reference-retire" : action === "restore" ? "reference-restore" : "reference-delete";
      await call("", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ kind: kindName, list: kind, id: row.id }) });
      setNotice(
        title +
          (action === "retire" ? ": retired, it is hidden from new assets." : action === "restore" ? ": back in the lists." : ": row removed.")
      );
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function save(id: number | null) {
    const values = id === null ? fresh : edits[id] ?? {};
    setBusy(true);
    setError(null);
    try {
      await call("", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ kind, id, values }) });
      setNotice(title + (id === null ? ": row added." : ": row saved."));
      if (id === null) setFresh({});
      else
        setEdits((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/70 bg-card/40 p-4">
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-1 text-sm text-muted-foreground">{hint}</div>

      <div className="mt-3 flex flex-wrap items-end gap-2 rounded-md border bg-muted/20 p-2">
        {columns.map((column) => (
          <div key={column.field} className="min-w-[160px] flex-1">
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">{column.label}</span>
              {column.kind === "select" ? (
                <select
                  className="cursor-pointer h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={valueOf(fresh, column.field)}
                  onChange={(e) => setFresh({ ...fresh, [column.field]: e.target.value })}
                >
                  <option value="">choose</option>
                  {(column.options ?? []).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  placeholder={"new " + column.label.toLowerCase()}
                  value={valueOf(fresh, column.field)}
                  onChange={(e) => setFresh({ ...fresh, [column.field]: e.target.value })}
                />
              )}
            </label>
          </div>
        ))}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(null)}>
          Add
        </Button>
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-background">
            <tr className="border-b text-left">
              {columns.map((column) => (
                <th key={column.field} className="p-2">
                  {column.label}
                </th>
              ))}
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const values = { ...row.values, ...edits[row.id] };
              return (
                <tr key={row.id} className="border-b last:border-0">
                  {columns.map((column) => (
                    <td key={column.field} className="p-2 align-top">
                      {column.kind === "select" ? (
                        <select
                          className="cursor-pointer h-9 rounded-md border bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          value={valueOf(values, column.field)}
                          onChange={(e) => setEdits({ ...edits, [row.id]: { ...edits[row.id], [column.field]: e.target.value } })}
                        >
                          <option value="">choose</option>
                          {(column.options ?? []).map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Input
                          value={valueOf(values, column.field)}
                          onChange={(e) => setEdits({ ...edits, [row.id]: { ...edits[row.id], [column.field]: e.target.value } })}
                        />
                      )}
                    </td>
                  ))}
                  <td className="p-2 text-right align-top">
                    <div className="flex items-center justify-end gap-2">
                      {row.status && row.status !== "active" ? (
                        <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">retired</span>
                      ) : null}
                      <RowActions
                        canEdit
                        busy={busy}
                        retired={Boolean(row.status && row.status !== "active")}
                        usage={row.usage ?? 0}
                        noun={title.replace(/s$/, "").toLowerCase()}
                        onSave={() => void save(row.id)}
                        onToggle={() => void act(row, row.status && row.status !== "active" ? "restore" : "retire")}
                        onDelete={() => void act(row, "delete")}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} className="p-4 text-center text-sm text-muted-foreground">
                  Nothing here yet. Add the first row above.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function LguSystemAdminScreen({ email }: { email: string | null }) {
  const [lists, setLists] = React.useState<ListsPayload | null>(null);
  const [tab, setTab] = React.useState<Kind>("class");
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLists((await call("")) as ListsPayload);
  }, []);

  React.useEffect(() => {
    void load().catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [load]);

  const specs: { kind: Kind; title: string; hint: string; columns: Column[]; rows: Row[] }[] = [
    {
      kind: "class",
      title: "Asset classes",
      hint: "The class code and the property prefix are printed on the LGU property number, so change them with care.",
      columns: [
        { field: "code", label: "Code", kind: "text" },
        { field: "name", label: "Name", kind: "text" },
        { field: "property_prefix", label: "Property prefix", kind: "text" },
        { field: "default_life_months", label: "Default life months", kind: "text" },
        { field: "depreciable", label: "Depreciable", kind: "select", options: YES_NO },
      ],
      rows: (lists?.classes ?? []).map((row) => ({
        ...row,
        usage: lists?.usage?.["class:" + row.id] ?? 0,
      })),
    },
    {
      kind: "condition",
      title: "Conditions",
      hint: "What an asset's condition can be. Serviceable decides whether the asset counts as usable.",
      columns: [
        { field: "name", label: "Condition", kind: "text" },
        { field: "is_serviceable", label: "Serviceable", kind: "select", options: YES_NO },
      ],
      rows: (lists?.conditions ?? []).map((row) => ({
        ...row,
        usage: lists?.usage?.["condition:" + row.id] ?? 0,
      })),
    },
    {
      kind: "office",
      title: "Offices",
      hint: "The municipal offices that can hold an LGU asset.",
      columns: [
        { field: "code", label: "Code", kind: "text" },
        { field: "name", label: "Office", kind: "text" },
      ],
      rows: (lists?.offices ?? []).map((row) => ({
        ...row,
        usage: lists?.usage?.["office:" + row.id] ?? 0,
      })),
    },
  ];

  const active = specs.find((spec) => spec.kind === tab) ?? specs[0];

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">LGU Asset Management, System Admin</h1>
        {email ? <span className="text-sm text-muted-foreground">{email}</span> : null}
      </div>
      <p className="text-sm text-muted-foreground">
        The lists this module runs on: asset classes, conditions and offices.
      </p>

      <div className="flex flex-wrap items-center gap-1 rounded-md border bg-muted/20 p-2">
        {specs.map((spec) => (
          <Button key={spec.kind} size="sm" variant={tab === spec.kind ? "secondary" : "ghost"} onClick={() => setTab(spec.kind)}>
            {spec.title}
            <span className="ml-1.5 text-xs opacity-70">{spec.rows.length}</span>
          </Button>
        ))}
      </div>

      {error ? <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</div> : null}
      {notice ? <div className="rounded-md border bg-muted/40 p-3 text-sm">{notice}</div> : null}

      <ListCard
        key={active.kind}
        kind={active.kind}
        title={active.title}
        hint={active.hint}
        columns={active.columns}
        rows={active.rows}
        onSaved={load}
        setError={setError}
        setNotice={setNotice}
      />
    </div>
  );
}
