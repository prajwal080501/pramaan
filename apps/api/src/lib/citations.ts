import type { Prisma } from "@prisma/client";

export interface StoredCitation {
  sourceId: string;
  chunkId: string;
  documentId: string;
  docName: string;
  page: number | null;
  snippet: string;
}

/** Citations were stored as a JSON string inside the Json column; accept both shapes. */
export function parseStoredCitations(raw: unknown): StoredCitation[] {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export const REDACTED_ANSWER =
  "This answer was removed because a document it was based on has been deleted.";

/**
 * Redact every answer in a space that may contain text from the given document versions:
 * answers whose prompt included them (sourceDocumentIds) or that cite them (older messages
 * predate sourceDocumentIds). Run inside the same transaction that deletes the documents.
 */
export async function redactAnswersUsing(
  tx: Prisma.TransactionClient,
  spaceId: string,
  documentIds: string[]
): Promise<number> {
  if (documentIds.length === 0) return 0;
  const ids = new Set(documentIds);

  const candidates = await tx.chatMessage.findMany({
    where: { spaceId, role: "assistant", NOT: { content: REDACTED_ANSWER } },
    select: { id: true, citations: true, sourceDocumentIds: true },
  });
  const affected = candidates
    .filter(
      (m) =>
        m.sourceDocumentIds.some((id) => ids.has(id)) ||
        parseStoredCitations(m.citations).some((c) => ids.has(c.documentId))
    )
    .map((m) => m.id);

  if (affected.length) {
    await tx.chatMessage.updateMany({
      where: { id: { in: affected } },
      data: { content: REDACTED_ANSWER, citations: "[]", sourceDocumentIds: [], cacheKey: null },
    });
  }
  return affected.length;
}
