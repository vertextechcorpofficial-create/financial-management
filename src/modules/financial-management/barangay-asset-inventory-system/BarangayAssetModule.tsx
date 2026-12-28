"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { call, type Lookups } from "./shared/ui";
import styles from "./shared/affordance.module.css";
import { SubTabs } from "./shared/SubTabs";
import { AssetsTab } from "./assets/components/AssetsTab";
import { CustodyTab } from "./custody/components/CustodyTab";
import { CountTab } from "./count/components/CountTab";
import { DisposalTab } from "./disposal/components/DisposalTab";
import { TransfersTab } from "./transfers/components/TransfersTab";
import { ReportsTab } from "./reports/components/ReportsTab";
import { SettingsTab } from "./settings/components/SettingsTab";
import { LguAdminTab } from "./lgu-admin/components/LguAdminTab";
import { SystemAdminTab } from "./system-admin/components/SystemAdminTab";
import { LguConsole } from "./lgu/components/LguConsole";

/** The five submodules. The first one holds the day to day work. */
export const TABS = ["Asset Management", "LGU console", "LGU Admin", "Settings", "System admin"] as const;
export type Tab = (typeof TABS)[number];

/** The sections inside Asset Management, the submodule a barangay user lives in. */
export const SECTIONS = ["Assets", "Custody", "Physical count", "Disposal", "Transfers", "Reports"] as const;
export type Section = (typeof SECTIONS)[number];

export function isSection(value: string): value is Section {
  return (SECTIONS as readonly string[]).includes(value);
}

/**
 * The shell of the barangay asset system: it manages the active barangay and renders the
 * active tab. Route and module access are controlled centrally by VOS User Management.
 */
export function BarangayAssetModule({
  initialTab = "Asset Management",
  standalone = false,
}: {
  initialTab?: Tab | Section;
  /** true when the platform sidebar opens this submodule as its own row, like the LGU screens do */
  standalone?: boolean;
}) {
  // an old link such as /custody still lands on the right thing: the main submodule, that section
  const [tab, setTab] = React.useState<Tab>(isSection(initialTab) ? "Asset Management" : initialTab);
  const [section, setSection] = React.useState<Section>(isSection(initialTab) ? initialTab : "Assets");
  const [lookups, setLookups] = React.useState<Lookups | null>(null);
  const [barangayId, setBarangayId] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    void (async () => {
      try {
        const data = (await call("/lookups")) as Lookups;
        setLookups(data);
        if (data.barangays.length && barangayId === null) setBarangayId(data.barangays[0].id);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    if (!barangayId) return;
    void (async () => {
      try {
        setLookups((await call("/lookups?barangayId=" + barangayId)) as Lookups);
      } catch {
        /* keep the previous lookups */
      }
    })();
  }, [barangayId]);

  // a refusal belongs to the action that produced it, so moving to another screen clears it
  React.useEffect(() => {
    setError(null);
    setNotice(null);
  }, [tab, section]);

  const activeSection: Section = SECTIONS.includes(section) ? section : "Assets";
  const settings = lookups?.settings ?? null;

  return (
    // the fm layout is a fixed height column with overflow hidden, so the screen owns its scroll
    <div className={styles.scope + " flex h-[calc(100dvh-3.5rem)] min-h-0 flex-col gap-4 overflow-hidden p-4 sm:h-[calc(100dvh-4rem)]"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Barangay Asset Inventory</h1>
            {standalone ? (
              <Badge variant="outline">{tab === "Asset Management" ? "Asset Management: " + activeSection : tab}</Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            Barangay property, custody, yearly count, disposal and reports.
          </p>
        </div>
        {/* the one switcher that every screen follows, so it is the loudest control on the page */}
        <div className="flex items-center gap-3 rounded-lg border-2 border-primary/50 bg-primary/5 px-3 py-2 shadow-sm">
          <div className="flex flex-col leading-tight">
            <label htmlFor="barangay" className="text-xs font-semibold uppercase tracking-wide text-primary">
              Working barangay
            </label>
            <span className="text-[11px] text-muted-foreground">every screen below follows this</span>
          </div>
          <select
            id="barangay"
            className="cursor-pointer h-10 min-w-[13rem] rounded-md border-2 border-primary/50 bg-background px-3 text-sm font-semibold shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-primary/40"
            value={barangayId ?? ""}
            onChange={(e) => setBarangayId(Number(e.target.value))}
          >
            {(lookups?.barangays ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} {b.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {standalone ? null : (
        <div className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <Button key={t} size="sm" variant={tab === t ? "default" : "outline"} onClick={() => setTab(t)}>
              {t}
            </Button>
          ))}
        </div>
      )}

      {tab === "Asset Management" ? (
        <div className="flex flex-wrap items-center gap-2">
          <SubTabs
            label="Asset Management"
            value={activeSection}
            onChange={setSection}
            tabs={SECTIONS.map((s) => ({ id: s, label: s }))}
          />
        </div>
      ) : null}

      {error ? <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</div> : null}
      {notice ? <div className="rounded-md border bg-muted/40 p-3 text-sm">{notice}</div> : null}

      {!barangayId || !lookups ? (
        <p className="text-sm text-muted-foreground">Loading barangay data...</p>
      ) : tab === "Asset Management" ? (
        activeSection === "Assets" ? (
          <AssetsTab
            barangayId={barangayId}
            lookups={lookups}
            settings={settings}
            setError={setError}
            setNotice={setNotice}
          />
        ) : activeSection === "Custody" ? (
          <CustodyTab
            barangayId={barangayId}
            lookups={lookups}
            settings={settings}
            canAssign
            setError={setError}
            setNotice={setNotice}
          />
        ) : activeSection === "Physical count" ? (
          <CountTab
            barangayId={barangayId}
            lookups={lookups}
            canCount
            setError={setError}
            setNotice={setNotice}
          />
        ) : activeSection === "Disposal" ? (
          <DisposalTab
            barangayId={barangayId}
            canApprove
            canComplete
            setError={setError}
            setNotice={setNotice}
          />
        ) : activeSection === "Transfers" ? (
          <TransfersTab
            barangayId={barangayId}
            lookups={lookups}
            canAssign
            setError={setError}
            setNotice={setNotice}
          />
        ) : (
          <ReportsTab barangayId={barangayId} setError={setError} />
        )
      ) : tab === "LGU console" ? (
        <LguConsole barangays={lookups.barangays} barangayId={barangayId} />
      ) : tab === "LGU Admin" ? (
        <LguAdminTab canEdit setError={setError} setNotice={setNotice} />
      ) : tab === "System admin" ? (
        <SystemAdminTab />
      ) : (
        <SettingsTab settings={settings} canEdit setError={setError} setNotice={setNotice} />
      )}
    </div>
  );
}
