import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { dropSupersededSuggestions } from "./suggestions.js";

/**
 * Chunk storage and search in Postgres (pgvector + full-text search).
 * Prisma can't read or write the halfvec / tsvector columns, so this module uses raw SQL.
 * Every search is scoped to one space and to the active (fully indexed, not superseded)
 * version of each document.
 */

/** Must match the halfvec(N) column and the embedding model's output size. */
export const EMBEDDING_DIMS = 3072;

const INSERT_BATCH = 50;

function toVector(values: number[]): string {
  if (values.length !== EMBEDDING_DIMS) {
    throw new Error(`Embedding has ${values.length} dimensions, expected ${EMBEDDING_DIMS}`);
  }
  return `[${values.join(",")}]`;
}

export interface ChunkInsert {
  pageNumber: number | null;
  heading: string | null;
  content: string;
  metadata: object;
  embedding: number[];
}

export type ActivationResult =
  /** This version is now the one answering questions; older versions were superseded. */
  | { activated: true; supersededVersions: number[] }
  /** A newer version finished first, so this one was superseded immediately. */
  | { activated: false; newerVersion: number };

/**
 * Store a version's chunks and make it the active version of its document, in one transaction:
 *  - its chunks are inserted and it is marked done;
 *  - older finished versions of the same document are superseded and their chunks deleted.
 * Questions therefore see either the old version or the new one, never a mix or a gap.
 *
 * A per-document advisory lock serialises activations, so when v2 and v3 are processed
 * concurrently and v3 finishes first, v2 does not take over when it finishes later.
 */
export async function activateVersion(documentId: string, chunks: ChunkInsert[]): Promise<ActivationResult> {
  const vectors = chunks.map((c) => toVector(c.embedding)); // validate before touching the DB

  return prisma.$transaction(
    async (tx) => {
      const doc = await tx.document.findUniqueOrThrow({
        where: { id: documentId },
        select: { versionGroupId: true, version: true },
      });
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${doc.versionGroupId}))`;

      await tx.chunk.deleteMany({ where: { documentId } });

      const newer = await tx.document.findFirst({
        where: { versionGroupId: doc.versionGroupId, version: { gt: doc.version }, parseStatus: "done" },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      if (newer) {
        await tx.document.update({
          where: { id: documentId },
          data: { parseStatus: "done", parseError: null, supersededAt: new Date() },
        });
        return { activated: false, newerVersion: newer.version };
      }

      for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
        const rows = chunks.slice(i, i + INSERT_BATCH).map(
          (c, j) => Prisma.sql`(
            ${randomUUID()}, ${documentId}, ${c.pageNumber}, ${c.heading}, ${c.content},
            ${JSON.stringify(c.metadata)}::jsonb, ${vectors[i + j]}::halfvec
          )`
        );
        await tx.$executeRaw`
          INSERT INTO "Chunk" ("id", "documentId", "pageNumber", "heading", "content", "metadata", "embedding")
          VALUES ${Prisma.join(rows)}`;
      }

      await tx.document.update({
        where: { id: documentId },
        data: { parseStatus: "done", parseError: null, supersededAt: null },
      });

      const older = await tx.document.findMany({
        where: {
          versionGroupId: doc.versionGroupId,
          version: { lt: doc.version },
          parseStatus: "done",
          supersededAt: null,
        },
        select: { id: true, version: true },
      });
      if (older.length) {
        const ids = older.map((o) => o.id);
        await tx.chunk.deleteMany({ where: { documentId: { in: ids } } });
        await tx.document.updateMany({ where: { id: { in: ids } }, data: { supersededAt: new Date() } });
        await dropSupersededSuggestions(tx, ids);
      }

      return { activated: true, supersededVersions: older.map((o) => o.version) };
    },
    { timeout: 120_000 }
  );
}

export interface ChunkHit {
  id: string;
  documentId: string;
  docName: string;
  pageNumber: number | null;
  heading: string | null;
  content: string;
  score: number;
}

export interface KeywordHit extends ChunkHit {
  /** Share of the question's searchable terms found in this chunk (0..1). */
  coverage: number;
}

/** Number of searchable chunks in a space. */
export function countSearchableChunks(spaceId: string): Promise<number> {
  return prisma.chunk.count({
    where: { document: { spaceId, parseStatus: "done", supersededAt: null } },
  });
}

/**
 * Nearest chunks by cosine similarity, using the HNSW index.
 * The ORDER BY ... LIMIT runs on "Chunk" alone so Postgres can walk the index; iterative scan
 * keeps walking when the space filter rejects candidates, instead of returning too few rows.
 */
export async function vectorSearch(
  spaceId: string,
  queryEmbedding: number[],
  limit = 30
): Promise<ChunkHit[]> {
  const v = toVector(queryEmbedding);

  const [, rows] = await prisma.$transaction([
    prisma.$executeRaw`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`,
    prisma.$queryRaw<(Omit<ChunkHit, "score"> & { distance: number })[]>`
      SELECT h.*, d."name" AS "docName"
      FROM (
        SELECT c."id", c."documentId", c."pageNumber", c."heading", c."content",
               c."embedding" <=> ${v}::halfvec AS distance
        FROM "Chunk" c
        WHERE c."documentId" IN (
          SELECT "id" FROM "Document"
          WHERE "spaceId" = ${spaceId} AND "parseStatus" = 'done' AND "supersededAt" IS NULL
        )
        ORDER BY c."embedding" <=> ${v}::halfvec
        LIMIT ${limit}
      ) h
      JOIN "Document" d ON d."id" = h."documentId"
      ORDER BY h.distance`,
  ]);

  return rows.map(({ distance, ...r }) => ({ ...r, score: 1 - Number(distance) }));
}

/**
 * Full-text search on the generated tsvector column (GIN index), with Postgres' English stemming.
 * Terms are OR-ed so long questions still match; ts_rank_cd rewards chunks matching more terms.
 * `terms` must be plain word tokens (letters/digits only), as produced by tokenize().
 */
export async function keywordSearch(
  spaceId: string,
  terms: string[],
  limit = 30
): Promise<KeywordHit[]> {
  if (terms.length === 0) return [];

  const rows = await prisma.$queryRaw<(Omit<KeywordHit, "score" | "coverage"> & {
    score: number;
    matched: number;
    searchable: number;
  })[]>`
    WITH terms AS (
      SELECT to_tsquery('english', t) AS q
      FROM unnest(${terms}::text[]) AS t
      WHERE numnode(to_tsquery('english', t)) > 0
    ),
    query AS (
      SELECT to_tsquery('english', ${terms.join(" | ")}) AS q, (SELECT count(*) FROM terms) AS searchable
    )
    SELECT c."id", c."documentId", d."name" AS "docName", c."pageNumber", c."heading", c."content",
           ts_rank_cd(c."tsv", query.q) AS score,
           (SELECT count(*) FROM terms WHERE c."tsv" @@ terms.q) AS matched,
           query.searchable
    FROM "Chunk" c
    JOIN "Document" d ON d."id" = c."documentId"
    CROSS JOIN query
    WHERE d."spaceId" = ${spaceId} AND d."parseStatus" = 'done' AND d."supersededAt" IS NULL
      AND c."tsv" @@ query.q
    ORDER BY score DESC
    LIMIT ${limit}`;

  return rows.map(({ matched, searchable, ...r }) => ({
    ...r,
    score: Number(r.score),
    coverage: Number(searchable) > 0 ? Number(matched) / Number(searchable) : 0,
  }));
}
