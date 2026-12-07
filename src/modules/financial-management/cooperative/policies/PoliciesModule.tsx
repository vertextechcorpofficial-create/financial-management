"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle, BookOpen, FileText, History, Landmark, ListChecks, Package, Settings2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CooperativePageHero } from "../components/CooperativePageHero";
import { MetricCard } from "../members/components";
import { LoanProducts } from "./components/LoanProducts";
import { SavingsPolicies } from "./components/SavingsPolicies";
import { RequiredDocuments } from "./components/RequiredDocuments";
import { PolicyAccounts } from "./components/PolicyAccounts";
import { PolicyHistory } from "./components/PolicyHistory";
import { PolicyVersions } from "./components/PolicyVersions";
import { policiesApi, policyRequest } from "./policy-client";
import { policyVersionDate } from "./policy-labels";
import { accountPurposes, type PolicyState, type PolicyVersionSummary } from "./policy-types";

const tabs = [
  ["products", "Loan products", Package],
  ["settings", "Savings & membership", Landmark],
  ["documents", "Required documents", FileText],
  ["accounts", "Chart of accounts & mappings", BookOpen],
  ["versions", "Version history", History],
  ["history", "Change history", ListChecks],
] as const;

const tabTriggerClass = "shrink-0 gap-1.5 whitespace-nowrap data-[state=active]:bg-background";

export default function PoliciesModule() {
  const [state, setState] = useState<PolicyState>();
  const [versions, setVersions] = useState<PolicyVersionSummary[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [tab, setTab] = useState("products");

  const load = useCallback((signal?: AbortSignal) => {
    return policyRequest<PolicyState>(policiesApi, { signal }).then(latest => {
      if (!signal?.aborted) {
        setState(current => !current || latest.revision >= current.revision ? latest : current);
        setError("");
      }
      return latest;
    }).catch(cause => {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "Unable to load policies.");
      throw cause;
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(() => undefined);
    return () => controller.abort();
  }, [load, retry]);

  const loadVersions = useCallback(() => {
    return policyRequest<{ items: PolicyVersionSummary[] }>(`${policiesApi}/versions`)
      .then(result => setVersions(result.items))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadVersions();
  }, [loadVersions, retry]);

  const refresh = useCallback(async () => {
    const latest = await load();
    await loadVersions();
    return latest;
  }, [load, loadVersions]);

  const activeVersion = versions.find(version => version.status === "ACTIVE");
  const products = state?.products ?? [];
  const openProducts = products.filter(product => product.isOpen).length;
  const documentTypes = state?.documentTypes ?? [];
  const activeDocumentTypes = documentTypes.filter(type => type.isActive).length;
  const mappings = state?.mappings ?? [];
  const context = state ? { state, refresh } : null;

  return <main className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
    <CooperativePageHero
      icon={Settings2}
      title="Policies"
      description="Manage loan products, savings rules, document requirements, and chart-of-accounts mappings. Saving publishes a new policy version."
      actions={<Button type="button" variant="outline" onClick={() => setTab("versions")}>
        <History className="size-4" /> Version history
      </Button>}
    />

    {error && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3">
      <AlertTriangle className="size-4 shrink-0 text-destructive" />
      <p className="min-w-0 flex-1 text-sm text-destructive">{error}</p>
      <Button size="sm" variant="outline" onClick={() => { setError(""); setRetry(value => value + 1); }}>Retry</Button>
    </div>}

    {!context && !error && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-28 animate-pulse rounded-xl border bg-muted/30" />)}
      </div>
      <p role="status" className="text-sm text-muted-foreground">Loading policies…</p>
    </>}

    {context && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          icon={Settings2}
          label="Active policy"
          value={activeVersion?.label ?? "—"}
          detail={activeVersion ? `Effective ${policyVersionDate(activeVersion.effectiveAt)}` : "No active version published"}
          tone="emerald"
        />
        <MetricCard
          icon={Package}
          label="Loan products"
          value={products.length}
          detail={`${openProducts} open for new loans`}
          tone="sky"
        />
        <MetricCard
          icon={FileText}
          label="Document types"
          value={documentTypes.length}
          detail={`${activeDocumentTypes} active`}
          tone="amber"
        />
        <MetricCard
          icon={BookOpen}
          label="Account mappings"
          value={`${mappings.length}/${accountPurposes.length}`}
          detail="Transaction purposes mapped"
          tone={mappings.length === accountPurposes.length ? "emerald" : "amber"}
        />
      </div>

      <p className="text-xs text-muted-foreground">
        Saving changes publishes a new version. Existing members keep their assigned version.
      </p>

      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <div className="overflow-x-auto">
          <TabsList className="flex h-auto w-full max-w-full min-w-0 justify-start gap-1 overflow-x-auto rounded-lg bg-muted/50 p-1">
            {tabs.map(([value, label, Icon]) => <TabsTrigger key={value} value={value} className={tabTriggerClass}>
              <Icon className="size-3.5" />{label}
            </TabsTrigger>)}
          </TabsList>
        </div>
        <TabsContent value="products" className="mt-0 space-y-4"><LoanProducts context={context} /></TabsContent>
        <TabsContent value="settings" className="mt-0 space-y-4"><SavingsPolicies context={context} /></TabsContent>
        <TabsContent value="documents" className="mt-0 space-y-4"><RequiredDocuments context={context} /></TabsContent>
        <TabsContent value="accounts" className="mt-0 space-y-4"><PolicyAccounts context={context} /></TabsContent>
        <TabsContent value="versions" className="mt-0 space-y-4"><PolicyVersions versions={versions} /></TabsContent>
        <TabsContent value="history" className="mt-0 space-y-4"><PolicyHistory /></TabsContent>
      </Tabs>
    </>}
  </main>;
}
