import React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { EmployeeClearanceRecord } from "../types";
import type { ClearanceSortKey, SortDirection } from "../hooks/useEmployeeClearance";

const formatCurrency = (val?: number | null) => {
  if (val === null || val === undefined) return "—";
  return `₱${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

interface EmployeeClearanceTableProps {
  employees: EmployeeClearanceRecord[];
  sortKey: ClearanceSortKey;
  sortDir: SortDirection;
  onSort: (key: ClearanceSortKey) => void;
}

function SortIcon({
  column,
  activeKey,
  dir,
}: {
  column: ClearanceSortKey;
  activeKey: ClearanceSortKey;
  dir: SortDirection;
}) {
  if (column !== activeKey) {
    return <ArrowUpDown className="h-3 w-3 opacity-45 shrink-0" />;
  }
  return dir === "asc" ? (
    <ArrowUp className="h-3 w-3 text-primary shrink-0" />
  ) : (
    <ArrowDown className="h-3 w-3 text-primary shrink-0" />
  );
}

export default function EmployeeClearanceTable({
  employees,
  sortKey,
  sortDir,
  onSort,
}: EmployeeClearanceTableProps) {
  return (
    <div className="bg-card border rounded-xl shadow-2xs overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b font-semibold text-muted-foreground bg-muted/40">
            <tr>
              <th className="py-3 px-4">
                <button
                  type="button"
                  onClick={() => onSort("employee_name")}
                  className="inline-flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer"
                >
                  Employee
                  <SortIcon column="employee_name" activeKey={sortKey} dir={sortDir} />
                </button>
              </th>
              <th className="py-3 px-4">
                <button
                  type="button"
                  onClick={() => onSort("department_name")}
                  className="inline-flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer"
                >
                  Department
                  <SortIcon column="department_name" activeKey={sortKey} dir={sortDir} />
                </button>
              </th>
              <th className="py-3 px-3 text-center">
                <button
                  type="button"
                  onClick={() => onSort("assets_held_count")}
                  className="inline-flex items-center justify-center gap-1 hover:text-foreground transition-colors cursor-pointer"
                >
                  Assets held
                  <SortIcon column="assets_held_count" activeKey={sortKey} dir={sortDir} />
                </button>
              </th>
              <th className="py-3 px-4 text-right">
                <button
                  type="button"
                  onClick={() => onSort("total_carrying_amount")}
                  className="inline-flex items-center justify-end gap-1 hover:text-foreground transition-colors cursor-pointer ml-auto"
                >
                  Carrying amount
                  <SortIcon column="total_carrying_amount" activeKey={sortKey} dir={sortDir} />
                </button>
              </th>
              <th className="py-3 px-4">
                <button
                  type="button"
                  onClick={() => onSort("status")}
                  className="inline-flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer"
                >
                  Status
                  <SortIcon column="status" activeKey={sortKey} dir={sortDir} />
                </button>
              </th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {employees.length > 0 ? (
              employees.map((emp) => {
                const isInClearance = emp.status === "In clearance";

                return (
                  <tr
                    key={emp.employee_id}
                    className="hover:bg-muted/30 transition-colors"
                  >
                    <td className="py-3.5 px-4 font-semibold text-foreground">
                      <Link
                        href={`/fm/asset-management/employee-clearance/${emp.employee_id}`}
                        className="hover:underline hover:text-primary"
                      >
                        {emp.employee_name}
                      </Link>
                    </td>
                    <td className="py-3.5 px-4 text-muted-foreground">
                      {emp.department_name}
                    </td>
                    <td className="py-3.5 px-3 text-center font-mono font-medium text-foreground">
                      {emp.assets_held_count}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-bold text-foreground">
                      {formatCurrency(emp.total_carrying_amount)}
                    </td>
                    <td className="py-3.5 px-4">
                      {isInClearance ? (
                        <div>
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                            In clearance
                          </span>
                          {emp.last_day && (
                            <span className="block text-[10px] font-mono text-muted-foreground mt-0.5">
                              clearance date {emp.last_day}
                            </span>
                          )}
                        </div>
                      ) : emp.status === "Active" ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30">
                          Active
                        </span>
                      ) : emp.status === "Cleared" ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                          Cleared
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-muted text-muted-foreground">
                          {emp.status}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <Link
                        href={`/fm/asset-management/employee-clearance/${emp.employee_id}`}
                        className="text-primary hover:text-primary/80 font-medium inline-flex items-center gap-0.5 hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        Open &rarr;
                      </Link>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={6} className="py-12 text-center text-muted-foreground italic">
                  No employee clearance records match your filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
