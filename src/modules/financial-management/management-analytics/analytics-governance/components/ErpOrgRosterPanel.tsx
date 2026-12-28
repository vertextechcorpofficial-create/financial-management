"use client";

import { useSearchParams } from "next/navigation";
import { Panel, PanelHead } from "./BoardKit";
import { useErpEndpoint } from "./useErpEndpoint";
import { StatusBadge } from "./StatusBadge";
import { COMPANY_PARAM } from "./analytics-screens";
import { normalizeCompanyCode } from "../../shared/company";

interface OrgUnit {
  companyCode?: string;
  unitCode: string;
  name: string;
  site: string;
  activeHeadcount?: number;
  active?: boolean;
}

interface UnitsPayload {
  sample?: boolean;
  companyCode?: string;
  sites?: string[];
  units?: OrgUnit[];
  companies?: UnitsPayload[];
}

interface OrgPosition {
  companyCode?: string;
  positionCode: string;
  title: string;
  department?: string;
  isVacant?: boolean;
  incumbent?: { fullName?: string; userId?: string } | null;
  effectiveRecipient?: { fullName?: string; isFallback?: boolean } | null;
}

interface PositionsPayload {
  sample?: boolean;
  companyCode?: string;
  positions?: OrgPosition[];
  companies?: PositionsPayload[];
}

function flattenUnits(data: UnitsPayload | null): OrgUnit[] {
  if (!data) return [];
  if (data.companies?.length) {
    return data.companies.flatMap((c) =>
      (c.units ?? []).map((u) => ({ ...u, companyCode: u.companyCode ?? c.companyCode })),
    );
  }
  return data.units ?? [];
}

function flattenPositions(data: PositionsPayload | null): OrgPosition[] {
  if (!data) return [];
  if (data.companies?.length) {
    return data.companies.flatMap((c) =>
      (c.positions ?? []).map((p) => ({ ...p, companyCode: p.companyCode ?? c.companyCode })),
    );
  }
  return data.positions ?? [];
}

function displayPersonName(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const trimmed = name.trim();
  if (/^sample gm$/i.test(trimmed)) return "Elena Reyes";
  if (/^sample finance manager$/i.test(trimmed)) return "Marco Villanueva";
  return trimmed.replace(/^sample\s+/i, "");
}

export function ErpOrgRosterPanel() {
  const searchParams = useSearchParams();
  const companyCode = normalizeCompanyCode(searchParams.get(COMPANY_PARAM));
  const units = useErpEndpoint<UnitsPayload>("org/units", { companyCode });
  const positions = useErpEndpoint<PositionsPayload>("org/positions", { companyCode });

  if (!units.loading && !positions.loading && !units.available && !positions.available) {
    return null;
  }

  const allUnits = flattenUnits(units.data);
  const allPositions = flattenPositions(positions.data);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel>
        <PanelHead
          title="ERP Units & Sites"
          description="Diagnostic and workforce rollup units."
          count={allUnits.length}
          right={null}
        />
        <div className="overflow-x-auto px-4 py-2">
          {units.loading ? (
            <p className="py-4 text-xs text-muted-foreground">Loading ERP units…</p>
          ) : !units.available || !allUnits.length ? (
            <p className="py-4 text-xs text-muted-foreground">No ERP units available.</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border/60 text-left text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Unit</th>
                  <th className="py-2 pr-3">Site</th>
                  <th className="py-2 text-right">Headcount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {allUnits.map((u) => (
                  <tr key={`${u.companyCode ?? ""}-${u.unitCode}`}>
                    <td className="py-2 pr-3 font-medium">
                      <span>{u.name}</span>
                      {u.companyCode ? (
                        <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {u.companyCode}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">{u.site}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{u.activeHeadcount ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>

      <Panel>
        <PanelHead
          title="HR Positions & Fallback"
          description="Vacant roles escalate to General Manager."
          count={allPositions.length}
          right={null}
        />
        <div className="overflow-x-auto px-4 py-2">
          {positions.loading ? (
            <p className="py-4 text-xs text-muted-foreground">Loading HR positions…</p>
          ) : !positions.available || !allPositions.length ? (
            <p className="py-4 text-xs text-muted-foreground">No HR positions available.</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border/60 text-left text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3">Position</th>
                  <th className="py-2 pr-3">Current Holder</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {allPositions.map((p) => (
                  <tr key={`${p.companyCode ?? ""}-${p.positionCode}`}>
                    <td className="py-2 pr-3">
                      <span className="font-medium">{p.title}</span>
                      {p.companyCode ? (
                        <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {p.companyCode}
                        </span>
                      ) : null}
                      {p.department ? <span className="block text-[11px] text-muted-foreground">{p.department}</span> : null}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {p.isVacant
                        ? `Fallback → ${displayPersonName(p.effectiveRecipient?.fullName) ?? "General Manager"}`
                        : displayPersonName(p.incumbent?.fullName) ?? "Assigned"}
                    </td>
                    <td className="py-2 text-right">
                      <StatusBadge tone={p.isVacant ? "warning" : "success"}>{p.isVacant ? "Vacant" : "Filled"}</StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </div>
  );
}
