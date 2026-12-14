import { getDocumentProxy, getResolvedPDFJS } from "unpdf";

/**
 * Read the text a PDF already carries (its text layer), page by page, with no external service.
 * Digital PDFs (e-filed pleadings, typed orders, statements) have one; scans and photos don't,
 * and some PDFs have text that is garbage (fonts without a Unicode map). Those pages are flagged
 * `needsOcr` so only they go to LlamaParse.
 */

export interface PageText {
  page: number;
  text: string;
  needsOcr: boolean;
  /** Why the page needs OCR (for logs and the eval report). */
  reason?: "no-text" | "garbled" | "scanned-with-stamp";
}

/** Below this many non-space characters a page has no real text layer. */
const MIN_CHARS = 40;
/** A page with an image and less text than this is a scan with a stamp or header on top. */
const STAMP_ONLY_CHARS = 350;
/** Share of characters that must be letters (any script), digits or ordinary punctuation. */
const MIN_CLEAN_RATIO = 0.85;

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
}

/** Rebuild lines and paragraphs from positioned text runs. */
function pageText(items: TextItem[]): string {
  let out = "";
  let lastY: number | null = null;
  let lastEnd: number | null = null;
  let lineHeight = 0;
  for (const item of items) {
    if (!("str" in item)) continue;
    const x = item.transform[4];
    const y = item.transform[5];
    const size = Math.abs(item.transform[3]) || item.height || 10;
    if (lastY !== null && Math.abs(y - lastY) > size * 0.5) {
      // New line; a gap bigger than ~1.6 lines is a paragraph break.
      out = out.replace(/[ \t]+$/, "");
      out += Math.abs(y - lastY) > Math.max(lineHeight, size) * 1.6 ? "\n\n" : "\n";
      lastEnd = null;
    } else if (lastEnd !== null && x - lastEnd > size * 0.2 && !out.endsWith(" ") && !item.str.startsWith(" ")) {
      // Same line, visible gap: a wide one (table columns) keeps a little more space.
      out += x - lastEnd > size * 2 ? "   " : " ";
    }
    out += item.str;
    lastEnd = x + item.width;
    if (item.str.trim()) {
      if (lastY !== null && Math.abs(y - lastY) > size * 0.5) lineHeight = Math.abs(y - lastY);
      lastY = y;
    }
    if (item.hasEOL) {
      out += "\n";
      lastEnd = null;
    }
  }
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Letters in any script, marks (Devanagari matras), digits, spaces and common punctuation. */
const CLEAN = /[\p{L}\p{M}\p{N}\s.,;:!?'"’‘“”()[\]{}\-–—/\\&%₹$@#*+=<>|_§°•…]/u;

function cleanRatio(text: string): number {
  const chars = [...text.replace(/\s+/g, "")];
  if (!chars.length) return 1;
  let ok = 0;
  for (const ch of chars) if (CLEAN.test(ch) && ch !== "�") ok++;
  return ok / chars.length;
}

export async function extractTextLayer(buffer: Buffer | Uint8Array): Promise<PageText[]> {
  // pdf.js takes ownership of (detaches) the array it is given: hand it a copy.
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { OPS } = await getResolvedPDFJS();
  const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat].filter((n) => typeof n === "number"));
  const pages: PageText[] = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const text = pageText(content.items as TextItem[]);
      const chars = text.replace(/\s+/g, "").length;

      let reason: PageText["reason"];
      if (cleanRatio(text) < MIN_CLEAN_RATIO && chars >= MIN_CHARS) reason = "garbled";
      else if (chars < STAMP_ONLY_CHARS) {
        // Little text: OCR only if the page actually shows an image (a blank page costs nothing).
        const ops = await page.getOperatorList();
        const hasImage = ops.fnArray.some((fn) => imageOps.has(fn));
        if (hasImage) reason = chars < MIN_CHARS ? "no-text" : "scanned-with-stamp";
      }
      pages.push({ page: n, text: reason ? "" : text, needsOcr: !!reason, ...(reason ? { reason } : {}) });
      page.cleanup();
    }
  } finally {
    await pdf.cleanup().catch(() => {});
    await pdf.loadingTask.destroy().catch(() => {});
  }
  return pages;
}

/** "1,3,5-8": the compact page list LlamaParse's target_pages expects. */
export function pageRanges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i]}-${sorted[j]}` : `${sorted[i]}`);
    i = j;
  }
  return parts.join(",");
}
