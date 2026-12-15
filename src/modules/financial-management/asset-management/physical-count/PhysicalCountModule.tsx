"use client";

import React, { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { Plus, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { SearchableSelect } from "./components/SearchableSelect";
import PhysicalCountKPICards from "./components/PhysicalCountKPICards";
import PhysicalCountTable from "./components/PhysicalCountTable";
import { usePhysicalCount } from "./hooks/usePhysicalCount";
import type { StartCountSessionPayload } from "./types";

interface DepartmentOption {
  department_id: number;
  department_name: string;
}

const DEFAULT_DEPARTMENTS: DepartmentOption[] = [
  { department_id: 1, department_name: "Admin" },
  { department_id: 2, department_name: "Engineering" },
  { department_id: 3, department_name: "Finance" },
  { department_id: 4, department_name: "Human Resources" },
  { department_id: 5, department_name: "IT" },
  { department_id: 6, department_name: "Logistics" },
  { department_id: 7, department_name: "Operations" },
  { department_id: 8, department_name: "Production" },
];

const COUNTING_METHOD_OPTIONS = [
  { label: "RFID reader", value: "RFID reader" },
  { label: "Manual checklist", value: "Manual checklist" },
];

export default function PhysicalCountModule() {
  const router = useRouter();
  const { data, isLoading, startSession } = usePhysicalCount();

  // New Count Session Modal State
  const [isNewOpen, setIsNewOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  const [formName, setFormName] = useState("");
  const [formDate, setFormDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [formLocation, setFormLocation] = useState("");
  const [formMethod, setFormMethod] = useState<
    "RFID reader" | "Manual checklist"
  >("RFID reader");
  const [selectedDepts, setSelectedDepts] = useState<number[]>([]);

  const resetForm = useCallback(() => {
    setFormName("");
    setFormDate(format(new Date(), "yyyy-MM-dd"));
    setFormLocation("");
    setFormMethod("RFID reader");
    setSelectedDepts([]);
  }, []);

  const handleModalOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen && creating) return;
      if (!nextOpen) {
        resetForm();
      }
      setIsNewOpen(nextOpen);
    },
    [creating, resetForm]
  );

  const previewTransactionNo = useMemo(() => {
    const yearMatch = formDate.match(/^(\d{4})/);
    const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
    const nextSeq = data?.nextSequenceByYear?.[year] ?? 1;
    if (!data?.nextSequenceByYear && data?.nextTransactionNo) {
      return data.nextTransactionNo;
    }
    return `CNT-${year}-${String(nextSeq).padStart(4, "0")}`;
  }, [formDate, data]);

  const handleStartCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) {
      toast.error("Please provide a name for the count session");
      return;
    }

    setCreating(true);
    try {
      const payload: StartCountSessionPayload = {
        name: formName.trim(),
        count_date: formDate,
        method: formMethod,
        location_filter: formLocation.trim() || undefined,
        department_ids: selectedDepts,
      };

      const session = await startSession(payload);
      toast.success(
        session.transaction_no
          ? `Count session ${session.transaction_no} started`
          : "Count session started"
      );
      resetForm();
      setIsNewOpen(false);
      router.push(`/fm/asset-management/physical-count/${session.id}`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Failed to start count session"
      );
    } finally {
      setCreating(false);
    }
  };

  const toggleDept = (deptId: number) => {
    setSelectedDepts((prev) =>
      prev.includes(deptId)
        ? prev.filter((id) => id !== deptId)
        : [...prev, deptId]
    );
  };

  if (isLoading) {
    return (
      <div className="flex h-[450px] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="w-full p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black font-serif tracking-tight text-foreground">
            Asset count
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Sweep a department with the RFID reader, reconcile reads against the
            register, and resolve every exception.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => {
            resetForm();
            setIsNewOpen(true);
          }}
          className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium text-xs h-9 px-4 shrink-0"
        >
          <Plus className="mr-1.5 h-4 w-4" /> New count
        </Button>
      </div>

      {/* KPI Cards Row */}
      <PhysicalCountKPICards data={data} />

      {/* Count Sessions Table */}
      <PhysicalCountTable data={data} />

      {/* New Count Session Modal Dialog */}
      <Dialog open={isNewOpen} onOpenChange={handleModalOpenChange}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">
              New Count Session
            </DialogTitle>
            <DialogDescription className="text-xs">
              Configure the count session details and department scope before
              starting.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleStartCount} className="space-y-4 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label
                  htmlFor="count-tx-no"
                  className="text-xs font-semibold text-foreground"
                >
                  Transaction No.
                </Label>
                <Input
                  id="count-tx-no"
                  value={previewTransactionNo}
                  readOnly
                  tabIndex={-1}
                  aria-readonly="true"
                  className="h-9 text-xs font-mono bg-muted/50 text-foreground cursor-default focus-visible:ring-0"
                />
                <p className="text-[10px] text-muted-foreground">
                  Auto-generated system reference
                </p>
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="count-name"
                  className="text-xs font-semibold text-foreground"
                >
                  Name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="count-name"
                  placeholder="e.g. Q4 Count — Finance & HR"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="count-date"
                  className="text-xs font-semibold text-foreground"
                >
                  Count date <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="count-date"
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className="h-9 text-xs font-mono"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="count-location"
                  className="text-xs font-semibold text-foreground"
                >
                  Location contains
                </Label>
                <Input
                  id="count-location"
                  placeholder="Optional, e.g. 3F"
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-foreground">
                Counting method
              </Label>
              <SearchableSelect
                options={COUNTING_METHOD_OPTIONS}
                value={formMethod}
                onChange={(val) =>
                  setFormMethod(val as "RFID reader" | "Manual checklist")
                }
                placeholder="Select counting method"
                searchPlaceholder="Search method..."
              />
              <p className="text-[10px] text-muted-foreground">
                You can switch at any time during the count
              </p>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold text-foreground block">
                Departments in scope (none = all)
              </Label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-lg border bg-muted/20 p-3 text-xs">
                {DEFAULT_DEPARTMENTS.map((d) => {
                  const checkboxId = `dept-scope-${d.department_id}`;
                  return (
                    <div
                      key={d.department_id}
                      className="flex items-center gap-2"
                    >
                      <Checkbox
                        id={checkboxId}
                        checked={selectedDepts.includes(d.department_id)}
                        onCheckedChange={() => toggleDept(d.department_id)}
                      />
                      <Label
                        htmlFor={checkboxId}
                        className="text-xs font-normal text-muted-foreground hover:text-foreground cursor-pointer select-none"
                      >
                        {d.department_name}
                      </Label>
                    </div>
                  );
                })}
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleModalOpenChange(false)}
                disabled={creating}
                className="text-xs h-9 px-4"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={creating}
                className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs h-9 px-4 font-medium"
              >
                {creating && (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                )}
                Start count
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
