"use client";

import { useEffect, useState } from "react";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Button } from "@/components/ui/button";

type Customer = {
  id: number;
  name: string;
  code: string;
  tin: string | null;
  fullPayment: boolean;
  creditHold: boolean;
  atc: string | null;
};
type Item = { id: number; kind: string; label: string; available: number };
type Line = Pick<Item, "id" | "kind"> & { amount: number };
type Summary = {
  id: string;
  revision: number;
  customer_name: string;
  remarks: string;
};
type Draft = {
  id?: string;
  revision?: number;
  customerId: number;
  items: Line[];
  credits: Line[];
  payment: {
    methodId: number | null;
    amount: number;
    reference?: string;
    bank?: string;
    checkDate?: string | null;
  };
  withholding: { amount: number; certificate?: string };
  remarks: string;
};
const blank: Draft = {
  customerId: 0,
  items: [],
  credits: [],
  payment: { amount: 0, methodId: null },
  withholding: { amount: 0 },
  remarks: "",
};
const money = (n: number) =>
  (n / 100).toLocaleString("en-PH", { style: "currency", currency: "PHP" });
const field = "block w-full rounded-md border bg-background p-2 mt-1";
const key = (i: Line | Item) => i.kind + ":" + i.id;

async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await fetch(
    "/api/fm/collection-and-receivables/collection-entries/" + path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    },
  );
  const result = await res.json();
  if (!res.ok)
    throw Error(result.error || "Unable to load Collection Entries.");
  return result.data;
}

