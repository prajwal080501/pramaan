import { llamaParseConfigured, pageMarker, parseAndForget } from "./llamaparse.js";
import { extractTextLayer, pageRanges } from "./textLayer.js";

/**
 * PDF → markdown with page markers, paying for OCR only where it is needed.
 *
 *   PARSER_MODE=hybrid (default)  text layer for digital pages; only scanned or garbled pages go to
 *                                 LlamaParse (page_ranges.target_pages, so only those are billed)
 *   PARSER_MODE=llamaparse        every page through LlamaParse (better tables, highest cost)
 *   PARSER_MODE=local             never call LlamaParse; scanned pages stay empty
 *
 * Without LLAMA_CLOUD_API_KEY, hybrid behaves like local. A PDF with no readable text at all
 * fails with a clear message instead of being indexed empty.
 */

export type ParserMode = "hybrid" | "llamaparse" | "local";

export interface ParseReport {
  mode: ParserMode;
  pages: number;
  /** Pages read from the PDF's own text layer (free). */
  textPages: number;
  /** Pages sent to LlamaParse (billed). */
  ocrPages: number[];
  /** Pages that needed OCR but didn't get it (local mode, or no LlamaParse key). */
  skippedPages: number[];
}

export function parserMode(): ParserMode {
  const m = process.env.PARSER_MODE;
  return m === "llamaparse" || m === "local" ? m : "hybrid";
}

export async function parsePdfWithReport(buffer: Buffer, fileName: string, mode: ParserMode = parserMode()): Promise<{ markdown: string; report: ParseReport }> {
  if (mode === "llamaparse") {
    const r = await parseAndForget(buffer, fileName);
    return { markdown: r.markdown, report: { mode, pages: r.pages.size, textPages: 0, ocrPages: [...r.pages.keys()], skippedPages: [] } };
  }

  const pages = await extractTextLayer(buffer);
  const needOcr = pages.filter((p) => p.needsOcr).map((p) => p.page);
  const canOcr = mode === "hybrid" && llamaParseConfigured() && needOcr.length > 0;
  const text = new Map(pages.map((p) => [p.page, p.text]));

  if (canOcr) {
    const r = await parseAndForget(buffer, fileName, pageRanges(needOcr));
    const returned = [...r.pages.entries()];
    // LlamaParse numbers pages as in the original file; if it ever renumbers from 1, map by order.
    const byNumber = returned.every(([n]) => needOcr.includes(n));
    returned.forEach(([n, md], i) => {
      const page = byNumber ? n : needOcr[i];
      if (page !== undefined) text.set(page, md);
    });
  }

  const markdown = pages.map((p) => `${pageMarker(p.page)}\n\n${text.get(p.page) ?? ""}`).join("\n\n");
  if (!markdown.replace(/<!-- page: \d+ -->/g, "").trim()) {
    throw new Error(
      needOcr.length && !canOcr
        ? "This PDF is scanned and has no text to read, and OCR is turned off on this server."
        : "No text could be read from this PDF."
    );
  }
  return {
    markdown,
    report: { mode, pages: pages.length, textPages: pages.length - needOcr.length, ocrPages: canOcr ? needOcr : [], skippedPages: canOcr ? [] : needOcr },
  };
}

/** Parse a PDF into markdown with page markers. */
export async function parsePdf(buffer: Buffer, fileName: string): Promise<string> {
  const { markdown, report } = await parsePdfWithReport(buffer, fileName);
  console.log(
    `Parsed ${fileName} (${report.mode}): ${report.pages} pages, ${report.textPages} from the text layer, ` +
      `${report.ocrPages.length} via LlamaParse${report.ocrPages.length ? ` [${pageRanges(report.ocrPages)}]` : ""}` +
      (report.skippedPages.length ? `, ${report.skippedPages.length} scanned page(s) left empty [${pageRanges(report.skippedPages)}]` : "")
  );
  return markdown;
}
