import { Router, type Request } from "express";
import multer from "multer";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { ForbiddenError, ctx, requirePermission } from "../lib/access.js";
import { ConflictError, NotFoundError, ValidationError } from "../lib/validate.js";
import { deleteFiles, putFile, readFile } from "../lib/storage.js";
import { hit } from "../lib/rateLimit.js";
import {
  ALLOWED_EXTENSIONS, MAX_ATTACHMENTS, MAX_FILE_BYTES, attachmentsOf, defaultRecipient, draftFields, draftFileKey, draftInclude,
  draftOut, draftsVisibleWhere, fileKeysOf, fileTypeFor, findDraft, keepAttachmentsIn, sendDraft, withAttachments, type Attachment,
} from "../lib/drafts.js";
import { handle } from "./clients.js";

/**
 * /api/drafts: the user's drafts (written in the app or by their AI assistant) and drafts others
 * shared in matters the user can see. Teammates may read and edit a shared draft; sending,
 * deleting and sharing are the author's. Sending is always the author's explicit POST …/send.
 * See lib/drafts.ts.
 */

export const draftsRouter = Router();
draftsRouter.use(requireAuth, requirePermission("matters.view"));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
const SENDS_PER_HOUR = { limit: 30, windowSeconds: 3600 };
const ids = (v: unknown, label: string) => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > MAX_ATTACHMENTS || v.some((x) => typeof x !== "string")) throw new ValidationError(`${label} must be a list of ids`);
  return v as string[];
};
const asJson = (list: Attachment[]) => list as unknown as Prisma.InputJsonValue;

/** List: ?status=draft|sent, ?origin=ai|user, ?who=mine|shared, ?q= (title, subject, recipient), ?spaceId=. */
draftsRouter.get(
  "/",
  handle(async (req, res) => {
    const c = ctx(req);
    const q = req.query as Record<string, string | undefined>;
    const status = q.status === "sent" ? "sent" : "draft";
    const text = q.q?.trim().slice(0, 100);
    const where: Prisma.DraftWhereInput = {
      AND: [
        draftsVisibleWhere(c),
        status === "sent" ? { status: "sent" } : { status: { in: ["draft", "sending"] } },
        q.origin === "ai" || q.origin === "user" ? { origin: q.origin } : {},
        q.spaceId ? { spaceId: q.spaceId } : {},
        q.who === "mine" ? { authorId: c.userId } : q.who === "shared" ? { authorId: { not: c.userId } } : {},
        text
          ? {
              OR: [
                { title: { contains: text, mode: "insensitive" } },
                { subject: { contains: text, mode: "insensitive" } },
                { to: { has: text.toLowerCase() } },
                { space: { name: { contains: text, mode: "insensitive" } } },
                { client: { name: { contains: text, mode: "insensitive" } } },
              ],
            }
          : {},
      ],
    };
    const [rows, counts] = await Promise.all([
      prisma.draft.findMany({ where, orderBy: { updatedAt: "desc" }, take: 200, include: draftInclude }),
      prisma.draft.groupBy({ by: ["status"], where: { AND: [draftsVisibleWhere(c), q.spaceId ? { spaceId: q.spaceId } : {}] }, _count: true }),
    ]);
    const count = (s: string) => counts.find((x) => x.status === s)?._count ?? 0;
    res.json({
      drafts: rows.map(({ body, attachments, firmId: _f, authorId, grantId: _g, sourceDocumentIds: _s, author, ...d }) => ({
        ...d,
        mine: authorId === c.userId,
        author: { id: author.id, name: author.name || author.email },
        excerpt: body.replace(/\s+/g, " ").trim().slice(0, 180),
        attachmentCount: attachmentsOf({ attachments }).length,
      })),
      counts: { drafts: count("draft") + count("sending"), sent: count("sent") },
    });
  })
);

/** How many drafts an assistant wrote that the author hasn't opened yet (the tab's badge). */
draftsRouter.get(
  "/unseen",
  handle(async (req, res) => {
    const c = ctx(req);
    const count = await prisma.draft.count({ where: { ...draftsVisibleWhere(c), authorId: c.userId, origin: "ai", seenAt: null, status: "draft" } });
    res.json({ count });
  })
);

draftsRouter.post(
  "/",
  handle(async (req, res) => {
    const c = ctx(req);
    const b = req.body ?? {};
    const data = await draftFields(c, b, true);
    const kind = (data.kind as string | undefined) ?? "email";
    if (kind === "email" && b.to === undefined) data.to = await defaultRecipient(data.clientId as string | null);
    if (!data.spaceId) data.shared = false;
    const attachments = await withAttachments(c, { spaceId: (data.spaceId as string | null) ?? null, attachments: [] }, {
      documentIds: ids(b.documentIds, "documentIds"),
      invoiceIds: ids(b.invoiceIds, "invoiceIds"),
    });
    const d = await prisma.draft.create({
      data: { ...(data as Prisma.DraftUncheckedCreateInput), firmId: c.firmId, authorId: c.userId, origin: "user", kind, attachments: asJson(attachments) },
      include: draftInclude,
    });
    res.status(201).json(await draftOut(d, c.userId));
  })
);

draftsRouter.get(
  "/:id",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const d = await findDraft(c, req.params.id);
    // "New" is for the author: a teammate opening a shared draft doesn't clear it.
    if (!d.seenAt && d.authorId === c.userId) await prisma.draft.updateMany({ where: { id: d.id, seenAt: null }, data: { seenAt: new Date() } });
    res.json(await draftOut(await prisma.draft.findUniqueOrThrow({ where: { id: d.id }, include: draftInclude }), c.userId));
  })
);

