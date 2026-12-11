import { jsPDF } from "jspdf";
import autoTable, { type UserOptions } from "jspdf-autotable";
export function printMoney(value: string) {
  const negative = value.startsWith("-"), [whole, cents = "00"] = value.replace(/^-/, "").split(".");
  return `${negative ? "-" : ""}PHP ${BigInt(whole).toLocaleString("en-PH")}.${cents.padEnd(2, "0")}`;
}
export function companyHeaderLines(company: Record<string, string>) {
  return {
    name: company.registeredName || "Petty Cash",
    address: [company.address, company.postalCode].filter(Boolean).join(" ").trim(),
    contact: [company.contact ? `Tel: ${company.contact}` : "", company.email].filter(Boolean).join(" | "),
    legal: [company.tin ? `TIN ${company.tin}` : "", company.registrationNumber ? `Reg No ${company.registrationNumber}` : ""].filter(Boolean).join(" | "),
  };
}
export function fitLogo(width: number, height: number) {
  const scale = Math.min(36 / width, 18 / height);
  return { width: width * scale, height: height * scale };
}
function drawCompanyIdentity(doc: jsPDF, company: Record<string, string>, top: number) {
  const logo = company.logoDataUrl, logoMatch = logo?.match(/^data:image\/(png|jpe?g);base64,/i);
  let y = top;
  if (logo && logoMatch) {
    try {
      const properties = doc.getImageProperties(logo), fitted = fitLogo(properties.width, properties.height);
      if (Number.isFinite(fitted.width) && Number.isFinite(fitted.height) && fitted.width > 0 && fitted.height > 0) {
        const format = logoMatch[1].toUpperCase() === "JPG" ? "JPEG" : logoMatch[1].toUpperCase();
        doc.addImage(logo, format, (210 - fitted.width) / 2, top, fitted.width, fitted.height);
        y = top + fitted.height + 4;
      }
    } catch { /* Keep the document printable without the configured logo. */ }
  }
  const lines = companyHeaderLines(company);
  for (const [text, size] of [[lines.name, 12], [lines.address, 8], [lines.contact, 8], [lines.legal, 8]] as const) {
    if (!text) continue;
    doc.setFontSize(size).setFont("helvetica", size >= 12 ? "bold" : "normal");
    const wrapped = doc.splitTextToSize(text, 184) as string[];
    doc.text(wrapped, 105, y, { align: "center" });
    y += wrapped.length * (size >= 12 ? 6 : 4) + 1;
  }
  return y;
}
export function heading(doc: jsPDF, company: Record<string, string>, title: string, reference: string) {
  let y = drawCompanyIdentity(doc, company, 12) + 6;
  doc.setFontSize(15).setFont("helvetica", "bold");
  const titleLines = doc.splitTextToSize(title, 184) as string[]; doc.text(titleLines, 13, y); y += titleLines.length * 7;
  if (reference) {
    doc.setFontSize(9).setFont("helvetica", "normal");
    const wrapped = doc.splitTextToSize(reference, 184) as string[]; doc.text(wrapped, 13, y); y += wrapped.length * 4 + 1;
  }
  return y + 2;
}
export function table(doc: jsPDF, y: number, options: UserOptions) {
  autoTable(doc, { startY: y, margin: { left: 13, right: 13, top: 15, bottom: 48 }, styles: { font: "helvetica", fontSize: 8, cellPadding: 2, overflow: "linebreak", textColor: 20 }, headStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: "bold" }, footStyles: { fillColor: [248, 248, 248], textColor: 20 }, theme: "grid", rowPageBreak: "avoid", showFoot: "lastPage", ...options });
  return (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;
}
export function finish(doc: jsPDF, y: number, signatures: string[], reference: string) {
  if (y > 258) { doc.addPage(); y = 25; }
  const cell = 184 / signatures.length;
  signatures.forEach((label, index) => {
    const x = 13 + cell * index, lines = label.split("\n");
    const name = lines.length > 1 && lines[0].trim() ? lines[0] : "", details = (name ? lines.slice(1) : lines).filter(line => line.trim());
    doc.setDrawColor(90).line(x, y + 12, x + cell - 7, y + 12);
    doc.setFontSize(8).setFont("helvetica", "normal");
    if (name) { const nameLines = doc.splitTextToSize(name, cell - 8); doc.text(nameLines, x, y + 10 - (nameLines.length - 1) * 4); }
    if (details.length) doc.text(doc.splitTextToSize(details.join("\n"), cell - 8), x, y + 17);
  });
  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page++) { doc.setPage(page); doc.setFontSize(7).setTextColor(90); doc.text(reference, 13, 288); doc.text(`Page ${page} of ${total}`, 197, 288, { align: "right" }); }
  return new Uint8Array(doc.output("arraybuffer"));
}
