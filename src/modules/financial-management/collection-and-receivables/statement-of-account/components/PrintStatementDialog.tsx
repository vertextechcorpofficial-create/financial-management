"use client";

import * as React from "react";
import { useReactToPrint } from "react-to-print";
import { Plus, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import type {
  PrintPaperSize,
  StatementOfAccountData,
  StatementPrintTemplate,
} from "../types";
import { getPaperSizeLabel } from "../utils/formatters";
import { StatementPrintPreview } from "./StatementPrintPreview";

interface PrintStatementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  statement: StatementOfAccountData;
  templates: StatementPrintTemplate[];
  selectedTemplateId: string;
  onSelectTemplate: (id: string) => void;
  activeTemplate: StatementPrintTemplate;
  onSaveTemplate: (template: StatementPrintTemplate, isNew: boolean) => void;
}

type DialogMode = "preview" | "edit" | "new";

export function PrintStatementDialog({
  open,
  onOpenChange,
  statement,
  templates,
  selectedTemplateId,
  onSelectTemplate,
  activeTemplate,
  onSaveTemplate,
}: PrintStatementDialogProps) {
  const [mode, setMode] = React.useState<DialogMode>("preview");
  const [draft, setDraft] = React.useState<StatementPrintTemplate>(activeTemplate);
  const printRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) {
      setMode("preview");
    }
  }, [open]);

  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: `SOA-${statement.customer.id || "statement"}-${statement.asOf || "latest"}`,
  });

  const openEditMode = () => {
    setDraft({ ...activeTemplate });
    setMode("edit");
  };

  const openNewMode = () => {
    setDraft({
      ...activeTemplate,
      id: `tpl-${Date.now()}`,
      templateName: `${activeTemplate.templateName} (copy)`,
      isDefault: false,
    });
    setMode("new");
  };

  const handleSave = () => {
    if (!draft.templateName.trim() || !draft.documentTitle.trim()) return;
    onSaveTemplate(
      {
        ...draft,
        templateName: draft.templateName.trim(),
        documentTitle: draft.documentTitle.trim(),
      },
      mode === "new",
    );
    setMode("preview");
  };

  const updateDraft = <K extends keyof StatementPrintTemplate>(
    key: K,
    value: StatementPrintTemplate[K],
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`flex h-[90vh] max-h-[90vh] flex-col gap-0 overflow-hidden p-0 ${
          mode === "preview" ? "sm:max-w-4xl" : "sm:max-w-6xl"
        }`}
      >
        <DialogHeader className="shrink-0 border-b px-6 py-4">
          <DialogTitle className="text-base font-semibold">
            {mode === "preview"
              ? `Print statement of account — ${statement.customer.name}`
              : mode === "edit"
                ? `Edit print template — ${activeTemplate.templateName}`
                : "New statements of account template"}
          </DialogTitle>
        </DialogHeader>

        {mode === "preview" ? (
          <>
            {/* Top toolbar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-background px-6 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={selectedTemplateId}
                  onValueChange={onSelectTemplate}
                >
                  <SelectTrigger className="h-9 w-[220px]">
                    <SelectValue placeholder="Select template" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.id}>
                        {tpl.templateName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 cursor-pointer"
                  onClick={openEditMode}
                >
                  Edit template
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 cursor-pointer gap-1"
                  onClick={openNewMode}
                >
                  <Plus className="h-3.5 w-3.5" />
                  New template
                </Button>
              </div>

              <span className="text-xs text-muted-foreground">
                {getPaperSizeLabel(activeTemplate.paperSize)}
              </span>
            </div>

            {/* Preview Canvas */}
            <div className="min-h-0 flex-1 overflow-hidden bg-muted/60">
              <ScrollArea className="h-full w-full">
                <div className="p-6">
                  <StatementPrintPreview
                    ref={printRef}
                    statement={statement}
                    template={activeTemplate}
                  />
                </div>
              </ScrollArea>
            </div>

            {/* Footer */}
            <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-background px-6 py-3.5">
              <Button
                type="button"
                variant="outline"
                className="cursor-pointer"
                onClick={() => onOpenChange(false)}
              >
                Back
              </Button>
              <Button
                type="button"
                className="cursor-pointer gap-1.5 bg-teal-600 text-white hover:bg-teal-700"
                onClick={() => handlePrint()}
              >
                <Printer className="h-4 w-4" />
                Print
              </Button>
            </div>
          </>
        ) : (
          <>
            {/* 2-Column Editor + Live Preview */}
            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
              {/* Left: Form */}
              <div className="min-h-0 overflow-hidden border-r lg:col-span-5">
                <ScrollArea className="h-full w-full">
                  <div className="space-y-6 p-6">
                  {/* Document Section */}
                  <div className="space-y-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                      Document
                    </h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="tpl-name" className="text-xs">
                          Template name <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="tpl-name"
                          value={draft.templateName}
                          onChange={(e) =>
                            updateDraft("templateName", e.target.value)
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="doc-title" className="text-xs">
                          Document title <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="doc-title"
                          value={draft.documentTitle}
                          onChange={(e) =>
                            updateDraft("documentTitle", e.target.value)
                          }
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="paper-size" className="text-xs">
                          Paper size
                        </Label>
                        <Select
                          value={draft.paperSize}
                          onValueChange={(val) =>
                            updateDraft("paperSize", val as PrintPaperSize)
                          }
                        >
                          <SelectTrigger id="paper-size">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="letter">
                              Letter (8.5 × 11 in)
                            </SelectItem>
                            <SelectItem value="a4">
                              A4 (210 × 297 mm)
                            </SelectItem>
                            <SelectItem value="legal">
                              Legal (8.5 × 14 in)
                            </SelectItem>
                            <SelectItem value="half-letter">
                              Half-letter (8.5 × 5.5 in)
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="min-rows" className="text-xs">
                          Minimum table rows
                        </Label>
                        <Input
                          id="min-rows"
                          type="number"
                          min={0}
                          max={30}
                          value={draft.minTableRows}
                          onChange={(e) =>
                            updateDraft(
                              "minTableRows",
                              Math.max(0, Number(e.target.value) || 0),
                            )
                          }
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Blank lines fill the table like a printed form
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-xs font-medium">Default template for</p>
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id="default-soa-tpl"
                          checked={draft.isDefault}
                          onCheckedChange={(checked) =>
                            updateDraft("isDefault", Boolean(checked))
                          }
                        />
                        <Label
                          htmlFor="default-soa-tpl"
                          className="cursor-pointer text-xs font-normal"
                        >
                          Statements of account
                        </Label>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Ticking one here moves it from any other template.
                      </p>
                    </div>
                  </div>

                  <Separator />

                  {/* Company Header */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                      Company header
                    </h3>
                    <div className="space-y-1.5">
                      <Label htmlFor="company-name" className="text-xs">
                        Company name
                      </Label>
                      <Input
                        id="company-name"
                        value={draft.companyName}
                        onChange={(e) =>
                          updateDraft("companyName", e.target.value)
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="company-lines" className="text-xs">
                        Lines under the name
                      </Label>
                      <Textarea
                        id="company-lines"
                        rows={3}
                        value={draft.companySubLines}
                        onChange={(e) =>
                          updateDraft("companySubLines", e.target.value)
                        }
                      />
                      <p className="text-[11px] text-muted-foreground">
                        VAT REG. TIN, address — one per line
                      </p>
                    </div>
                  </div>

                  <Separator />

                  {/* Customer Block */}
                  <div className="space-y-3">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                        Customer block{" "}
                        <span className="font-normal normal-case text-muted-foreground">
                          — tick to show; the label is printed as typed
                        </span>
                      </h3>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="show-cust-name"
                            checked={draft.showCustomerName}
                            onCheckedChange={(c) =>
                              updateDraft("showCustomerName", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="show-cust-name"
                            className="cursor-pointer text-xs"
                          >
                            Customer (registered name)
                          </Label>
                        </div>
                        <Input
                          value={draft.customerNameLabel}
                          disabled={!draft.showCustomerName}
                          onChange={(e) =>
                            updateDraft("customerNameLabel", e.target.value)
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="show-tin"
                            checked={draft.showTin}
                            onCheckedChange={(c) =>
                              updateDraft("showTin", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="show-tin"
                            className="cursor-pointer text-xs"
                          >
                            TIN
                          </Label>
                        </div>
                        <Input
                          value={draft.tinLabel}
                          disabled={!draft.showTin}
                          onChange={(e) =>
                            updateDraft("tinLabel", e.target.value)
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="show-address"
                            checked={draft.showAddress}
                            onCheckedChange={(c) =>
                              updateDraft("showAddress", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="show-address"
                            className="cursor-pointer text-xs"
                          >
                            Business address
                          </Label>
                        </div>
                        <Input
                          value={draft.addressLabel}
                          disabled={!draft.showAddress}
                          onChange={(e) =>
                            updateDraft("addressLabel", e.target.value)
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="show-cust-id"
                            checked={draft.showCustomerId}
                            onCheckedChange={(c) =>
                              updateDraft("showCustomerId", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="show-cust-id"
                            className="cursor-pointer text-xs"
                          >
                            Customer ID
                          </Label>
                        </div>
                        <Input
                          value={draft.customerIdLabel}
                          disabled={!draft.showCustomerId}
                          onChange={(e) =>
                            updateDraft("customerIdLabel", e.target.value)
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="show-terms"
                            checked={draft.showTerms}
                            onCheckedChange={(c) =>
                              updateDraft("showTerms", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="show-terms"
                            className="cursor-pointer text-xs"
                          >
                            Payment terms
                          </Label>
                        </div>
                        <Input
                          value={draft.termsLabel}
                          disabled={!draft.showTerms}
                          onChange={(e) =>
                            updateDraft("termsLabel", e.target.value)
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <Separator />

                  {/* Table Section */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                      Table
                    </h3>

                    <div className="space-y-1.5">
                      <Label htmlFor="desc-heading" className="text-xs">
                        Description column heading
                      </Label>
                      <Input
                        id="desc-heading"
                        value={draft.descriptionColHeading}
                        onChange={(e) =>
                          updateDraft("descriptionColHeading", e.target.value)
                        }
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="col-inv-date"
                            checked={draft.showInvoiceDateCol}
                            onCheckedChange={(c) =>
                              updateDraft("showInvoiceDateCol", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="col-inv-date"
                            className="cursor-pointer text-xs"
                          >
                            Invoice date column
                          </Label>
                        </div>
                        <Input
                          value={draft.invoiceDateColHeading}
                          disabled={!draft.showInvoiceDateCol}
                          onChange={(e) =>
                            updateDraft("invoiceDateColHeading", e.target.value)
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="col-due-date"
                            checked={draft.showDueDateCol}
                            onCheckedChange={(c) =>
                              updateDraft("showDueDateCol", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="col-due-date"
                            className="cursor-pointer text-xs"
                          >
                            Due date column
                          </Label>
                        </div>
                        <Input
                          value={draft.dueDateColHeading}
                          disabled={!draft.showDueDateCol}
                          onChange={(e) =>
                            updateDraft("dueDateColHeading", e.target.value)
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="col-inv-amt"
                            checked={draft.showInvoiceAmountCol}
                            onCheckedChange={(c) =>
                              updateDraft("showInvoiceAmountCol", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="col-inv-amt"
                            className="cursor-pointer text-xs"
                          >
                            Invoice amount column
                          </Label>
                        </div>
                        <Input
                          value={draft.invoiceAmountColHeading}
                          disabled={!draft.showInvoiceAmountCol}
                          onChange={(e) =>
                            updateDraft(
                              "invoiceAmountColHeading",
                              e.target.value,
                            )
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="col-paid"
                            checked={draft.showPaidCol}
                            onCheckedChange={(c) =>
                              updateDraft("showPaidCol", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="col-paid"
                            className="cursor-pointer text-xs"
                          >
                            Paid / credits column
                          </Label>
                        </div>
                        <Input
                          value={draft.paidColHeading}
                          disabled={!draft.showPaidCol}
                          onChange={(e) =>
                            updateDraft("paidColHeading", e.target.value)
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="col-bal"
                            checked={draft.showBalanceCol}
                            onCheckedChange={(c) =>
                              updateDraft("showBalanceCol", Boolean(c))
                            }
                          />
                          <Label
                            htmlFor="col-bal"
                            className="cursor-pointer text-xs"
                          >
                            Balance column
                          </Label>
                        </div>
                        <Input
                          value={draft.balanceColHeading}
                          disabled={!draft.showBalanceCol}
                          onChange={(e) =>
                            updateDraft("balanceColHeading", e.target.value)
                          }
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <Checkbox
                        id="show-aging-summary"
                        checked={draft.showAgingSummary}
                        onCheckedChange={(c) =>
                          updateDraft("showAgingSummary", Boolean(c))
                        }
                      />
                      <Label
                        htmlFor="show-aging-summary"
                        className="cursor-pointer text-xs"
                      >
                        Show aging summary and total amount due
                      </Label>
                    </div>
                  </div>

                  <Separator />

                  {/* Footer Section */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                      Footer
                    </h3>

                    <div className="space-y-1.5">
                      <Label htmlFor="ack-line" className="text-xs">
                        Acknowledgement / note line
                      </Label>
                      <Input
                        id="ack-line"
                        value={draft.acknowledgementLine}
                        onChange={(e) =>
                          updateDraft("acknowledgementLine", e.target.value)
                        }
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="sig-label" className="text-xs">
                          Signature label
                        </Label>
                        <Input
                          id="sig-label"
                          value={draft.signatureLabel}
                          onChange={(e) =>
                            updateDraft("signatureLabel", e.target.value)
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="bottom-note" className="text-xs">
                          Bottom note
                        </Label>
                        <Input
                          id="bottom-note"
                          placeholder="Leave blank to hide"
                          value={draft.bottomNote}
                          onChange={(e) =>
                            updateDraft("bottomNote", e.target.value)
                          }
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="printer-details" className="text-xs">
                        Printer &amp; authority details (bottom-left)
                      </Label>
                      <Textarea
                        id="printer-details"
                        rows={4}
                        value={draft.printerAuthorityDetails}
                        onChange={(e) =>
                          updateDraft("printerAuthorityDetails", e.target.value)
                        }
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Booklets &amp; serial numbers, OCN, printer name, TIN,
                        accreditation no. Start a line with * to print it in
                        bold. Leave blank to hide.
                      </p>
                    </div>
                  </div>
                  </div>
                </ScrollArea>
              </div>

              {/* Right: Live Preview */}
              <div className="flex min-h-0 flex-col overflow-hidden bg-muted/50 lg:col-span-7">
                <div className="shrink-0 border-b bg-background/80 px-5 py-2.5 text-xs font-medium text-muted-foreground">
                  Live preview
                </div>
                <div className="min-h-0 flex-1 overflow-hidden">
                  <ScrollArea className="h-full w-full">
                    <div className="p-5">
                      <StatementPrintPreview
                        statement={statement}
                        template={draft}
                        compact
                      />
                    </div>
                  </ScrollArea>
                </div>
              </div>
            </div>

            {/* Editor Footer */}
            <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-background px-6 py-3.5">
              <Button
                type="button"
                variant="outline"
                className="cursor-pointer"
                onClick={() => setMode("preview")}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="cursor-pointer bg-teal-600 text-white hover:bg-teal-700"
                disabled={
                  !draft.templateName.trim() || !draft.documentTitle.trim()
                }
                onClick={handleSave}
              >
                Save template
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
