import { createHash } from "node:crypto";
import { Router, type Request } from "express";
import multer from "multer";
import path from "node:path";
import { issueSignedToken, parseStoreIdFromDelegationToken, presignUrl } from "@vercel/blob";
import { handleUpload, handleUploadPresigned, type HandleUploadBody, type HandleUploadPresignedBody } from "@vercel/blob/client";
import { prisma } from "../lib/prisma.js";
import { blobAuth, deleteFiles, newKey, putFile, readFile, spacePrefix, usesBlob } from "../lib/storage.js";
import { runInBackground } from "../lib/background.js";
import { ingestDocument } from "../ingest/pipeline.js";
import { redactAnswersUsing } from "../lib/citations.js";
import { clearSuggestionsFrom } from "../lib/suggestions.js";
import { ensureSummary } from "../lib/lazyInsights.js";
import { buildPaperBook } from "../lib/paperBook.js";
import { sendPdf } from "../lib/pdfStream.js";
import { ValidationError } from "../lib/validate.js";
import { redactDraftsUsing } from "../lib/drafts.js";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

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
/**
 * Client uploads (Vercel Blob): the browser sends the PDF straight to private Blob storage, which
 * avoids the 4.5 MB request limit of serverless functions. This route only signs a token for one
 * PDF under this matter's folder; the client then registers it with POST / { blobPath, name }.
 */
/**
 * Lets the browser upload a PDF straight to private Blob storage, into this matter's folder only.
 *   - "token" auth: a client token signed with BLOB_READ_WRITE_TOKEN (upload()).
 *   - "oidc" auth (store connected to the project, no token): a presigned PUT URL (uploadPresigned()).
 * The browser then registers the file with POST / { blobPath }; no completion callback is used.
 */
documentsRouter.post("/upload-token", async (req: Request<{ id: string }>, res) => {
  const auth = blobAuth();
  const body = req.body as (HandleUploadBody | HandleUploadPresignedBody) | undefined;
  const expected = auth === "oidc" ? "blob.generate-presigned-url" : "blob.generate-client-token";
  if (!auth || body?.type !== expected) {
    res.status(400).json({ error: "Client uploads are not enabled" });
    return;
  }
  const prefix = spacePrefix(req.params.id);
  const checkPath = (pathname: string) => {
    if (!pathname.startsWith(prefix) || pathname.includes("..")) throw new Error("Invalid upload path");
  };
  const limits = { allowedContentTypes: ["application/pdf"], maximumSizeInBytes: MAX_UPLOAD_BYTES };
  try {
    if (auth === "oidc") {
      const result = await handleUploadPresigned({
        body: body as HandleUploadPresignedBody,
        request: req,
        // Only used to verify completion callbacks, which this route never accepts (type check above).
        webhookPublicKey: process.env.BLOB_WEBHOOK_PUBLIC_KEY || "unused",
        getSignedToken: async (pathname) => {
          checkPath(pathname);
          const token = await issueSignedToken({
            pathname,
            operations: ["put"],
            validUntil: Date.now() + 10 * 60 * 1000,
            ...limits,
          });
          return { token, urlOptions: { ...limits, addRandomSuffix: true } };
        },
      });
      res.json(result);
      return;
    }
    const result = await handleUpload({
      body: body as HandleUploadBody,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        checkPath(pathname);
        return { ...limits, addRandomSuffix: true };
      },
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Could not start the upload" });
  }
});

/**
 * Mobile uploads: the server picks the file's key in this matter's folder and presigns one PUT of
 * a PDF to it, so the app only sends the bytes (no Blob SDK on the phone). The headers are the
 * ones @vercel/blob's own PUT sends (API version 13). Then the app registers it with POST / { blobPath }.
 * Without Blob (local, Docker) the app posts multipart to POST / instead.
 */
documentsRouter.post("/upload-url", async (req: Request<{ id: string }>, res) => {
  if (!usesBlob()) {
    res.json({ mode: "direct" });
    return;
  }
  const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim() : "document.pdf";
  const blobPath = newKey(req.params.id, name);
  const limits = { allowedContentTypes: ["application/pdf"], maximumSizeInBytes: MAX_UPLOAD_BYTES };
  try {
    const token = await issueSignedToken({
      pathname: blobPath,
      operations: ["put"],
      validUntil: Date.now() + 10 * 60 * 1000,
      ...limits,
    });
    const { presignedUrl } = await presignUrl(token, { operation: "put", access: "private", pathname: blobPath, ...limits, addRandomSuffix: false, allowOverwrite: false });
    res.json({
      mode: "blob",
      blobPath,
      url: presignedUrl,
      method: "PUT",
      headers: {
        "x-vercel-blob-access": "private",
        "x-content-type": "application/pdf",
        "x-api-version": "13",
        "x-vercel-blob-store-id": parseStoreIdFromDelegationToken(token.delegationToken),
      },
    });
  } catch (err) {
    console.error("Could not presign a mobile upload:", err);
    res.status(502).json({ error: "Could not start the upload" });
  }
});

/** The upload as bytes: a multipart file (direct), or a file already in Blob under this matter. */
async function incomingFile(req: Request<{ id: string }>): Promise<{ name: string; buffer: Buffer; key: string | null } | { error: string; status: number }> {
  if (req.file) return { name: req.file.originalname, buffer: req.file.buffer, key: null };
  const blobPath = req.body?.blobPath;
  if (typeof blobPath !== "string") return { error: "No file uploaded", status: 400 };
  // Only a file in this matter's own folder: a path from another matter is "not found".
  if (!usesBlob() || !blobPath.startsWith(spacePrefix(req.params.id)) || blobPath.includes("..")) {
    return { error: "Upload not found", status: 404 };
  }
  const buffer = await readFile(blobPath);
  if (!buffer) return { error: "Upload not found", status: 404 };
  const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim().slice(0, 255) : path.basename(blobPath);
  return { name, buffer, key: blobPath };
}

documentsRouter.post("/", upload.single("file"), async (req: Request<{ id: string }>, res) => {
  const spaceId = req.params.id;
  const replaces = typeof req.body?.replaces === "string" ? req.body.replaces : "";
  const incoming = await incomingFile(req);
  if ("error" in incoming) {
    res.status(incoming.status).json({ error: incoming.error });
    return;
  }
  const file = { originalname: incoming.name, buffer: incoming.buffer };
  // A client upload that ends up not being kept (invalid, unchanged) is removed from storage.
  const discard = () => (incoming.key ? deleteFiles([incoming.key]).catch(() => {}) : Promise.resolve());

  // Check the content, not just the name: a renamed file would otherwise fail later, at the parser.
  if (!file.originalname.toLowerCase().endsWith(".pdf") || !file.buffer.subarray(0, 1024).includes("%PDF-")) {
    await discard();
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
      await discard();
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
      await discard();
      res.status(200).json({
        id: latest.id,
        name: latest.name,
        version: latest.version,
        unchanged: true,
      });
      return;
    }
  }

  const filePath = incoming.key ?? newKey(spaceId, file.originalname);
  if (!incoming.key) await putFile(filePath, file.buffer);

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
    await deleteFiles([filePath]).catch(() => {});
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

  // Parse → chunk → embed after the response (status is polled by the UI). On Vercel this keeps
  // the function alive until it finishes (waitUntil); see lib/background.ts.
  // The previous version keeps answering until this one is fully indexed.
  runInBackground(ingestDocument(document.id, file.buffer, file.originalname));
});

