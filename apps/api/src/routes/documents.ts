import { createHash } from "node:crypto";
import { Router, type Request } from "express";
import multer from "multer";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../lib/prisma.js";
import { ingestDocument } from "../ingest/pipeline.js";
import { redactAnswersUsing } from "../lib/citations.js";
import { clearSuggestionsFrom } from "../lib/suggestions.js";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const UPLOAD_ROOT = path.resolve(process.cwd(), "uploads");

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
});

type DocParams = { id: string; docId: string };

export const documentsRouter = Router({ mergeParams: true });

const isActive = (d: { parseStatus: string; supersededAt: Date | null }) =>
  d.parseStatus === "done" && d.supersededAt === null;

/**
 * List documents, one entry per document (not per version).
 * The entry describes the active version; `pending` is a newer version still processing or failed,
 * in which case the active version keeps answering questions.
 */
documentsRouter.get("/", async (req: Request<{ id: string }>, res) => {
  const rows = await prisma.document.findMany({
    where: { spaceId: req.params.id },
    orderBy: { version: "desc" },
    select: {
      id: true,
      name: true,
      parseStatus: true,
      parseError: true,
      createdAt: true,
      version: true,
      versionGroupId: true,
      supersededAt: true,
      summary: true,
      suggestedQuestions: true,
      _count: { select: { chunks: true } },
    },
  });

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = groups.get(row.versionGroupId) ?? [];
    group.push(row);
    groups.set(row.versionGroupId, group);
  }

  const documents = [...groups.values()].map((versions) => {
    const latest = versions[0]; // sorted by version desc
    const active = versions.find(isActive);
    const primary = active ?? latest;
    const pending =
      active && latest.version > active.version && latest.supersededAt === null ? latest : null;
    return {
      id: primary.id,
      groupId: primary.versionGroupId,
      name: primary.name,
      version: primary.version,
      parseStatus: primary.parseStatus,
      parseError: primary.parseError,
      createdAt: latest.createdAt,
      _count: primary._count,
      summary: primary.summary,
      suggestedQuestions: primary.suggestedQuestions,
      versionCount: versions.length,
      pending: pending && {
        id: pending.id,
        name: pending.name,
        version: pending.version,
        parseStatus: pending.parseStatus,
        parseError: pending.parseError,
      },
    };
  });

  documents.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  res.json(documents);
});

/**
 * Upload a document, or a new version of one.
 * New version when: the form has `replaces` (id of any version of the document), or a document
 * with the same file name already exists in the space. An upload identical to the latest version
 * (same sha256) is skipped, so re-uploading a file never pays for parsing twice.
 */
documentsRouter.post("/", upload.single("file"), async (req: Request<{ id: string }>, res) => {
  const spaceId = req.params.id;
  const file = req.file;
  const replaces = typeof req.body?.replaces === "string" ? req.body.replaces : "";

  if (!file) {
    res.status(400).json({ error: "No file uploaded" });
    return;
  }
  // Check the content, not just the name: a renamed file would otherwise fail later, at the parser.
  if (!file.originalname.toLowerCase().endsWith(".pdf") || !file.buffer.subarray(0, 1024).includes("%PDF-")) {
    res.status(400).json({ error: "Only PDF files are supported" });
    return;
  }

  let versionGroupId: string | null = null;
  if (replaces) {
    const target = await prisma.document.findFirst({
      where: { id: replaces, spaceId },
      select: { versionGroupId: true },
    });
    if (!target) {
      res.status(404).json({ error: "Document to replace not found" });
      return;
    }
    versionGroupId = target.versionGroupId;
  } else {
    const sameName = await prisma.document.findFirst({
      where: { spaceId, name: { equals: file.originalname, mode: "insensitive" }, supersededAt: null },
      orderBy: { createdAt: "desc" },
      select: { versionGroupId: true },
    });
    versionGroupId = sameName?.versionGroupId ?? null;
  }

  const contentHash = createHash("sha256").update(file.buffer).digest("hex");
  if (versionGroupId) {
    const latest = await prisma.document.findFirst({
      where: { versionGroupId },
      orderBy: { version: "desc" },
      select: { id: true, name: true, version: true, contentHash: true, parseStatus: true },
    });
    if (latest && latest.contentHash === contentHash && latest.parseStatus !== "failed") {
      res.status(200).json({
        id: latest.id,
        name: latest.name,
        version: latest.version,
        unchanged: true,
      });
      return;
    }
  }

  const uploadDir = path.join(UPLOAD_ROOT, spaceId);
  await mkdir(uploadDir, { recursive: true });

  const safeName = path.basename(file.originalname).replace(/[^\w.\- ]/g, "_");
  const fileName = `${Date.now()}-${safeName}`;
  const filePath = `uploads/${spaceId}/${fileName}`;
  await writeFile(path.join(uploadDir, fileName), file.buffer);

  let document;
  try {
    document = await prisma.$transaction(async (tx) => {
      if (!versionGroupId) {
        return tx.document.create({
          data: { name: file.originalname, filePath, textContent: "", parseStatus: "pending", spaceId, contentHash },
        });
      }
      // Serialise version numbering with activation (same lock key as activateVersion).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${versionGroupId}))`;
      const { _max } = await tx.document.aggregate({ where: { versionGroupId }, _max: { version: true } });
      return tx.document.create({
        data: {
          name: file.originalname,
          filePath,
          textContent: "",
          parseStatus: "pending",
          spaceId,
          contentHash,
          versionGroupId,
          version: (_max.version ?? 0) + 1,
        },
      });
    });
  } catch (err) {
    await unlink(path.resolve(process.cwd(), filePath)).catch(() => {});
    throw err;
  }

  res.status(201).json({
    id: document.id,
    name: document.name,
    version: document.version,
    parseStatus: document.parseStatus,
    createdAt: document.createdAt,
    unchanged: false,
  });

  // Fire-and-forget: parse → chunk → embed in the background (status is polled by the UI).
  // The previous version keeps answering until this one is fully indexed.
  void ingestDocument(document.id, file.buffer, file.originalname);
});

