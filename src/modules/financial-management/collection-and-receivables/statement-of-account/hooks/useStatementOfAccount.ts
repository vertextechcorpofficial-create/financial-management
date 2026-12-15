"use client";

import * as React from "react";
import { toast } from "sonner";
import type {
  BulkCandidate,
  CustomerOption,
  SendBulkStatementPayload,
  SendStatementPayload,
  StatementOfAccountData,
  StatementPrintTemplate,
} from "../types";
import {
  fetchBulkCandidates,
  fetchCustomers,
  fetchStatementOfAccount,
  sendBulkStatements,
  sendStatement,
} from "../providers/fetchProvider";
import {
  getDefaultStatementTemplate,
  loadStoredTemplates,
  saveStoredTemplates,
} from "../utils/formatters";

export function useStatementOfAccount() {
  const [customers, setCustomers] = React.useState<CustomerOption[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = React.useState<string>("");
  const [statement, setStatement] = React.useState<StatementOfAccountData | null>(null);
  const [loading, setLoading] = React.useState<boolean>(true);
  const [customersLoading, setCustomersLoading] = React.useState<boolean>(true);
  const [error, setError] = React.useState<string | null>(null);

  const [bulkCandidates, setBulkCandidates] = React.useState<BulkCandidate[]>([]);
  const [bulkLoading, setBulkLoading] = React.useState<boolean>(false);
  const [sending, setSending] = React.useState<boolean>(false);

  const [templates, setTemplates] = React.useState<StatementPrintTemplate[]>(() => [
    getDefaultStatementTemplate(),
  ]);
  const [selectedTemplateId, setSelectedTemplateId] = React.useState<string>("default-soa");

  React.useEffect(() => {
    const loaded = loadStoredTemplates();
    setTemplates(loaded);
    const def = loaded.find((t) => t.isDefault) ?? loaded[0];
    if (def) setSelectedTemplateId(def.id);
  }, []);

  const loadStatement = React.useCallback(async (customerId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchStatementOfAccount(customerId || undefined);
      setStatement(data);
      if (!customerId && data.customer.id) {
        setSelectedCustomerId(data.customer.id);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load statement of account.";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    setCustomersLoading(true);
    fetchCustomers()
      .then((list) => {
        if (!active) return;
        setCustomers(list);
      })
      .catch((err: unknown) => {
        if (!active) return;
        console.error("[useStatementOfAccount] customers error:", err);
      })
      .finally(() => {
        if (active) setCustomersLoading(false);
      });

    void loadStatement();

    return () => {
      active = false;
    };
  }, [loadStatement]);

  const handleSelectCustomer = React.useCallback(
    (customerId: string) => {
      setSelectedCustomerId(customerId);
      void loadStatement(customerId);
    },
    [loadStatement],
  );

  const loadBulkCandidates = React.useCallback(async () => {
    setBulkLoading(true);
    try {
      const list = await fetchBulkCandidates();
      setBulkCandidates(list);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load customers with balance due.";
      toast.error(msg);
    } finally {
      setBulkLoading(false);
    }
  }, []);

  const handleSendStatement = React.useCallback(
    async (payload: SendStatementPayload) => {
      setSending(true);
      try {
        await sendStatement(payload);
        toast.success("Statement of account sent successfully.");
        await loadStatement(selectedCustomerId || payload.customerId);
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to send statement.";
        toast.error(msg);
        return false;
      } finally {
        setSending(false);
      }
    },
    [loadStatement, selectedCustomerId],
  );

  const handleSendBulkStatements = React.useCallback(
    async (payload: SendBulkStatementPayload) => {
      setSending(true);
      try {
        await sendBulkStatements(payload);
        toast.success(
          `Statements sent to ${payload.customerIds.length} customer(s).`,
        );
        await loadStatement(selectedCustomerId || undefined);
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to send bulk statements.";
        toast.error(msg);
        return false;
      } finally {
        setSending(false);
      }
    },
    [loadStatement, selectedCustomerId],
  );

  const saveTemplate = React.useCallback((updated: StatementPrintTemplate, isNew: boolean) => {
    setTemplates((prev) => {
      let next: StatementPrintTemplate[];
      if (isNew) {
        next = [...prev, updated];
      } else {
        next = prev.map((t) => (t.id === updated.id ? updated : t));
      }
      if (updated.isDefault) {
        next = next.map((t) =>
          t.id === updated.id ? { ...t, isDefault: true } : { ...t, isDefault: false },
        );
      }
      saveStoredTemplates(next);
      return next;
    });
    setSelectedTemplateId(updated.id);
    toast.success(isNew ? "Print template created." : "Print template saved.");
  }, []);

  const activeTemplate = React.useMemo(
    () =>
      templates.find((t) => t.id === selectedTemplateId) ??
      templates[0] ??
      getDefaultStatementTemplate(),
    [templates, selectedTemplateId],
  );

  return {
    customers,
    customersLoading,
    selectedCustomerId,
    handleSelectCustomer,
    statement,
    loading,
    error,
    refresh: () => loadStatement(selectedCustomerId || undefined),
    bulkCandidates,
    bulkLoading,
    loadBulkCandidates,
    sending,
    handleSendStatement,
    handleSendBulkStatements,
    templates,
    selectedTemplateId,
    setSelectedTemplateId,
    activeTemplate,
    saveTemplate,
  };
}
