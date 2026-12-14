/**
 * Free check of the hybrid parser: for documents already parsed by LlamaParse, read the PDF's own
 * text layer (no external calls) and compare it, page by page, with the stored LlamaParse output.
 *
 *   npm run compare:parse -w apps/api            # every parsed document in the database
 *   npm run compare:parse -w apps/api -- a.pdf   # or PDFs on disk (only shows what would need OCR)
 *
 * "Recall" is the share of LlamaParse's words that the text layer also has: what search would lose.
 * No LlamaParse or Gemini credits are used.
 */
import { readFile as readDisk } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { readFile } from "../lib/storage.js";
import { extractTextLayer, pageRanges, type PageText } from "../parser/textLayer.js";

const words = (s: string) =>
  s
    .replace(/<[^>]+>/g, " ")
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

function recall(reference: string, candidate: string): number | null {
  const ref = words(reference);
  if (ref.length < 5) return null;
  const have = new Map<string, number>();
  for (const w of words(candidate)) have.set(w, (have.get(w) ?? 0) + 1);
  let hit = 0;
  for (const w of ref) {
    const n = have.get(w) ?? 0;
    if (n > 0) {
      hit++;
      have.set(w, n - 1);
    }
  }
  return hit / ref.length;
}

function splitPages(markdown: string): Map<number, string> {
  const out = new Map<number, string>();
  const parts = markdown.split(/<!-- page: (\d+) -->/);
  for (let i = 1; i < parts.length; i += 2) out.set(Number(parts[i]), parts[i + 1] ?? "");
  return out;
}

function summarize(name: string, pages: PageText[], stored?: string) {
  const ocr = pages.filter((p) => p.needsOcr);
  const line = `${name}: ${pages.length} pages, ${pages.length - ocr.length} from text layer, ${ocr.length} to OCR${ocr.length ? ` [${pageRanges(ocr.map((p) => p.page))}] (${[...new Set(ocr.map((p) => p.reason))].join(", ")})` : ""}`;
  console.log(line);
  if (!stored) return { pages: pages.length, ocr: ocr.length, recalls: [] as number[] };
  const ref = splitPages(stored);
  const recalls: number[] = [];
  for (const p of pages) {
    if (p.needsOcr) continue;
    const r = recall(ref.get(p.page) ?? "", p.text);
    if (r === null) continue;
    recalls.push(r);
    if (r < 0.9) console.log(`   page ${p.page}: recall ${(r * 100).toFixed(0)}%`);
  }
  if (recalls.length) console.log(`   text-layer recall vs LlamaParse: avg ${((recalls.reduce((a, b) => a + b, 0) / recalls.length) * 100).toFixed(1)}%, min ${(Math.min(...recalls) * 100).toFixed(0)}%`);
  return { pages: pages.length, ocr: ocr.length, recalls };
}

const files = process.argv.slice(2);
let totalPages = 0;
let totalOcr = 0;
const all: number[] = [];

if (files.length) {
  for (const f of files) {
    const r = summarize(path.basename(f), await extractTextLayer(await readDisk(f)));
    totalPages += r.pages;
    totalOcr += r.ocr;
  }
} else {
  const prisma = new PrismaClient();
  const docs = await prisma.document.findMany({ where: { parseStatus: "done" }, select: { name: true, filePath: true, textContent: true } });
  for (const d of docs) {
    const buf = await readFile(d.filePath).catch(() => null);
    if (!buf) {
      console.log(`${d.name}: file not found (${d.filePath}), skipped`);
      continue;
    }
    const r = summarize(d.name, await extractTextLayer(buf), d.textContent);
    totalPages += r.pages;
    totalOcr += r.ocr;
    all.push(...r.recalls);
  }
  await prisma.$disconnect();
}

console.log(
  `\nTotal: ${totalPages} pages, ${totalOcr} would go to LlamaParse (${totalPages ? ((totalOcr / totalPages) * 100).toFixed(0) : 0}%), ` +
    `${totalPages - totalOcr} read free` +
    (all.length ? `; average recall ${((all.reduce((a, b) => a + b, 0) / all.length) * 100).toFixed(1)}%` : "")
);
