"use client";

import React, { useEffect, useState, useRef } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { Download, Loader2, Printer } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { PdfEngine } from "@/components/pdf-layout-design/PdfEngine";
import { PAPER_SIZES } from "@/components/pdf-layout-design/constants";
import {
  pdfTemplateService,
  type PdfTemplate,
} from "@/components/pdf-layout-design/services/pdf-template";
import type { PdfConfig, PdfData } from "@/components/pdf-layout-design/types";
import { SearchableSelect } from "./SearchableSelect";
import type { EmployeeClearanceRecord } from "../types";

interface ClearancePdfPreviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: EmployeeClearanceRecord;
}

function fmtPhp(val: number | null | undefined): string {
  const num = Number(val ?? 0);
  return `PHP ${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPhtTimestamp(): string {
  return (
    new Date().toLocaleString("en-PH", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }) + " PHT"
  );
}

function getLastTableY(doc: jsPDF, fallbackY: number): number {
  const withTable = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return withTable.lastAutoTable?.finalY ?? fallbackY;
}

function renderClearanceForm(
  doc: jsPDF,
  startY: number,
  config: Partial<PdfConfig>,
  record: EmployeeClearanceRecord
) {
  const margins = config.margins || { top: 12, right: 12, bottom: 12, left: 12 };
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const baseSize =
    config.paperSize === "Custom" && config.customSize
      ? config.customSize
      : PAPER_SIZES[config.paperSize || "A4"] || PAPER_SIZES.A4;
  const effectiveHeight =
    config.orientation === "landscape" ? baseSize.width : baseSize.height;
  const bottomMargin = config.bodyEnd
    ? Math.max(margins.bottom + 6, effectiveHeight - config.bodyEnd)
    : margins.bottom + 8;
  const contentWidth = pageWidth - margins.left - margins.right;

  let y = startY + 2;

  // 1. Form Title & Status Banner
  const isCleared = record.status === "Cleared";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text("EMPLOYEE ASSET CLEARANCE FORM", margins.left, y, { baseline: "top" });

  const badgeText = isCleared ? "FINAL CLEARANCE" : "DRAFT — ACCOUNTABILITY SLIP";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  const badgeW = doc.getTextWidth(badgeText) + 6;
  const badgeX = pageWidth - margins.right - badgeW;
  if (isCleared) {
    doc.setFillColor(220, 252, 231);
    doc.setTextColor(22, 101, 52);
  } else {
    doc.setFillColor(254, 243, 199);
    doc.setTextColor(146, 64, 14);
  }
  doc.roundedRect(badgeX, y - 0.5, badgeW, 5.5, 1, 1, "F");
  doc.text(badgeText, badgeX + 3, y + 1, { baseline: "top" });

  y += 6.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated: ${formatPhtTimestamp()}`, margins.left, y, { baseline: "top" });
  if (record.clearance_request_id) {
    doc.text(
      `Clearance Ref #: CLR-${String(record.clearance_request_id).padStart(4, "0")}`,
      pageWidth - margins.right,
      y,
      { align: "right", baseline: "top" }
    );
  }

  y += 6;

  // 2. Employee Clearance Details Metadata Grid
  const metaRows = [
    [
      "Employee Name",
      record.employee_name || "—",
      "Department",
      record.department_name || "Unassigned",
    ],
    [
      "Clearance Date",
      record.last_day || "—",
      "Separation Reason",
      record.clearance_reason || "—",
    ],
    [
      "Clearance Status",
      record.status,
      "Finalized / Cleared At",
      record.cleared_at ? String(record.cleared_at).slice(0, 16).replace("T", " ") : "Pending issuance",
    ],
  ];

  autoTable(doc, {
    startY: y,
    body: metaRows,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: 2,
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { fontStyle: "bold", fillColor: [248, 250, 252], cellWidth: 30, textColor: [71, 85, 105] },
      1: { cellWidth: (contentWidth - 64) / 2 },
      2: { fontStyle: "bold", fillColor: [248, 250, 252], cellWidth: 34, textColor: [71, 85, 105] },
      3: { cellWidth: (contentWidth - 64) / 2 },
    },
    margin: { left: margins.left, right: margins.right, bottom: bottomMargin },
  });

  y = getLastTableY(doc, y + 20) + 6;

  // 3. Active Held Assets Table (if employee still holds any active assets)
  if (record.assets.length > 0) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `ACTIVE HELD ASSETS — PENDING TURNOVER (${record.assets.length})`,
      margins.left,
      y,
      { baseline: "top" }
    );
    y += 4.5;

    const heldTotal = record.assets.reduce(
      (sum, a) => sum + Number(a.carrying_amount || 0),
      0
    );

    autoTable(doc, {
      startY: y,
      head: [
        [
          { content: "Asset" },
          { content: "Asset Tag / Serial" },
          { content: "Condition" },
          { content: "Carrying Amount", styles: { halign: "right" } },
        ],
      ],
      body: [
        ...record.assets.map((a) => [
          a.item_name || "Unnamed Asset",
          `${a.asset_tag}${a.serial ? ` / S/N ${a.serial}` : ""}`,
          a.condition || "—",
          { content: fmtPhp(a.carrying_amount), styles: { halign: "right" as const } },
        ]),
        [
          {
            content: "Total Carrying Amount of Pending Assets",
            colSpan: 3,
            styles: { fontStyle: "bold" as const, fillColor: [248, 250, 252] as [number, number, number] },
          },
          {
            content: fmtPhp(heldTotal),
            styles: {
              halign: "right" as const,
              fontStyle: "bold" as const,
              fillColor: [248, 250, 252] as [number, number, number],
            },
          },
        ],
      ],
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 7.8,
        cellPadding: 1.8,
        lineColor: [226, 232, 240],
        lineWidth: 0.15,
      },
      headStyles: {
        fillColor: [180, 83, 9],
        textColor: 255,
        fontStyle: "bold",
      },
      margin: { left: margins.left, right: margins.right, bottom: bottomMargin },
    });

    y = getLastTableY(doc, y + 20) + 6;
  }

  // 4. Processed Clearance Items Table
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `PROCESSED CLEARANCE ITEMS (${record.processed_lines.length})`,
    margins.left,
    y,
    { baseline: "top" }
  );
  y += 4.5;

  const totalAmountCharged = record.processed_lines.reduce(
    (sum, line) => sum + Number(line.amount_charged || 0),
    0
  );

  const processedBody =
    record.processed_lines.length > 0
      ? [
          ...record.processed_lines.map((line) => {
            const destParts = [
              line.to_department_name,
              line.to_user_name && line.to_user_name !== "Unassigned"
                ? line.to_user_name
                : null,
              line.to_location ? `(${line.to_location})` : null,
            ].filter(Boolean);

            return [
              line.item_name || "Unnamed Asset",
              line.asset_tag || "—",
              line.condition_name || "—",
              line.action_label || "—",
              destParts.join(" · ") || "—",
              {
                content:
                  line.amount_charged !== null && line.amount_charged !== undefined
                    ? fmtPhp(line.amount_charged)
                    : "PHP 0.00",
                styles: { halign: "right" as const },
              },
              line.processed_at ? String(line.processed_at).split("T")[0] : "—",
            ];
          }),
          [
            {
              content: "TOTAL AMOUNT CHARGED",
              colSpan: 5,
              styles: {
                fontStyle: "bold" as const,
                fillColor: [236, 253, 245] as [number, number, number],
                textColor: [15, 23, 42] as [number, number, number],
              },
            },
            {
              content: fmtPhp(totalAmountCharged),
              styles: {
                halign: "right" as const,
                fontStyle: "bold" as const,
                fillColor: [236, 253, 245] as [number, number, number],
                textColor: [15, 23, 42] as [number, number, number],
              },
            },
            {
              content: "",
              styles: {
                fillColor: [236, 253, 245] as [number, number, number],
              },
            },
          ],
        ]
      : [
          [
            {
              content: "No processed clearance items recorded yet.",
              colSpan: 7,
              styles: { halign: "center" as const, textColor: [100, 116, 139] as [number, number, number] },
            },
          ],
        ];

  autoTable(doc, {
    startY: y,
    head: [
      [
        { content: "Asset" },
        { content: "Asset Tag" },
        { content: "Condition" },
        { content: "Action" },
        { content: "Destination" },
        { content: "Amount Charged", styles: { halign: "right" } },
        { content: "Processed At" },
      ],
    ],
    body: processedBody,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 7.5,
      cellPadding: 1.8,
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
    },
    headStyles: {
      fillColor: [27, 67, 50],
      textColor: 255,
      fontStyle: "bold",
    },
    margin: { left: margins.left, right: margins.right, bottom: bottomMargin },
  });

  y = getLastTableY(doc, y + 24) + 10;

  // 5. Dual Acknowledgement Sign-Off Section (keep intact on one page)
  const signOffHeight = 52;
  if (y + signOffHeight > pageHeight - bottomMargin) {
    doc.addPage();
    y = margins.top + 8;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text("ACKNOWLEDGEMENT & SIGN-OFF", margins.left, y, { baseline: "top" });
  y += 5;

  const gap = 8;
  const boxWidth = (contentWidth - gap) / 2;
  const boxHeight = 44;

  const drawSignBox = (
    x: number,
    heading: string,
    attestation: string,
    printedName: string,
    roleTitle: string
  ) => {
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, boxWidth, boxHeight, 1.5, 1.5, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(heading, x + 3.5, y + 3.5, { baseline: "top" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    const wrapped = doc.splitTextToSize(attestation, boxWidth - 7);
    doc.text(wrapped, x + 3.5, y + 8.5, { baseline: "top" });

    // Signature line
    const sigLineY = y + 27;
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.25);
    doc.line(x + 3.5, sigLineY, x + boxWidth - 3.5, sigLineY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(printedName, x + 3.5, sigLineY + 1.8, { baseline: "top" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(roleTitle, x + 3.5, sigLineY + 6.2, { baseline: "top" });

    doc.text("Date Signed: _______________________", x + 3.5, sigLineY + 11, {
      baseline: "top",
    });
  };

  drawSignBox(
    margins.left,
    "PREPARED BY (Asset Custodian / Preparer)",
    "I hereby certify that the asset turnover, condition inspection, and accountability computation above have been verified against the asset register.",
    "Signature over Printed Name",
    "Asset Custodian / Property Officer"
  );

  drawSignBox(
    margins.left + boxWidth + gap,
    "ACKNOWLEDGED BY (Employee)",
    "I confirm the accuracy of the returned and accounted items listed above and acknowledge/consent to any documented accountability charges or deductions.",
    record.employee_name || "Signature over Printed Name",
    `Employee — ${record.department_name || "Unassigned"}`
  );
}

export default function ClearancePdfPreviewModal({
  open,
  onOpenChange,
  record,
}: ClearancePdfPreviewModalProps) {
  const [templates, setTemplates] = useState<PdfTemplate[]>([]);
  const [companyData, setCompanyData] = useState<PdfData | null>(null);
  const [selectedTemplateName, setSelectedTemplateName] = useState<string>("");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [metaLoaded, setMetaLoaded] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const safeSlug = (record.employee_name || "employee")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const fileName = `Employee_Asset_Clearance_${safeSlug}_${record.last_day || new Date().toISOString().slice(0, 10)}.pdf`;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const loadMeta = async () => {
      setIsRendering(true);
      try {
        const [compRes, tpls] = await Promise.all([
          fetch("/api/pdf/company", { cache: "no-store" }),
          pdfTemplateService.fetchTemplates(),
        ]);
        if (cancelled) return;

        let comp: PdfData | null = null;
        if (compRes.ok) {
          const result = (await compRes.json()) as { data?: PdfData[] | PdfData };
          comp = Array.isArray(result.data) ? result.data[0] ?? null : result.data ?? null;
        }

        setCompanyData(comp);
        setTemplates(tpls);

        const preferred =
          tpls.find(
            (t) =>
              t.config?.orientation === "portrait" &&
              t.config?.paperSize?.toLowerCase() === "a4"
          ) ||
          tpls.find((t) => t.config?.orientation === "portrait") ||
          tpls[0];

        setSelectedTemplateName(preferred ? preferred.name : "__none__");
        setMetaLoaded(true);
      } catch {
        if (!cancelled) {
          setSelectedTemplateName("__none__");
          setMetaLoaded(true);
        }
      }
    };

    loadMeta();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !metaLoaded || !selectedTemplateName) return;
    let cancelled = false;

    const renderPdf = async () => {
      setIsRendering(true);
      try {
        let doc: jsPDF;
        if (selectedTemplateName !== "__none__") {
          doc = await PdfEngine.generateWithFrame(
            selectedTemplateName,
            companyData,
            (pdf, startY, config) => {
              renderClearanceForm(pdf, startY + 2, config, record);
            }
          );
        } else {
          doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
          const compName =
            typeof companyData?.company_name === "string" && companyData.company_name.trim()
              ? companyData.company_name
              : "FINANCIAL MANAGEMENT SYSTEM";
          doc.setFont("helvetica", "bold");
          doc.setFontSize(13);
          doc.setTextColor(15, 23, 42);
          doc.text(compName, 12, 14);
          renderClearanceForm(
            doc,
            20,
            {
              paperSize: "A4",
              orientation: "portrait",
              margins: { top: 12, right: 12, bottom: 12, left: 12 },
              elements: {},
            },
            record
          );
        }

        if (!cancelled) {
          const blob = doc.output("blob");
          const nextUrl = URL.createObjectURL(blob);
          if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
          blobUrlRef.current = nextUrl;
          setPdfUrl(nextUrl);
        }
      } finally {
        if (!cancelled) setIsRendering(false);
      }
    };

    renderPdf();
    return () => {
      cancelled = true;
    };
  }, [open, metaLoaded, selectedTemplateName, companyData, record]);

  useEffect(() => {
    if (!open) {
      setMetaLoaded(false);
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      setPdfUrl(null);
    }
  }, [open]);

  const handleDownload = () => {
    if (!pdfUrl) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handlePrint = () => {
    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.focus();
      iframeRef.current.contentWindow.print();
    } else if (pdfUrl) {
      window.open(pdfUrl, "_blank");
    }
  };

  const templateOptions = [
    ...templates.map((t) => ({
      label: t.name,
      value: t.name,
      subLabel: `${t.config?.paperSize || "A4"} · ${t.config?.orientation || "portrait"}`,
    })),
    { label: "Standard Header (No Template)", value: "__none__" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-[95vw] sm:max-w-[92vw] xl:max-w-[1400px] h-[92vh] flex flex-col p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 py-3.5 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 pr-12">
          <div>
            <DialogTitle className="text-sm font-semibold text-foreground truncate">
              Employee Asset Clearance Form &mdash; {record.employee_name}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {record.status === "Cleared"
                ? "Finalized clearance certificate with preparer and employee sign-off blocks."
                : "Draft accountability slip with preparer and employee acknowledgement sign-offs."}
            </DialogDescription>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-muted-foreground whitespace-nowrap">PDF Layout</span>
            <div className="w-52">
              <SearchableSelect
                options={templateOptions}
                value={selectedTemplateName}
                onChange={setSelectedTemplateName}
                placeholder="Select layout..."
                searchPlaceholder="Search PDF layout..."
                className="h-8"
                disabled={isRendering && !metaLoaded}
              />
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 bg-muted/30 relative overflow-hidden">
          {isRendering && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-background/70 backdrop-blur-[1px] gap-2">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <span className="text-xs text-muted-foreground">
                Preparing clearance form PDF...
              </span>
            </div>
          )}

          {pdfUrl ? (
            <iframe
              ref={iframeRef}
              src={`${pdfUrl}#toolbar=1&navpanes=0`}
              title={`Employee Asset Clearance — ${record.employee_name}`}
              className="w-full h-full border-0"
            />
          ) : !isRendering ? (
            <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
              Unable to generate clearance PDF preview.
            </div>
          ) : null}
        </div>

        <DialogFooter className="px-5 py-3 border-t bg-background shrink-0 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="h-8 text-xs"
          >
            Close
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownload}
            disabled={!pdfUrl || isRendering}
            className="h-8 text-xs gap-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            Download PDF
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handlePrint}
            disabled={!pdfUrl || isRendering}
            className="h-8 text-xs gap-1.5"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Clearance
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
