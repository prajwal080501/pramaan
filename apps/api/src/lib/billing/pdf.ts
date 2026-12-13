import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import type { Invoice, InvoiceLine } from "@prisma/client";
import { amountInWords } from "./words.js";
import { formatINR } from "./money.js";
import { GST_STATES } from "./tax.js";
import type { Snapshot } from "./invoices.js";

/**
 * The invoice as an A4 PDF, drawn with pdfkit. Noto Sans is bundled (assets/fonts, OFL) because
 * the built-in PDF fonts have no ₹ glyph. Drafts carry a DRAFT watermark and no number.
 */

const FONTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../assets/fonts");
const INK = "#1d1d1f";
const GREY = "#6e6e73";
const LINE = "#d2d2d7";

const fmtDate = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d) : "—";
const qty = (l: InvoiceLine) => {
  const q = l.quantity / 1000;
  const s = Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0$/, "");
  return l.kind === "time" ? `${s} h` : s;
};
const state = (code: string | null | undefined) => (code ? `${GST_STATES[code] ?? code} (${code})` : null);

export function renderInvoicePdf(inv: Invoice & { lines: InvoiceLine[] }, snapshot: Snapshot, paymentLink?: string | null): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: inv.number ? `Invoice ${inv.number}` : "Draft invoice" } });
  doc.registerFont("r", path.join(FONTS, "NotoSans-Regular.ttf"));
  doc.registerFont("b", path.join(FONTS, "NotoSans-SemiBold.ttf"));
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;
  const { firm, client, matter } = snapshot;
  const taxInvoice = firm.gstRegistered;

  if (inv.status === "draft" || inv.status === "void") {
    doc.save().rotate(-30, { origin: [doc.page.width / 2, doc.page.height / 2] })
      .font("b").fontSize(96).fillColor(inv.status === "void" ? "#ff3b30" : "#000").opacity(0.06)
      .text(inv.status === "void" ? "VOID" : "DRAFT", 0, doc.page.height / 2 - 60, { width: doc.page.width, align: "center" })
      .restore();
    doc.opacity(1);
  }

  // Header: firm on the left, invoice facts on the right.
  doc.font("b").fontSize(18).fillColor(INK).text(firm.name || "Your firm", L, 48, { width: W * 0.58 });
  doc.font("r").fontSize(9).fillColor(GREY);
  if (firm.address) doc.text(firm.address, { width: W * 0.58 });
  const ids = [firm.gstin && `GSTIN ${firm.gstin}`, firm.pan && `PAN ${firm.pan}`].filter(Boolean).join("   ");
  if (ids) doc.text(ids, { width: W * 0.58 });
  const leftBottom = doc.y;

  doc.font("b").fontSize(13).fillColor(INK).text(taxInvoice ? "TAX INVOICE" : "INVOICE", L + W * 0.6, 50, { width: W * 0.4, align: "right" });
  doc.font("r").fontSize(9).fillColor(GREY);
  const facts: [string, string][] = [
    ["Invoice no.", inv.number ?? "Draft"],
    ["Date", fmtDate(inv.issueDate)],
    ["Due", fmtDate(inv.dueDate)],
  ];
  if (inv.placeOfSupply) facts.push(["Place of supply", state(inv.placeOfSupply)!]);
  for (const [k, v] of facts) doc.text(`${k}: ${v}`, L + W * 0.45, doc.y + 1, { width: W * 0.55, align: "right" });
  doc.y = Math.max(leftBottom, doc.y) + 18;

  // Bill to and matter.
  const top = doc.y;
  doc.font("b").fontSize(8).fillColor(GREY).text("BILL TO", L, top);
  doc.font("b").fontSize(11).fillColor(INK).text(client?.name ?? "—", L, doc.y + 2, { width: W * 0.48 });
  doc.font("r").fontSize(9).fillColor(GREY);
  if (client?.contactPerson) doc.text(`Attn: ${client.contactPerson}`, { width: W * 0.48 });
  if (client?.address) doc.text(client.address, { width: W * 0.48 });
  if (client?.gstin) doc.text(`GSTIN ${client.gstin}`, { width: W * 0.48 });
  const billBottom = doc.y;
  if (matter) {
    doc.font("b").fontSize(8).fillColor(GREY).text("MATTER", L + W * 0.52, top, { width: W * 0.48 });
    doc.font("b").fontSize(11).fillColor(INK).text(matter.name, L + W * 0.52, doc.y + 2, { width: W * 0.48 });
    doc.font("r").fontSize(9).fillColor(GREY);
    const sub = [matter.matterNumber, matter.caseNumber, matter.court].filter(Boolean).join(" · ");
    if (sub) doc.text(sub, L + W * 0.52, doc.y, { width: W * 0.48 });
  }
  doc.y = Math.max(billBottom, doc.y) + 20;

  // Lines table.
  const cols = [
    { h: "#", w: 0.05, a: "left" as const },
    { h: "Description", w: 0.47, a: "left" as const },
    { h: "SAC", w: 0.1, a: "left" as const },
    { h: "Qty", w: 0.08, a: "right" as const },
    { h: "Rate", w: 0.14, a: "right" as const },
    { h: "Amount", w: 0.16, a: "right" as const },
  ];
  const row = (cells: string[], font: "r" | "b", color = INK) => {
    const y = doc.y;
    let x = L;
    let bottom = y;
    doc.font(font).fontSize(9).fillColor(color);
    cells.forEach((c, i) => {
      const w = cols[i].w * W;
      doc.text(c, x + (i ? 4 : 0), y, { width: w - 8, align: cols[i].a });
      bottom = Math.max(bottom, doc.y);
      x += w;
    });
    doc.y = bottom + 5;
  };
  row(cols.map((c) => c.h), "b", GREY);
  doc.moveTo(L, doc.y - 2).lineTo(R, doc.y - 2).strokeColor(LINE).lineWidth(0.5).stroke();
  doc.y += 3;
  inv.lines
    .slice()
    .sort((a, b) => a.position - b.position)
    .forEach((l, i) => {
      if (doc.y > doc.page.height - 200) doc.addPage();
      row([String(i + 1), l.description + (l.kind === "expense" ? " (disbursement)" : ""), l.sacCode ?? "—", qty(l), formatINR(l.rate), formatINR(l.amount)], "r");
    });
  doc.moveTo(L, doc.y).lineTo(R, doc.y).strokeColor(LINE).stroke();
  doc.y += 8;

  // Totals.
  const total = (label: string, value: string, bold = false) => {
    const y = doc.y;
    doc.font(bold ? "b" : "r").fontSize(bold ? 11 : 9).fillColor(bold ? INK : GREY);
    doc.text(label, L + W * 0.5, y, { width: W * 0.3, align: "right" });
    doc.fillColor(INK).text(value, L + W * 0.8, y, { width: W * 0.2, align: "right" });
    doc.y += 3;
  };
  total("Subtotal", formatINR(inv.subtotal));
  if (inv.cgst > 0n) total("CGST 9%", formatINR(inv.cgst));
  if (inv.sgst > 0n) total("SGST 9%", formatINR(inv.sgst));
  if (inv.igst > 0n) total("IGST 18%", formatINR(inv.igst));
  total("Total", formatINR(inv.total), true);
  if (inv.amountPaid > 0n) {
    total("Paid", `− ${formatINR(inv.amountPaid)}`);
    total("Balance due", formatINR(inv.total - inv.amountPaid), true);
  }
  doc.font("r").fontSize(9).fillColor(GREY).text(amountInWords(inv.total), L, doc.y + 6, { width: W });

  if (inv.taxMode === "reverse_charge") {
    doc.moveDown(0.6).font("b").fillColor(INK).text("Tax payable on reverse charge basis: Yes", { width: W });
    doc.font("r").fillColor(GREY).text("GST on these legal services is payable by the recipient under reverse charge.", { width: W });
  }

  // How to pay.
  const pay = [
    paymentLink && `Pay online: ${paymentLink}`,
    firm.upiId && `UPI: ${firm.upiId}`,
    firm.bankDetails,
  ].filter(Boolean) as string[];
  if (pay.length) {
    doc.moveDown(1).font("b").fontSize(8).fillColor(GREY).text("PAYMENT DETAILS", L, doc.y, { width: W });
    doc.font("r").fontSize(9).fillColor(INK);
    for (const p of pay) doc.text(p, { width: W });
  }
  if (inv.notes) {
    doc.moveDown(1).font("b").fontSize(8).fillColor(GREY).text("NOTES", L, doc.y, { width: W });
    doc.font("r").fontSize(9).fillColor(INK).text(inv.notes, { width: W });
  }
  if (inv.status === "void" && inv.voidReason) {
    doc.moveDown(1).font("b").fontSize(9).fillColor("#ff3b30").text(`Void: ${inv.voidReason}`, L, doc.y, { width: W });
  }

  doc.font("r").fontSize(8).fillColor(GREY).text("This is a computer-generated invoice.", L, doc.page.height - 66, { width: W, align: "center" });
  doc.end();
  return done;
}
