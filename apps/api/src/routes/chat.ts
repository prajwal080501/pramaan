import { Router, type Request } from "express";
import { prisma } from "../lib/prisma.js";
import { CHAT_MODEL, buildPrompt, streamChat, validateCitations, type SourceChunk } from "../lib/gemini.js";
import { answerCacheKey, findCachedAnswer } from "../lib/answerCache.js";
import {
  hybridSearch,
  reciprocalRankFusion,
  passesConfidenceGate,
  selectContext,
} from "../lib/retrieval.js";
import { countSearchableChunks } from "../lib/vectorStore.js";
import { parseStoredCitations, REDACTED_ANSWER, type StoredCitation } from "../lib/citations.js";

/**
 * Follow-ups like "and the bonus?" don't search well alone. Instead of an LLM rewrite,
 * a short question that reads like a follow-up (starts with "and"/"what about", or leans on
 * "it"/"that"/"they"...) is searched together with the previous user question.
 * Standalone short questions ("how do I bake bread") are searched alone, so off-topic ones
 * still stop at the confidence gate without an LLM call.
 */
const FOLLOW_UP_MAX_WORDS = 8;
const FOLLOW_UP_START = /^(and|or|but|also|then|so|what about|how about|same for)\b/i;
const FOLLOW_UP_REFERENCE = /\b(it|its|that|this|those|these|they|them|their|he|she|his|her|there|same|above|previous)\b/i;

function searchQueryFor(message: string, history: { role: string; content: string }[]): string {
  const previous = [...history].reverse().find((m) => m.role === "user");
  if (!previous) return message;
  const words = message.split(/\s+/).filter(Boolean).length;
  const looksLikeFollowUp =
    words <= FOLLOW_UP_MAX_WORDS && (FOLLOW_UP_START.test(message) || FOLLOW_UP_REFERENCE.test(message));
  return looksLikeFollowUp ? `${previous.content}\n${message}` : message;
}

export const chatRouter = Router({ mergeParams: true });

type SourceStatus = "current" | "outdated" | "deleted";

/**
 * Decide, at read time, whether each citation still points at the version in use.
 * Computed on every load rather than stored, so it stays right when a document is
 * replaced or deleted after the answer was given.
 */
async function annotateCitations(spaceId: string, citationLists: StoredCitation[][]) {
  const documentIds = [...new Set(citationLists.flat().map((c) => c.documentId))];
  const docs = documentIds.length
    ? await prisma.document.findMany({
        where: { id: { in: documentIds }, spaceId },
        select: { id: true, version: true, versionGroupId: true, supersededAt: true },
      })
    : [];
  const docById = new Map(docs.map((d) => [d.id, d]));

  const replacedGroups = [...new Set(docs.filter((d) => d.supersededAt).map((d) => d.versionGroupId))];
  const activeVersions = replacedGroups.length
    ? await prisma.document.findMany({
        where: { versionGroupId: { in: replacedGroups }, parseStatus: "done", supersededAt: null },
        select: { versionGroupId: true, version: true },
      })
    : [];
  const activeByGroup = new Map(activeVersions.map((d) => [d.versionGroupId, d.version]));

  return citationLists.map((citations) =>
    citations.map((c) => {
      const doc = docById.get(c.documentId);
      const status: SourceStatus = !doc ? "deleted" : doc.supersededAt ? "outdated" : "current";
      return {
        ...c,
        status,
        version: doc?.version ?? null,
        currentVersion: doc ? (activeByGroup.get(doc.versionGroupId) ?? null) : null,
      };
    })
  );
}

// GET /chat — message history; each citation says whether its source is still the version in use
chatRouter.get("/", async (req: Request<{ id: string }>, res) => {
  const messages = await prisma.chatMessage.findMany({
    where: { spaceId: req.params.id, userId: req.ctx!.userId },
    orderBy: { createdAt: "asc" },
    select: { id: true, role: true, content: true, citations: true, createdAt: true },
  });

  const annotated = await annotateCitations(
    req.params.id,
    messages.map((m) => parseStoredCitations(m.citations))
  );

  res.json(
    messages.map((m, i) => ({
      ...m,
      citations: annotated[i],
      sourcesChanged: annotated[i].some((c) => c.status !== "current"),
      redacted: m.content === REDACTED_ANSWER,
    }))
  );
});

