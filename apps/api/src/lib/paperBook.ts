import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { pdfFonts } from "./fonts.js";
import { ValidationError } from "./validate.js";

/**
 * A paper book for filing: an index (serial no., particulars, annexure, pages), then the chosen
 * documents in order with continuous page numbers stamped at the foot of every page and the
 * annexure label at the top of each document's first page. All code (pdf-lib), no AI. Index pages
 * are numbered in roman numerals, so the documents' numbers match the index exactly.
 */

export interface PaperBookItem {
  name: string;
  label: string | null;
  bytes: Uint8Array;
}

export interface PaperBookInput {
  title: string;
  lines: string[];
  items: PaperBookItem[];
  /** Page number of the first document page (e.g. to continue an existing compilation). */
  startPage: number;
}

const INK = rgb(0.11, 0.11, 0.12);
const GREY = rgb(0.43, 0.43, 0.45);
const LINE = rgb(0.82, 0.82, 0.84);
const A4: [number, number] = [595.28, 841.89];
const ROWS_FIRST = 22;
const ROWS_NEXT = 30;

const roman = (n: number) => {
  const map: [number, string][] = [[10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
  let out = "";
  for (const [v, s] of map) while (n >= v) (out += s), (n -= v);
  return out;
};

/** Draw text at a point given in the page's *visible* orientation (handles /Rotate 90/180/270). */
function drawVisible(page: PDFPage, text: string, vx: number, vy: number, font: PDFFont, size: number, color = INK) {
  const { width: w, height: h } = page.getSize();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const [x, y] =
    angle === 90 ? [w - vy, vx] : angle === 180 ? [w - vx, h - vy] : angle === 270 ? [vy, h - vx] : [vx, vy];
  page.drawText(text, { x, y, size, font, color, rotate: degrees(angle) });
}

function visibleSize(page: PDFPage) {
  const { width, height } = page.getSize();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  return angle === 90 || angle === 270 ? { width: height, height: width } : { width, height };
}

/** A white plate behind a stamp, so it stays readable over scanned pages. */
function plate(page: PDFPage, vx: number, vy: number, w: number, h: number) {
  const { width: pw, height: ph } = page.getSize();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const [x, y, rw, rh] =
    angle === 90 ? [pw - vy - h, vx, h, w] : angle === 180 ? [pw - vx - w, ph - vy - h, w, h] : angle === 270 ? [vy, ph - vx - w, h, w] : [vx, vy, w, h];
  page.drawRectangle({ x, y, width: rw, height: rh, color: rgb(1, 1, 1), opacity: 0.92, borderColor: LINE, borderWidth: 0.5 });
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) line = next;
    else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

export async function buildPaperBook(input: PaperBookInput): Promise<Uint8Array> {
  if (!input.items.length) throw new ValidationError("Choose at least one document");
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const regular = await out.embedFont(pdfFonts().regular, { subset: true });
  const bold = await out.embedFont(pdfFonts().semibold, { subset: true });
  out.setTitle(input.title);
  out.setProducer("Pramaan");

  // Load every source first, to know each document's page range for the index.
  const sources: { item: PaperBookItem; pdf: PDFDocument; from: number; to: number }[] = [];
  let page = input.startPage;
  for (const item of input.items) {
    let pdf: PDFDocument;
    try {
      pdf = await PDFDocument.load(item.bytes, { ignoreEncryption: true, updateMetadata: false });
    } catch {
      throw new ValidationError(`${item.name} couldn't be read as a PDF`);
    }
    const count = pdf.getPageCount();
    if (!count) continue;
    sources.push({ item, pdf, from: page, to: page + count - 1 });
    page += count;
  }
  if (!sources.length) throw new ValidationError("The chosen documents have no pages");

  // Index.
  const indexPages = sources.length <= ROWS_FIRST ? 1 : 1 + Math.ceil((sources.length - ROWS_FIRST) / ROWS_NEXT);
  const M = 56;
  const W = A4[0] - 2 * M;
  const col = { sno: 34, label: 96, pages: 70 };
  const partW = W - col.sno - col.label - col.pages - 18;
  let row = 0;
  for (let p = 0; p < indexPages; p++) {
    const pg = out.addPage(A4);
    let y = A4[1] - M;
    if (p === 0) {
      const center = (t: string, f: PDFFont, s: number, c = INK) => {
        pg.drawText(t, { x: (A4[0] - f.widthOfTextAtSize(t, s)) / 2, y, size: s, font: f, color: c });
        y -= s + 6;
      };
      for (const l of input.lines) center(l, regular, 10.5, GREY);
      y -= 6;
      center(input.title.toUpperCase(), bold, 15);
      y -= 4;
      center("INDEX", bold, 12);
      y -= 10;
    }
    const head = (t: string, x: number) => pg.drawText(t, { x, y, size: 9, font: bold, color: GREY });
    head("S. NO.", M);
    head("PARTICULARS", M + col.sno + 6);
    head("ANNEXURE", M + col.sno + partW + 12);
    head("PAGES", A4[0] - M - col.pages + 10);
    y -= 8;
    pg.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.6, color: LINE });
    y -= 16;
    const limit = p === 0 ? ROWS_FIRST : ROWS_NEXT;
    for (let i = 0; i < limit && row < sources.length; i++, row++) {
      const s = sources[row];
      const name = s.item.name.replace(/\.pdf$/i, "");
      const lines = wrap(name, regular, 10.5, partW).slice(0, 2);
      pg.drawText(`${row + 1}.`, { x: M, y, size: 10.5, font: regular, color: INK });
      lines.forEach((l, k) => pg.drawText(l, { x: M + col.sno + 6, y: y - k * 13, size: 10.5, font: regular, color: INK }));
      if (s.item.label) pg.drawText(s.item.label, { x: M + col.sno + partW + 12, y, size: 10.5, font: regular, color: INK });
      const range = s.from === s.to ? `${s.from}` : `${s.from}–${s.to}`;
      pg.drawText(range, { x: A4[0] - M - regular.widthOfTextAtSize(range, 10.5), y, size: 10.5, font: regular, color: INK });
      y -= 13 * lines.length + 9;
      pg.drawLine({ start: { x: M, y: y + 4 }, end: { x: A4[0] - M, y: y + 4 }, thickness: 0.3, color: rgb(0.92, 0.92, 0.93) });
    }
    const n = roman(p + 1);
    pg.drawText(n, { x: (A4[0] - regular.widthOfTextAtSize(n, 10)) / 2, y: 28, size: 10, font: regular, color: GREY });
  }

  // Documents, with page numbers and annexure labels.
  let number = input.startPage;
  for (const s of sources) {
    const copied = await out.copyPages(s.pdf, s.pdf.getPageIndices());
    copied.forEach((pg, i) => {
      out.addPage(pg);
      const { width, height } = visibleSize(pg);
      const label = `${number}`;
      const size = 11;
      const tw = bold.widthOfTextAtSize(label, size);
      plate(pg, width / 2 - tw / 2 - 8, 14, tw + 16, size + 9);
      drawVisible(pg, label, width / 2 - tw / 2, 19, bold, size);
      if (i === 0 && s.item.label) {
        const lw = bold.widthOfTextAtSize(s.item.label, 11);
        plate(pg, width - lw - 40, height - 38, lw + 18, 22);
        drawVisible(pg, s.item.label, width - lw - 31, height - 31, bold, 11);
      }
      number++;
    });
  }

  return out.save();
}
