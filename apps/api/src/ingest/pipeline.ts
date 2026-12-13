import { readFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../lib/prisma.js";
import { embedTexts } from "../lib/embeddings.js";
import { activateVersion } from "../lib/vectorStore.js";
import { generateInsights } from "../lib/insights.js";
import { storeSuggestions } from "../lib/suggestions.js";
import { storeFeeSuggestions } from "../lib/billing/fees.js";
import { chunkMarkdown, parsePdf, tableFacts, type RawChunk } from "../parser/index.js";

/**
 * Ingestion: PDF -> parse (LlamaParse) -> clean -> chunk + key-values -> embed -> store.
 * The only paid calls are the one-time parse and the embedding API; no chat LLM is used here.
 */

const MAX_EMBED_CHARS = 6000; // stay well inside the embedding model's input limit

/**
 * What gets embedded for a chunk: a context line (document, section, page), the chunk text,
 * and table rows rewritten as "key: value" facts, which embed far better than pipe rows.
 */
function embeddingText(docName: string, chunk: RawChunk): string {
  const context = [
    `Document: ${docName}`,
    chunk.heading ? `Section: ${chunk.heading}` : "",
    chunk.pageNumber ? `Page: ${chunk.pageNumber}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
  const facts = tableFacts(chunk);
  const text = [context, chunk.content, facts.length ? `Facts:\n${facts.join("\n")}` : ""]
    .filter(Boolean)
    .join("\n\n");
  return text.slice(0, MAX_EMBED_CHARS);
}

async function setStatus(documentId: string, parseStatus: string, parseError: string | null = null) {
  await prisma.document.update({ where: { id: documentId }, data: { parseStatus, parseError } });
}

/** Chunk + embed already-parsed markdown and replace the document's chunks atomically. */
export async function indexDocument(documentId: string, docName: string, markdown: string) {
  await setStatus(documentId, "chunking");

  const chunks = chunkMarkdown(markdown);
  const { summary } = await prisma.document.findUniqueOrThrow({
    where: { id: documentId },
    select: { summary: true },
  });

  // The summary call runs alongside embedding, so it adds no wait. Once per version: a reindex
  // keeps the existing summary. A failed summary never fails ingestion.
  const [embeddings, insights] = await Promise.all([
    chunks.length ? embedTexts(chunks.map((c) => embeddingText(docName, c)), docName) : [],
    summary || !chunks.length
      ? null
      : generateInsights(docName, chunks).catch((err) => {
          console.warn(`Summary failed for ${docName}:`, err instanceof Error ? err.message : err);
          return null;
        }),
  ]);
  if (insights?.insights) {
    await prisma.document.update({ where: { id: documentId }, data: insights.insights });
  }

  // The new chunks appear and older versions' chunks disappear in one transaction (see vectorStore.ts).
  const result = await activateVersion(
    documentId,
    chunks.map((c, i) => ({
      pageNumber: c.pageNumber,
      heading: c.heading,
      content: c.content,
      metadata: c.metadata,
      embedding: embeddings[i],
    }))
  );

  // Parties and dates go to the matter as suggestions, only for the version now in use.
  if (insights && result.activated) {
    const stored = await storeSuggestions(documentId, chunks, insights).catch((err) => {
      console.warn(`Storing suggestions failed for ${docName}:`, err instanceof Error ? err.message : err);
      return null;
    });
    if (stored && (stored.parties || stored.dates)) {
      console.log(`Suggested ${stored.parties} part(ies) and ${stored.dates} date(s) from ${docName}`);
    }
  }

  // Fee terms and receipts: rules over the chunks, no model call.
  if (result.activated) {
    const billing = await storeFeeSuggestions(documentId, chunks).catch((err) => {
      console.warn(`Storing fee suggestions failed for ${docName}:`, err instanceof Error ? err.message : err);
      return null;
    });
    if (billing && (billing.fees || billing.expenses)) {
      console.log(`Suggested ${billing.fees} fee term(s) and ${billing.expenses} disbursement(s) from ${docName}`);
    }
  }

  const kvCount = chunks.reduce((n, c) => n + c.metadata.kv.length, 0);
  console.log(
    `Indexed ${docName}: ${chunks.length} chunks, ${kvCount} key-value pairs. ` +
      (result.activated
        ? result.supersededVersions.length
          ? `Now active; superseded version(s) ${result.supersededVersions.join(", ")}.`
          : "Now active."
        : `Not activated: newer version ${result.newerVersion} is already active.`)
  );
}

/** Full ingestion of a freshly uploaded file. Never throws; failures are recorded on the document. */
export async function ingestDocument(documentId: string, buffer: Buffer, fileName: string) {
  try {
    await setStatus(documentId, "parsing");
    const markdown = await parsePdf(buffer, fileName);
    await prisma.document.update({ where: { id: documentId }, data: { textContent: markdown } });
    console.log(`Parsed ${fileName}`);

    await indexDocument(documentId, fileName, markdown);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Failed to process ${fileName} (${documentId}):`, message);
    await setStatus(documentId, "failed", message).catch(() => {});
  }
}

/** Re-chunk and re-embed from the stored parse output, without paying to parse again. */
export async function reindexDocument(documentId: string) {
  const doc = await prisma.document.findUniqueOrThrow({
    where: { id: documentId },
    select: { id: true, name: true, textContent: true },
  });
  if (!doc.textContent.trim()) throw new Error(`${doc.name} has no stored parse output`);
  await indexDocument(doc.id, doc.name, doc.textContent);
}

/** Resume documents left mid-pipeline by a server restart. */
export async function retryPendingDocuments() {
  const docs = await prisma.document.findMany({
    where: { parseStatus: { in: ["pending", "parsing", "chunking"] } },
    select: { id: true, name: true, filePath: true, textContent: true },
  });
  if (docs.length === 0) return;
  console.log(`Retrying ${docs.length} pending document(s)...`);

  for (const doc of docs) {
    if (doc.textContent.trim()) {
      // Already parsed: only chunk + embed again.
      await indexDocument(doc.id, doc.name, doc.textContent).catch(async (err) => {
        await setStatus(doc.id, "failed", err instanceof Error ? err.message : String(err)).catch(() => {});
      });
      continue;
    }
    try {
      const buffer = await readFile(path.resolve(process.cwd(), doc.filePath));
      await ingestDocument(doc.id, buffer, doc.name);
    } catch {
      console.error(`Cannot retry ${doc.name}: file not found on disk`);
      await setStatus(doc.id, "failed", "File not found on disk for retry").catch(() => {});
    }
  }
}
