"use client";

import * as React from "react";
import { TableFooter } from "../../shared/TableFooter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Brgy, BrgyTransfer } from "../../types";
import { SubTabs } from "../../shared/SubTabs";
import { toast } from "sonner";

const API = "/api/fm/barangay-asset-inventory-system";

const peso = (n: number) => "PHP " + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface LguAsset {
  id: number;
  description: string;
  acquisitionDate: string | null;
  cost: number;
  className: string | null;
  conditionName: string | null;
}

async function call(path: string, init?: RequestInit) {
  const res = await fetch(API + path, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body && body.message) || "Request failed");
  return body;
}

/**
 * Section 4.9 and 4.10 from the LGU side, duplicated inside this module on purpose:
 * the LGU register is another team's file, so the control lives here and the data comes
 * through the API seam in server/lguFeed.ts.
 */
export function LguConsole({ barangays, barangayId }: { barangays: Brgy[]; barangayId: number | null }) {
  const [assets, setAssets] = React.useState<LguAsset[]>([]);
  const [returns, setReturns] = React.useState<BrgyTransfer[]>([]);
  const [assetNames, setAssetNames] = React.useState<Record<number, string>>({});
  const [q, setQ] = React.useState("");
  const [remark, setRemark] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [feedError, setFeedError] = React.useState<string | null>(null);
  // section 4.9 and 4.10 are two different jobs, so they get one pane each, never one long scroll
  const [pane, setPane] = React.useState<"assets" | "returns">("assets");

  const loadAssets = React.useCallback(async () => {
    setFeedError(null);
    try {
      const data = await call("/lgu/assets?q=" + encodeURIComponent(q));
      setAssets(data.assets ?? []);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : String(err));
    }
  }, [q]);

  const loadReturns = React.useCallback(async () => {
    try {
      const data = await call("/lgu/returns");
      setReturns(data.returns ?? []);
      const map: Record<number, string> = {};
      for (const a of data.assets ?? []) map[Number(a.id)] = String(a.asset_code) + " " + String(a.name);
      setAssetNames(map);
    } catch {
      /* the inbox is empty or unavailable, the assign half still works */
    }
  }, []);

  React.useEffect(() => {
    void loadAssets();
    void loadReturns();
  }, [loadAssets, loadReturns]);

  // the receiving barangay is whatever the header switcher says, never a second control
  const toBarangay = barangayId ? String(barangayId) : "";
  const target = barangays.find((b) => b.id === barangayId) ?? null;

  async function assign(asset: LguAsset) {
    setBusy(true);
    try {
      const res = await call("/lgu/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lguAssetId: asset.id, toBarangayId: Number(toBarangay), remark }),
      });
      toast.success(target ? "Sent to " + target.code + " " + target.name : "Sent to the barangay", {
        description: asset.description + (res.lguRecordUpdated ? ". The LGU record is marked transferred." : ". It waits there until they receive it."),
      });
      setRemark("");
      await Promise.all([loadAssets(), loadReturns()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function decide(transferId: number, decision: "confirm_return" | "decline_return") {
    setBusy(true);
    try {
      const reason = decision === "decline_return" ? window.prompt("Why decline this return?") ?? "" : "";
      if (decision === "decline_return" && !reason.trim()) return;
      await call("/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transferId, decision, remark: reason }),
      });
      toast.success(decision === "confirm_return" ? "Return confirmed" : "Return declined");
      await loadReturns();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Municipal assets that can be handed to a barangay. Choose the receiving barangay first, then send a row.
      </p>

      <SubTabs
        value={pane}
        onChange={setPane}
        tabs={[
          { id: "assets", label: "LGU assets", count: assets.length },
          { id: "returns", label: "Incoming returns", count: returns.length },
        ]}
      />

      {pane === "assets" ? (
        <>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-sm" placeholder="Search the LGU register" value={q} onChange={(e) => setQ(e.target.value)} />
        <Input className="max-w-xs" placeholder="Transfer reference or remark" value={remark} onChange={(e) => setRemark(e.target.value)} />
        <Button size="sm" variant="outline" onClick={() => void loadAssets()}>Refresh</Button>
      </div>

      {feedError ? <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{feedError}</div> : null}

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border/70 bg-card/40">
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 p-2 text-sm font-medium">
          LGU assets available
          {target ? (
            <Badge variant="secondary" className="font-normal">
              sending to {target.code} {target.name}, from the picker at the top right
            </Badge>
          ) : null}
        </div>
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-background">
            <tr className="border-b bg-muted/20 text-left">
              <th className="p-2">Description</th>
              <th className="p-2">Class</th>
              <th className="p-2">Condition</th>
              <th className="p-2">Acquired</th>
              <th className="p-2 text-right">Cost</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {assets.map((a) => (
              <tr key={a.id} className="border-b last:border-0">
                <td className="p-2">{a.description}</td>
                <td className="p-2">{a.className ?? ""}</td>
                <td className="p-2">{a.conditionName ?? ""}</td>
                <td className="p-2">{a.acquisitionDate ?? ""}</td>
                <td className="p-2 text-right">{peso(a.cost)}</td>
                <td className="p-2 text-right">
                  <Button size="sm" disabled={busy || !toBarangay} onClick={() => void assign(a)}>
                    {target ? "Assign to " + target.code : "Assign to barangay"}
                  </Button>
                </td>
              </tr>
            ))}
            {assets.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-4 text-center text-sm text-muted-foreground">
                  {feedError ? "The LGU register could not be read." : "No LGU asset matches."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <TableFooter page={1} pageSize={50} total={assets.length} onPageChange={() => undefined} noun="asset" />

        </>
      ) : null}

      {pane === "returns" ? (
      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border/70 bg-card/40">
        <div className="border-b bg-muted/40 p-2 text-sm font-medium">Incoming returns from barangays</div>
        <table className="w-full text-sm">
          <tbody>
            {returns.map((t) => (
              <tr key={t.id} className="border-b last:border-0">
                <td className="p-2">{assetNames[Number(t.asset_id)] ?? "asset " + t.asset_id}</td>
                <td className="p-2">{t.defect ?? t.remark ?? ""}</td>
                <td className="p-2"><Badge variant="outline">{t.status}</Badge></td>
                <td className="p-2 text-right">
                  <span className="flex justify-end gap-1">
                    <Button size="sm" disabled={busy} onClick={() => void decide(t.id, "confirm_return")}>Confirm</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide(t.id, "decline_return")}>Decline</Button>
                  </span>
                </td>
              </tr>
            ))}
            {returns.length === 0 ? (
              <tr>
                <td className="p-4 text-center text-sm text-muted-foreground">No asset is waiting to return.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      ) : null}
    </div>
  );
}