/** Version history of the document that `docId` belongs to, newest first. */
documentsRouter.get("/:docId/versions", async (req: Request<DocParams>, res) => {
  const doc = await prisma.document.findFirst({
    where: { id: req.params.docId, spaceId: req.params.id },
    select: { versionGroupId: true },
  });
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  const versions = await prisma.document.findMany({
    where: { versionGroupId: doc.versionGroupId, spaceId: req.params.id },
    orderBy: { version: "desc" },
    select: {
      id: true,
      name: true,
      version: true,
      parseStatus: true,
      parseError: true,
      createdAt: true,
      supersededAt: true,
    },
  });
  res.json(versions.map((v) => ({ ...v, active: isActive(v) })));
});

// GET single document status
documentsRouter.get("/:docId/status", async (req: Request<DocParams>, res) => {
  const document = await prisma.document.findFirst({
    where: { id: req.params.docId, spaceId: req.params.id },
    select: { id: true, parseStatus: true, parseError: true },
  });
  if (!document) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  res.json(document);
});

// GET chunks for a document (view parsed content)
documentsRouter.get("/:docId/chunks", async (req: Request<DocParams>, res) => {
  const document = await prisma.document.findFirst({
    where: { id: req.params.docId, spaceId: req.params.id },
    select: { id: true },
  });
  if (!document) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  const chunks = await prisma.chunk.findMany({
    where: { documentId: req.params.docId },
    orderBy: [{ pageNumber: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      pageNumber: true,
      heading: true,
      content: true,
      metadata: true,
    },
  });

  res.json(chunks);
});

// GET serve PDF file
documentsRouter.get("/:docId", async (req: Request<DocParams>, res) => {
  const document = await prisma.document.findFirst({
    where: { id: req.params.docId, spaceId: req.params.id },
  });
  if (!document) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  try {
    const buffer = await readFile(path.resolve(process.cwd(), document.filePath));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename*=UTF-8''${encodeURIComponent(document.name)}`
    );
    res.send(buffer);
  } catch {
    res.status(404).json({ error: "File not found on disk" });
  }
});

/**
 * Delete a document: every version, its chunks, its files, and every chat answer that was
 * generated from it (redacted in the same transaction, so no answer outlives its source).
 * LlamaCloud keeps no copy: the parser deletes it there right after parsing.
 */
documentsRouter.delete("/:docId", async (req: Request<DocParams>, res) => {
  const document = await prisma.document.findFirst({
    where: { id: req.params.docId, spaceId: req.params.id },
    select: { versionGroupId: true },
  });
  if (!document) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  const versions = await prisma.document.findMany({
    where: { versionGroupId: document.versionGroupId, spaceId: req.params.id },
    select: { id: true, filePath: true },
  });

  const versionIds = versions.map((v) => v.id);
  // Rows first (chunks cascade), so the document is unsearchable even if a file delete fails.
  const redactedAnswers = await prisma.$transaction(async (tx) => {
    const redacted = await redactAnswersUsing(tx, req.params.id, versionIds);
    await clearSuggestionsFrom(tx, req.params.id, versionIds);
    await tx.document.deleteMany({ where: { id: { in: versionIds } } });
    return redacted;
  });
  await Promise.all(
    versions.map((v) => unlink(path.resolve(process.cwd(), v.filePath)).catch(() => {}))
  );

  res.json({ success: true, deletedVersions: versions.length, redactedAnswers });
});
