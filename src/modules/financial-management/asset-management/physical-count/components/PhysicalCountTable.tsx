"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";
import type { PhysicalCountOverviewData } from "../types";

interface PhysicalCountTableProps {
  data: PhysicalCountOverviewData | null;
}

export default function PhysicalCountTable({ data }: PhysicalCountTableProps) {
  const router = useRouter();

  return (
    <div className="space-y-3">
      <div className="border rounded-xl bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/40 border-b font-semibold text-muted-foreground">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">Transaction No.</th>
                <th className="py-3 px-3 whitespace-nowrap">Count</th>
                <th className="py-3 px-3 whitespace-nowrap">Date</th>
                <th className="py-3 px-3 whitespace-nowrap">Scope</th>
                <th className="py-3 px-3 whitespace-nowrap">Counted by</th>
                <th className="py-3 px-3 whitespace-nowrap">Method</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Expected</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Found</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Missing</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Exceptions</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Accuracy</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data?.sessions.map((s) => (
                <tr
                  key={s.id}
                  onClick={() =>
                    router.push(`/fm/asset-management/physical-count/${s.id}`)
                  }
                  className="hover:bg-muted/30 cursor-pointer transition-colors"
                >
                  <td className="py-3 px-4 font-mono font-semibold text-primary whitespace-nowrap">
                    {s.transaction_no}
                  </td>
                  <td className="py-3 px-3 font-semibold text-foreground hover:underline whitespace-nowrap">
                    {s.name}
                  </td>
                  <td className="py-3 px-3 font-mono text-muted-foreground whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <CalendarIcon className="h-3.5 w-3.5 opacity-60 shrink-0" />
                      {format(new Date(s.count_date), "MMM dd, yyyy")}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-muted-foreground min-w-[180px] max-w-[360px]">
                    {s.departments.join(", ")}
                  </td>
                  <td className="py-3 px-3 text-muted-foreground whitespace-nowrap">
                    {s.counted_by_name}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                      {s.method_name}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-muted-foreground whitespace-nowrap">
                    {s.expected_count}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-muted-foreground whitespace-nowrap">
                    {s.found_count}
                  </td>
                  <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                    {s.missing_count > 0 ? (
                      <span className="text-rose-600 font-semibold">
                        {s.missing_count}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono whitespace-nowrap">
                    {s.misplaced_count + s.unknown_count > 0 ? (
                      <span className="text-amber-600 font-semibold">
                        {s.misplaced_count + s.unknown_count}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono font-semibold whitespace-nowrap">
                    {s.accuracy_percent}%
                  </td>
                  <td className="py-3 px-4 text-center whitespace-nowrap">
                    <span
                      className={`inline-flex items-center justify-center whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                        s.status === "In progress"
                          ? "bg-primary/10 text-primary border-primary/20"
                          : "bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-800"
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Footer warning bar: Not physically verified in the last 12 months */}
      {data && data.notVerifiedAssets.length > 0 && (
        <div className="text-[11px] text-muted-foreground leading-relaxed pt-1">
          Not physically verified in the last 12 months:{" "}
          {data.notVerifiedAssets.slice(0, 10).map((a, idx) => (
            <React.Fragment key={a.id}>
              <Link
                href={`/fm/asset-management/registration/${a.id}`}
                className="text-primary font-mono underline hover:text-primary/80"
              >
                {a.asset_tag}
              </Link>
              {idx < Math.min(data.notVerifiedAssets.length, 10) - 1 ? ", " : ""}
            </React.Fragment>
          ))}
          {data.notVerifiedAssets.length > 10 && (
            <span> and {data.notVerifiedAssets.length - 10} more.</span>
          )}
        </div>
      )}
    </div>
  );
}
