import { prisma } from "./prisma.js";
import { generateInsights } from "./insights.js";
import { storeSuggestions } from "./suggestions.js";
import { chunkMarkdown, type ChunkMetadata, type RawChunk } from "../parser/index.js";

/** The version's indexed chunks (as at ingestion); older versions have none, so re-chunk their stored text. */
async function chunksFor(documentId: string, textContent: string): Promise<RawChunk[]> {
  const rows = await prisma.chunk.findMany({
    where: { documentId },
    orderBy: [{ pageNumber: "asc" }, { id: "asc" }],
    select: { pageNumber: true, heading: true, content: true, metadata: true },
  });
  if (rows.length) return rows.map((r) => ({ ...r, metadata: (r.metadata ?? { kind: "text", kv: [] }) as unknown as ChunkMetadata }));
  return textContent.trim() ? chunkMarkdown(textContent) : [];
}

/**
 * The summary (with suggested questions, parties and dates) is made the first time someone opens
 * a document, then saved on that version and shown from the database ever after. One call per
 * version at most: the call is claimed with a conditional update, so two people opening the same
 * document at once don't both pay; a claim older than CLAIM_MS (a crashed or timed-out call) can be
 * taken again. Parties and dates become matter suggestions only for the version in use.
 */

const CLAIM_MS = 3 * 60_000;

export type SummaryState =
  | { status: "ready"; summary: string; suggestedQuestions: string[] }
  | { status: "generating" }
  | { status: "unavailable"; reason: string };

export async function ensureSummary(spaceId: string, documentId: string): Promise<SummaryState | null> {
  const doc = await prisma.document.findFirst({
    where: { id: documentId, spaceId },
    select: { name: true, summary: true, suggestedQuestions: true, parseStatus: true, textContent: true },
  });
  if (!doc) return null;
  if (doc.summary) return { status: "ready", summary: doc.summary, suggestedQuestions: doc.suggestedQuestions };
  if (doc.parseStatus !== "done") return { status: "unavailable", reason: "The document is still being processed." };
  const chunks = await chunksFor(documentId, doc.textContent);
  if (!chunks.length) return { status: "unavailable", reason: "No text could be read from this document." };

  const now = new Date();
  const { count } = await prisma.document.updateMany({
    where: { id: documentId, spaceId, summary: null, OR: [{ insightsAt: null }, { insightsAt: { lt: new Date(now.getTime() - CLAIM_MS) } }] },
    data: { insightsAt: now },
  });
  if (!count) return { status: "generating" };

  try {
    const result = await generateInsights(doc.name, chunks);
    if (!result?.insights) return { status: "unavailable", reason: "A summary couldn't be written for this document." };
    // Only if it still exists and nobody saved one meanwhile (deleted documents stay deleted).
    const saved = await prisma.document.updateMany({ where: { id: documentId, summary: null }, data: result.insights });
    if (!saved.count) {
      const now = await prisma.document.findUnique({ where: { id: documentId }, select: { summary: true, suggestedQuestions: true } });
      return now?.summary ? { status: "ready", summary: now.summary, suggestedQuestions: now.suggestedQuestions } : null;
    }
    const active = await prisma.document.count({ where: { id: documentId, parseStatus: "done", supersededAt: null } });
    if (active) {
      const stored = await storeSuggestions(documentId, chunks, result).catch((err) => {
        console.warn(`Storing suggestions failed for ${doc.name}:`, err instanceof Error ? err.message : err);
        return null;
      });
      if (stored && (stored.parties || stored.dates)) console.log(`Suggested ${stored.parties} part(ies) and ${stored.dates} date(s) from ${doc.name}`);
    }
    console.log(`Summarized ${doc.name} on first open`);
    return { status: "ready", ...result.insights };
  } catch (err) {
    console.warn(`Summary failed for ${doc.name}:`, err instanceof Error ? err.message : err);
    return { status: "unavailable", reason: "A summary couldn't be written right now. Try again in a few minutes." };
  }
}