export default function Entries({
  collector,
  date,
}: {
  collector: string;
  date: string;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [methods, setMethods] = useState<
    { method_id: number; method_name: string }[]
  >([]);
  const [drafts, setDrafts] = useState<Summary[]>([]);
  const [form, setForm] = useState<Draft>(blank);
  const [sources, setSources] = useState<{ items: Item[]; credits: Item[] }>({
    items: [],
    credits: [],
  });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const customer = customers.find((c) => c.id === form.customerId);
  useEffect(() => {
    let active = true;
    Promise.all([
      api<Customer[]>("customers"),
      api<typeof methods>("payment-methods"),
      api<Summary[]>("drafts"),
    ])
      .then(([c, m, d]) => {
        if (active) {
          setCustomers(c);
          setMethods(m);
          setDrafts(d);
        }
      })
      .catch((e) => {
        if (active) setMessage(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function perform(task: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await task();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  async function open(next: Draft) {
    const query = "?customerId=" + next.customerId;
    const [items, credits] = next.customerId
      ? await Promise.all([
          api<Item[]>(
            "open-items" + query + (next.id ? "&draftId=" + next.id : ""),
          ),
          api<Item[]>("credits" + query),
        ])
      : [[], []];
    setSources({ items, credits });
    setForm(next);
  }
  async function save(remove = false) {
    if (
      remove &&
      !window.confirm("Delete " + form.id + " and release its invoices?")
    )
      return;
    const { id, ...data } = form;
    const result = await api<{ id: string }>(
      id ? "drafts/" + id : "drafts",
      remove ? "DELETE" : id ? "PATCH" : "POST",
      remove ? { revision: form.revision } : data,
    );
    setForm(blank);
    setMessage(result.id + (remove ? " deleted." : " saved."));
    setDrafts(await api<Summary[]>("drafts"));
  }
  return (
    <main className="mx-auto max-w-6xl space-y-5 p-5 text-sm">
      <header>
        <h1 className="text-2xl font-semibold">Collection Entries</h1>
        <p className="text-muted-foreground">
          {collector} · {date} · Drafts only
        </p>
      </header>
      <p role="status" className="font-medium">
        {message}
      </p>
      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void perform(() => save());
          }}
        >
          <fieldset
            disabled={busy}
            className="min-w-0 space-y-4 rounded-xl border bg-card p-5"
          >
            <h2 className="text-lg font-semibold">
              {form.id || "New customer draft"}
            </h2>
            <div>
              Customer
              <SearchableSelect
                placeholder="Select a customer"
                value={String(form.customerId || "")}
                options={customers.map((c) => ({
                  value: String(c.id),
                  label: c.code + " · " + c.name,
                }))}
                onValueChange={(value) =>
                  void perform(() =>
                    open({ ...blank, customerId: Number(value) }),
                  )
                }
              />
            </div>
            {customer && (
              <>
                <p>
                  TIN {customer.tin || "unavailable"} ·{" "}
                  {customer.fullPayment
                    ? "Full payment required"
                    : "Partial payment allowed"}{" "}
                  · {customer.creditHold ? "Credit hold" : "No credit hold"} ·
                  ATC {customer.atc || "unassigned"}
                </p>
                {(["items", "credits"] as const).map((group) => (
                  <section key={group} className="space-y-2">
                    <h3 className="font-semibold">
                      {group === "items"
                        ? "Open invoices and debit memos"
                        : "Available credits"}
                    </h3>
                    {!sources[group].length && (
                      <p className="text-muted-foreground">No eligible items</p>
                    )}
                    {sources[group].map((item) => {
                      const selected = form[group].find(
                        (x) => key(x) === key(item),
                      );
                      const others = form[group].filter(
                        (x) => key(x) !== key(item),
                      );
                      const change = (amount: number | null) =>
                        setForm({
                          ...form,
                          [group]:
                            amount === null
                              ? others
                              : [
                                  ...others,
                                  { kind: item.kind, id: item.id, amount },
                                ],
                        });
                      return (
                        <div
                          key={key(item)}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <label>
                            <input
                              type="checkbox"
                              checked={!!selected}
                              onChange={(e) =>
                                change(e.target.checked ? item.available : null)
                              }
                            />{" "}
                            {item.label} · {money(item.available)}
                          </label>
                          {selected && (
                            <input
                              aria-label={"Apply " + item.label}
                              className="w-32 rounded border p-2"
                              type="number"
                              min="0"
                              step="0.01"
                              max={item.available / 100}
                              value={selected.amount / 100}
                              onChange={(e) =>
                                change(Math.round(Number(e.target.value) * 100))
                              }
                            />
                          )}
                        </div>
                      );
                    })}
                    {form[group]
                      .filter(
                        (line) =>
                          !sources[group].some((s) => key(s) === key(line)),
                      )
                      .map((line) => (
                        <Button
                          type="button"
                          variant="outline"
                          key={key(line)}
                          onClick={() =>
                            setForm({
                              ...form,
                              [group]: form[group].filter((x) => x !== line),
                            })
                          }
                        >
                          Remove unavailable {line.kind} #{line.id}
                        </Button>
                      ))}
                  </section>
                ))}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    Payment method
                    <SearchableSelect
                      placeholder="Choose later"
                      value={String(form.payment.methodId || "")}
                      options={[
                        { value: "0", label: "Choose later" },
                        ...methods.map((m) => ({
                          value: String(m.method_id),
                          label: m.method_name,
                        })),
                      ]}
                      onValueChange={(value) =>
                        setForm({
                          ...form,
                          payment: {
                            ...form.payment,
                            methodId: Number(value) || null,
                          },
                        })
                      }
                    />
                  </div>
                  <label>
                    Amount (PHP)
                    <input
                      className={field}
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.payment.amount / 100}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          payment: {
                            ...form.payment,
                            amount: Math.round(Number(e.target.value) * 100),
                          },
                        })
                      }
                    />
                  </label>
                </div>
                <label className="block">
                  Remarks
                  <textarea
                    className={field}
                    value={form.remarks}
                    maxLength={1000}
                    onChange={(e) =>
                      setForm({ ...form, remarks: e.target.value })
                    }
                  />
                </label>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!customer} type="submit">
                Save draft
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setForm(blank)}
              >
                New draft
              </Button>
              {form.id && (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => void perform(() => save(true))}
                >
                  Delete draft
                </Button>
              )}
            </div>
          </fieldset>
        </form>
        <aside className="rounded-xl border p-5">
          <h2 className="mb-3 text-lg font-semibold">Saved drafts</h2>
          {!busy && !drafts.length && <p>No drafts yet</p>}
          {drafts.map((d) => (
            <button
              key={d.id}
              disabled={busy}
              className="block w-full break-words border-t py-3 text-left hover:bg-muted"
              onClick={() =>
                void perform(async () =>
                  open(await api<Draft>("drafts/" + d.id)),
                )
              }
            >
              <strong>{d.id}</strong>
              <br />
              {d.customer_name}
              <br />
              {d.remarks}
            </button>
          ))}
        </aside>
      </div>
    </main>
  );
}
