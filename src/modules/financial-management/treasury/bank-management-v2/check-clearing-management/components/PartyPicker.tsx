"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { createParty, fetchParties, type PartyOption } from "../providers/checksApi";
import { OptionCombobox } from "./OptionCombobox";

type PartyKind = "supplier" | "customer";

type Props = {
  id: string;
  kind: PartyKind;
  label: string;
  required?: boolean;
  value: string;
  onChange: (name: string) => void;
  error?: string;
  disabled?: boolean;
};

const COPY: Record<PartyKind, { placeholder: string; search: string; empty: string; create: string; title: string; sentence: string }> = {
  supplier: {
    placeholder: "Pick the supplier",
    search: "Search suppliers by name…",
    empty: "No supplier matches.",
    create: "New supplier",
    title: "New supplier",
    sentence: "Adds the supplier to the non-trade supplier master, then links it to this check.",
  },
  customer: {
    placeholder: "Pick the customer",
    search: "Search customers by name or code…",
    empty: "No customer matches.",
    create: "New customer",
    title: "New customer",
    sentence: "Adds the customer to the customer masterlist, then links it to this check.",
  },
};

/**
 * The payee is a non-trade supplier and the payor is a customer, so both fields
 * read their options from the masterlists and offer an inline create for the
 * counterparty that is not registered yet.
 */
export function PartyPicker({ id, kind, label, required, value, onChange, error, disabled }: Props) {
  const copy = COPY[kind];
  const [options, setOptions] = useState<PartyOption[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ name: "", code: "", storeName: "" });
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  const load = useCallback(
    async (query: string) => {
      setLoading(true);
      try {
        setOptions(await fetchParties(kind, query));
      } catch {
        setOptions([]);
      } finally {
        setLoading(false);
      }
    },
    [kind],
  );

  // One request per pause in typing, not one per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => void load(search), 250);
    return () => clearTimeout(timer);
  }, [search, load]);

  async function submitCreate() {
    setSaving(true);
    setCreateError(null);
    setFieldErrors({});
    try {
      const party = await createParty({
        kind,
        name: form.name,
        code: kind === "customer" ? form.code : undefined,
        storeName: kind === "customer" ? form.storeName : undefined,
      });
      onChange(party.label);
      setOptions((current) => [party, ...current.filter((option) => option.id !== party.id)]);
      setCreateOpen(false);
      setForm({ name: "", code: "", storeName: "" });
      setSearch("");
    } catch (error) {
      const failure = error as Error & { fieldErrors?: Record<string, string[]> };
      setFieldErrors(failure.fieldErrors ?? {});
      setCreateError(failure.message || "Could not save the party.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {label} {required ? <span className="text-destructive">*</span> : null}
      </Label>
      <OptionCombobox
        id={id}
        options={options.map((option) => ({
          value: option.label,
          label: option.label,
          description: option.description ?? undefined,
          searchText: [option.label, option.description].filter(Boolean).join(" "),
        }))}
        value={value}
        onChange={onChange}
        placeholder={copy.placeholder}
        searchPlaceholder={copy.search}
        emptyLabel={copy.empty}
        onSearchChange={setSearch}
        loading={loading}
        createLabel={copy.create}
        onCreate={() => {
          setCreateError(null);
          setFieldErrors({});
          setCreateOpen(true);
        }}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
      />
      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      <Dialog open={createOpen} onOpenChange={(next) => !saving && setCreateOpen(next)}>
        <DialogContent className="w-[95vw] sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.sentence}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${id}-new-name`}>
                Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id={`${id}-new-name`}
                value={form.name}
                maxLength={160}
                autoFocus
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
              {fieldErrors.name ? <p className="text-xs text-destructive">{fieldErrors.name[0]}</p> : null}
            </div>
            {kind === "customer" ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor={`${id}-new-code`}>
                    Customer code <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id={`${id}-new-code`}
                    value={form.code}
                    maxLength={24}
                    placeholder="MAIN-31275"
                    className="font-mono"
                    onChange={(event) => setForm({ ...form, code: event.target.value })}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    The customer masterlist keys every row on its code, so it cannot be left blank.
                  </p>
                  {fieldErrors.code ? <p className="text-xs text-destructive">{fieldErrors.code[0]}</p> : null}
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`${id}-new-store`}>Store name</Label>
                  <Input
                    id={`${id}-new-store`}
                    value={form.storeName}
                    maxLength={160}
                    placeholder="Defaults to the name above"
                    onChange={(event) => setForm({ ...form, storeName: event.target.value })}
                  />
                </div>
              </>
            ) : null}
            {createError ? <p className="text-xs text-destructive">{createError}</p> : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" onClick={submitCreate} disabled={saving || !form.name.trim()}>
              {saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              Save and link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