/**
 * Edit fields, add attachments (documentIds, invoiceIds) or remove them (removeAttachmentIds).
 * The author or, for a shared draft, anyone who can see it; only the author changes `shared`.
 */
draftsRouter.patch(
  "/:id",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const b = req.body ?? {};
    const d = await findDraft(c, req.params.id);
    if (d.status !== "draft") throw new ConflictError("A sent draft can't be changed.");
    if (b.shared !== undefined && d.authorId !== c.userId) throw new ForbiddenError("Only the person who wrote this draft can change who sees it.");
    const data = await draftFields(c, b, false);
    const remove = new Set(ids(b.removeAttachmentIds, "removeAttachmentIds") ?? []);
    const spaceId = data.spaceId !== undefined ? (data.spaceId as string | null) : d.spaceId;
    // A draft without a matter is always private; moving a teammate's draft out of the matter would hide it from its author's team.
    if (!spaceId) data.shared = false;
    if (data.spaceId !== undefined && data.spaceId !== d.spaceId && d.authorId !== c.userId) {
      throw new ForbiddenError("Only the person who wrote this draft can move it to another matter.");
    }
    let list = attachmentsOf(d).filter((a) => !remove.has(a.id));
    const gone = attachmentsOf(d).filter((a) => remove.has(a.id));
    if (data.spaceId !== undefined) list = await keepAttachmentsIn(spaceId, list);
    list = await withAttachments(c, { spaceId, attachments: asJson(list) as Prisma.JsonValue }, {
      documentIds: ids(b.documentIds, "documentIds"),
      invoiceIds: ids(b.invoiceIds, "invoiceIds"),
    });
    const updated = await prisma.draft.updateMany({
      where: { id: d.id, status: "draft", updatedAt: d.updatedAt },
      data: { ...(data as Prisma.DraftUncheckedUpdateManyInput), attachments: asJson(list) },
    });
    if (!updated.count) throw new ConflictError("This draft changed in the meantime. Reload it and try again.");
    await deleteFiles(fileKeysOf([{ attachments: asJson(gone) as Prisma.JsonValue }])).catch(() => {});
    res.json(await draftOut(await prisma.draft.findUniqueOrThrow({ where: { id: d.id }, include: draftInclude }), c.userId));
  })
);

draftsRouter.delete(
  "/:id",
  handle<{ id: string }>(async (req, res) => {
    const d = await findDraft(ctx(req), req.params.id, { author: true });
    if (d.status === "sending") throw new ConflictError("This draft is being sent.");
    await prisma.draft.delete({ where: { id: d.id } });
    await deleteFiles(fileKeysOf([d])).catch((err) => console.error("Could not delete draft files:", err instanceof Error ? err.message : err));
    res.json({ success: true });
  })
);

/** Attach a file from the device (documents and images, up to 4 MB each). */
draftsRouter.post(
  "/:id/files",
  upload.single("file"),
  handle<{ id: string }>(async (req: Request<{ id: string }>, res) => {
    const c = ctx(req);
    const d = await findDraft(c, req.params.id);
    if (d.status !== "draft") throw new ConflictError("A sent draft can't be changed.");
    const file = req.file;
    if (!file) throw new ValidationError("No file uploaded");
    const name = Buffer.from(file.originalname, "latin1").toString("utf8").slice(-160);
    const contentType = fileTypeFor(name);
    if (!contentType) throw new ValidationError(`That kind of file can't be attached. Allowed: ${ALLOWED_EXTENSIONS.join(" ")}`);
    if (attachmentsOf(d).length >= MAX_ATTACHMENTS) throw new ValidationError(`At most ${MAX_ATTACHMENTS} attachments.`);
    const key = draftFileKey(d.id, name);
    await putFile(key, file.buffer, contentType);
    const att: Attachment = { id: crypto.randomUUID(), type: "file", key, name, size: file.size, contentType };
    // Appended in SQL so two uploads at once don't overwrite each other.
    const n = await prisma.$executeRaw`
      UPDATE "Draft" SET "attachments" = "attachments" || ${JSON.stringify([att])}::jsonb, "updatedAt" = NOW()
      WHERE "id" = ${d.id} AND "status" = 'draft'`;
    if (!n) {
      await deleteFiles([key]).catch(() => {});
      throw new ConflictError("A sent draft can't be changed.");
    }
    res.status(201).json(await draftOut(await prisma.draft.findUniqueOrThrow({ where: { id: d.id }, include: draftInclude }), c.userId));
  })
);

/** Download a file attached from the device. */
draftsRouter.get(
  "/:id/files/:attId",
  handle<{ id: string; attId: string }>(async (req, res) => {
    const d = await findDraft(ctx(req), req.params.id);
    const att = attachmentsOf(d).find((a) => a.id === req.params.attId);
    if (!att || att.type !== "file") throw new NotFoundError("Attachment not found");
    const bytes = await readFile(att.key);
    if (!bytes) throw new NotFoundError("Attachment not found");
    res.setHeader("Content-Type", att.contentType);
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(att.name)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(bytes);
  })
);

/** Send it (?dryRun=1: who it will come from). Only ever on this explicit request. */
draftsRouter.post(
  "/:id/send",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const dryRun = req.query.dryRun === "1";
    if (!dryRun) {
      const h = await hit(`draft-send:${c.userId}`, SENDS_PER_HOUR);
      if (!h.ok) {
        res.status(429).set("Retry-After", String(h.retryAfter)).json({ error: "You've sent a lot of emails this hour. Try again later." });
        return;
      }
    }
    res.json(await sendDraft(c, req.params.id, dryRun));
  })
);