// POST /chat — retrieval without LLM calls, then one streamed LLM answer
chatRouter.post("/", async (req: Request<{ id: string }>, res) => {
  const spaceId = req.params.id;
  // Each person has their own thread in a matter.
  const userId = req.ctx!.userId;
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message) {
    res.status(400).json({ error: "Message is required" });
    return;
  }

  // Save user message
  await prisma.chatMessage.create({ data: { role: "user", content: message, spaceId, userId } });

  // Set up SSE
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    // Fetch conversation history
    // Latest 20 messages, oldest first (the last one is the message just saved).
    const history = (
      await prisma.chatMessage.findMany({
        where: { spaceId, userId },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { role: true, content: true },
      })
    ).reverse();

    const priorHistory = history.slice(0, -1); // exclude the just-saved user message
    const searchQuery = searchQueryFor(message, priorHistory);

    // Search happens in Postgres; chunks are never loaded wholesale into memory.
    if ((await countSearchableChunks(spaceId)) === 0) {
      const noDocsMsg = "No documents have been uploaded and processed yet. Please upload a document first.";
      sendEvent("token", { text: noDocsMsg });
      const saved = await prisma.chatMessage.create({
        data: { role: "assistant", content: noDocsMsg, spaceId, userId },
      });
      sendEvent("done", { id: saved.id, citations: [] });
      res.end();
      return;
    }

    // Hybrid retrieval: embeddings + BM25 keywords (no LLM)
    const results = await hybridSearch(spaceId, searchQuery);

    // Confidence gate: if nothing relevant was found, answer "not found" without calling the LLM
    if (!passesConfidenceGate(results)) {
      const notFoundMsg =
        "I couldn't find this in your documents. Try rephrasing, or check that the right document is uploaded.";
      sendEvent("token", { text: notFoundMsg });
      const saved = await prisma.chatMessage.create({
        data: { role: "assistant", content: notFoundMsg, spaceId, userId },
      });
      sendEvent("done", { id: saved.id, citations: [] });
      res.end();
      return;
    }

    // Fuse the two rankings and keep the best chunks that fit the context budget
    const selected = selectContext(reciprocalRankFusion(results.semantic, results.keyword));
    const sources: SourceChunk[] = selected.map((hit, i) => ({
      id: `S${i + 1}`,
      chunkId: hit.id,
      documentId: hit.documentId,
      docName: hit.docName,
      page: hit.pageNumber,
      heading: hit.heading,
      content: hit.content,
      score: hit.score,
    }));

    // Send sources metadata to client
    sendEvent("sources", sources.map((s) => ({
      id: s.id,
      chunkId: s.chunkId,
      documentId: s.documentId,
      docName: s.docName,
      page: s.page,
    })));

    // Answer cache: a standalone question over exactly these passages was answered before, so
    // reuse that answer (no LLM call). `fresh: true` asks for a new one.
    const cacheable = searchQuery === message && req.body?.fresh !== true;
    const cacheKey = cacheable ? answerCacheKey(spaceId, message, sources.map((s) => s.chunkId), CHAT_MODEL) : null;
    const cached = cacheKey ? await findCachedAnswer(spaceId, cacheKey) : null;
    if (cached) {
      for (const piece of cached.content.match(/[\s\S]{1,120}/g) ?? []) sendEvent("token", { text: piece });
      const citations = parseStoredCitations(cached.citations);
      const saved = await prisma.chatMessage.create({
        data: {
          role: "assistant",
          content: cached.content,
          citations: JSON.stringify(citations),
          sourceDocumentIds: cached.sourceDocumentIds,
          cacheKey,
          spaceId,
          userId,
        },
      });
      console.log(`Answer cache hit in space ${spaceId}`);
      sendEvent("done", { id: saved.id, citations, cached: true });
      res.end();
      return;
    }

    // Build prompt — the original question; the LLM resolves follow-ups from the history
    const prompt = buildPrompt(message, sources, priorHistory);

    // The one LLM call: stream the answer via SSE
    const validIds = new Set(sources.map((s) => s.id));
    let fullText = "";

    for await (const chunk of streamChat(prompt)) {
      fullText += chunk;
      sendEvent("token", { text: chunk });
    }

    // Step 9: Validate citations
    const { cleanedText, citedIds } = validateCitations(fullText, validIds);

    // Build citations array for storage
    const citations = citedIds.map((id) => {
      const src = sources.find((s) => s.id === id)!;
      return {
        sourceId: src.id,
        chunkId: src.chunkId,
        documentId: src.documentId,
        docName: src.docName,
        page: src.page,
        snippet: src.content.slice(0, 200),
      };
    });

    // Step 10: Save message with citations
    const saved = await prisma.chatMessage.create({
      data: {
        role: "assistant",
        content: cleanedText,
        citations: JSON.stringify(citations),
        sourceDocumentIds: [...new Set(sources.map((s) => s.documentId))],
        cacheKey,
        spaceId,
        userId,
      },
    });

    sendEvent("done", { id: saved.id, citations });
    res.end();
  } catch (err) {
    console.error("Chat pipeline error:", err);
    sendEvent("error", { message: "An error occurred while generating a response." });
    res.end();
  }
});
