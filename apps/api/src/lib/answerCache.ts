import { createHash } from "node:crypto";
import { prisma } from "./prisma.js";
import { REDACTED_ANSWER } from "./citations.js";

/**
 * Repeated questions reuse the saved answer instead of calling the LLM again.
 *
 * The key is the normalized question, the exact passages retrieval selected (chunk ids, in order)
 * and the chat model. Retrieval still runs for every question, so the key changes by itself when
 * a document is added, replaced or deleted (different passages come back), and a cached answer is
 * only ever reused over exactly the text it was written from. Keys include the matter, so nothing
 * crosses matters; within a matter everyone with access sees the same documents.
 *
 * Cached answers are ordinary ChatMessage rows: deleting a document redacts them (and clears the
 * key) like any other answer. Follow-up questions depend on the conversation and are never cached.
 */

/** Bump to invalidate every cached answer (e.g. after changing the prompt). */
const CACHE_VERSION = "v1";
export const ANSWER_CACHE_DAYS = 30;

export function normalizeQuestion(q: string): string {
  return q
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[\s?.!।]+$/u, "")
    .trim();
}

export function answerCacheKey(spaceId: string, question: string, chunkIds: string[], model: string): string {
  return createHash("sha256")
    .update(JSON.stringify([CACHE_VERSION, spaceId, model, normalizeQuestion(question), chunkIds]))
    .digest("hex");
}

export async function findCachedAnswer(spaceId: string, cacheKey: string) {
  return prisma.chatMessage.findFirst({
    where: {
      spaceId,
      cacheKey,
      role: "assistant",
      NOT: { content: REDACTED_ANSWER },
      createdAt: { gte: new Date(Date.now() - ANSWER_CACHE_DAYS * 86_400_000) },
    },
    orderBy: { createdAt: "desc" },
    select: { content: true, citations: true, sourceDocumentIds: true },
  });
}