/** Version history of the document that `docId` belongs to, newest first. */
/**
 * A paper book: the chosen documents in order, with an index, continuous page numbers and
 * annexure labels. GET so phones and browsers can download it like any PDF:
 *   ?items=[{"id":"…","label":"Annexure P-1"},…]&title=Paper Book&start=1
 * Built on request and streamed, never stored.
 */
documentsRouter.get("/paper-book.pdf", async (req: Request<{ id: string }>, res) => {
  let items: { id: string; label: string | null }[];
  try {
    const raw = JSON.parse(String(req.query.items ?? "[]")) as unknown;
    if (!Array.isArray(raw) || !raw.length || raw.length > 100) throw new Error();
    items = raw.map((x) => {
      const o = x as { id?: unknown; label?: unknown };
      if (typeof o.id !== "string") throw new Error();
      return { id: o.id, label: typeof o.label === "string" && o.label.trim() ? o.label.trim().slice(0, 40) : null };
    });
  } catch {
    res.status(400).json({ error: "items must be a list of 1 to 100 documents" });
    return;
  }
  const start = Math.max(1, Math.min(9999, Number.parseInt(String(req.query.start ?? "1"), 10) || 1));
  const title = String(req.query.title ?? "").trim().slice(0, 80) || "Paper Book";

  const [space, docs] = await Promise.all([
    prisma.space.findUniqueOrThrow({ where: { id: req.params.id }, select: { name: true, caseNumber: true, court: true } }),
    prisma.document.findMany({ where: { spaceId: req.params.id, id: { in: items.map((i) => i.id) } }, select: { id: true, name: true, filePath: true } }),
  ]);
  const byId = new Map(docs.map((d) => [d.id, d]));
  if (items.some((i) => !byId.has(i.id))) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  const loaded = [];
  for (const i of items) {
    const d = byId.get(i.id)!;
    const bytes = await readFile(d.filePath);
    if (!bytes) {
      res.status(404).json({ error: `${d.name}: file not found` });
      return;
    }
    loaded.push({ name: d.name, label: i.label, bytes });
  }
  try {
    const pdf = await buildPaperBook({
      title,
      lines: [space.court, space.caseNumber && `Case No. ${space.caseNumber}`, space.name].filter((x): x is string => !!x),
      items: loaded,
      startPage: start,
    });
    sendPdf(res, pdf, `${title} - ${space.name}.pdf`);
  } catch (err) {
    if (err instanceof ValidationError) res.status(400).json({ error: err.message });
    else throw err;
  }
});

/**
 * The document's short summary, written the first time anyone opens it and saved on that version.
 * "generating" means another request is writing it: ask again in a few seconds.
 */
documentsRouter.get("/:docId/summary", async (req: Request<DocParams>, res) => {
  const state = await ensureSummary(req.params.id, req.params.docId);
  if (!state) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  res.json(state);
});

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

  const buffer = await readFile(document.filePath);
  if (!buffer) {
    res.status(404).json({ error: "File not found" });
    return;
  }
  sendPdf(res, buffer, document.name);
});

/**
 * Delete a document: every version, its chunks, its files, and every chat answer that was
 * generated from it (redacted in the same transaction, so no answer outlives its source), and
 * every draft that drew on it or attaches it.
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
    await redactDraftsUsing(tx, req.params.id, versionIds);
    await clearSuggestionsFrom(tx, req.params.id, versionIds);
    await tx.document.deleteMany({ where: { id: { in: versionIds } } });
    return redacted;
  });
  await deleteFiles(versions.map((v) => v.filePath)).catch((err) =>
    console.error("Could not delete stored files:", err instanceof Error ? err.message : err)
  );

  res.json({ success: true, deletedVersions: versions.length, redactedAnswers });
});
