import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Draft, Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { ForbiddenError, can, spaceVisibleWhere, type Ctx } from "./access.js";
import { addressList, textToHtml } from "./email.js";
import { sendAsUser, senderFor } from "./gmail.js";
import { readFile } from "./storage.js";
import { ConflictError, NotFoundError, ValidationError } from "./validate.js";
import { renderInvoicePdf } from "./billing/pdf.js";
import { invoiceFileName } from "./billing/followups.js";
import { snapshotFor } from "./billing/invoices.js";

/*
 * Drafts: letters, emails and notes being written, by a person in the app or by their AI
 * assistant through MCP (origin "ai"). A draft is private to its author (and hidden from them if
 * they can no longer see its matter) unless the author shares it: a shared draft in a matter is
 * open to everyone who can see that matter, to read and edit. Sending, deleting and sharing stay
 * with the author. Nothing is sent on its own: only the author's Send does it.
 *
 * Attachments are references, resolved when the draft is shown or sent: a document of the
 * draft's matter (its current version), an issued invoice (rendered fresh), or a file the author
 * uploaded (stored under drafts/<id>/). A draft may quote documents, so it records which ones it
 * drew on (sourceDocumentIds) and deleting any of them clears its body (redactDraftsUsing).
 */

export const DRAFT_KINDS = ["email", "letter", "note"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export type Attachment =
  | { id: string; type: "document"; documentId: string }
  | { id: string; type: "invoice"; invoiceId: string }
  | { id: string; type: "file"; key: string; name: string; size: number; contentType: string };

export const MAX_ATTACHMENTS = 10;
/** Per uploaded file: under Vercel's 4.5 MB request limit. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** All attachments of one email, before encoding (Gmail takes 25 MB after base64). */
const MAX_EMAIL_BYTES = 18 * 1024 * 1024;
const BODY_MAX = 100_000;

export const REDACTED_DRAFT = "This draft was cleared because a document it drew on has been deleted.";

/** Files people may attach from their device: documents and images, nothing executable. */
const FILE_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".rtf": "application/rtf",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".heic": "image/heic",
};
export const fileTypeFor = (name: string) => FILE_TYPES[path.extname(name).toLowerCase()] ?? null;
export const ALLOWED_EXTENSIONS = Object.keys(FILE_TYPES);

export const attachmentsOf = (d: { attachments: Prisma.JsonValue }) => (Array.isArray(d.attachments) ? (d.attachments as unknown as Attachment[]) : []);
export const draftFileKey = (draftId: string, name: string) =>
  `drafts/${draftId}/${Date.now()}-${path.basename(name).replace(/[^\w.\- ]/g, "_").slice(-120)}`;
export const fileKeysOf = (drafts: { attachments: Prisma.JsonValue }[]) =>
  drafts.flatMap((d) => attachmentsOf(d).flatMap((a) => (a.type === "file" ? [a.key] : [])));

/**
 * The drafts this user can see, in this firm: their own (without a matter, or in a matter they
 * still see), and drafts others shared in matters they see.
 */
export function draftsVisibleWhere(c: Ctx): Prisma.DraftWhereInput {
  return {
    firmId: c.firmId,
    OR: [
      { authorId: c.userId, spaceId: null },
      { authorId: c.userId, space: spaceVisibleWhere(c) },
      { shared: true, space: spaceVisibleWhere(c) },
    ],
  };
}

/**
 * A draft this user can see. `author: true` for what only the author may do (send, delete,
 * share); a teammate who can see a shared draft gets a 403 there, and a 404 for anything unseen.
 */
export async function findDraft(c: Ctx, id: string, opts: { author?: boolean } = {}) {
  const d = await prisma.draft.findFirst({ where: { id, ...draftsVisibleWhere(c) } });
  if (!d) throw new NotFoundError("Draft not found");
  if (opts.author && d.authorId !== c.userId) throw new ForbiddenError("Only the person who wrote this draft can do that.");
  return d;
}

const text = (v: unknown, label: string, max: number) => {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw new ValidationError(`${label} must be text`);
  const t = v.replace(/\r\n/g, "\n");
  if (t.length > max) throw new ValidationError(`${label} is too long (at most ${max.toLocaleString("en-IN")} characters)`);
  return t;
};

/**
 * Validated fields for a new or edited draft. A matter must be one the user can see, a client one
 * of the firm's (404 otherwise, as everywhere). A new draft in a matter takes the matter's client.
 */
export async function draftFields(c: Ctx, b: Record<string, unknown>, creating: boolean) {
  const data: Prisma.DraftUncheckedUpdateInput = {};
  if (b.kind !== undefined) {
    if (!DRAFT_KINDS.includes(b.kind as DraftKind)) throw new ValidationError(`kind must be one of ${DRAFT_KINDS.join(", ")}`);
    data.kind = b.kind as DraftKind;
  }
  const body = text(b.body, "The text", BODY_MAX);
  if (body !== undefined) data.body = body ?? "";
  const subject = text(b.subject, "Subject", 300);
  if (subject !== undefined) data.subject = subject?.replace(/\s+/g, " ").trim() || null;
  const title = text(b.title, "Title", 200);
  if (title !== undefined) data.title = title?.replace(/\s+/g, " ").trim() || undefined;
  if (b.to !== undefined) data.to = addressList(b.to, "To");
  if (b.shared !== undefined) {
    if (typeof b.shared !== "boolean") throw new ValidationError("shared must be true or false");
    data.shared = b.shared;
  }
  if (b.cc !== undefined) data.cc = addressList(b.cc, "Cc");

  if (b.spaceId !== undefined) {
    if (b.spaceId === null || b.spaceId === "") data.spaceId = null;
    else {
      if (typeof b.spaceId !== "string") throw new ValidationError("spaceId must be text");
      const space = await prisma.space.findFirst({ where: { id: b.spaceId, ...spaceVisibleWhere(c) }, select: { id: true, clientId: true } });
      if (!space) throw new NotFoundError("Matter not found");
      data.spaceId = space.id;
      if (creating && b.clientId === undefined) data.clientId = space.clientId;
    }
  }
  if (b.clientId !== undefined) {
    if (b.clientId === null || b.clientId === "") data.clientId = null;
    else {
      if (typeof b.clientId !== "string") throw new ValidationError("clientId must be text");
      const client = await prisma.client.findFirst({ where: { id: b.clientId, firmId: c.firmId }, select: { id: true } });
      if (!client) throw new NotFoundError("Client not found");
      data.clientId = client.id;
    }
  }
  if (creating) {
    const firstLine = (typeof data.body === "string" ? data.body : "").trim().split("\n")[0]?.slice(0, 80);
    data.title ??= (typeof data.subject === "string" && data.subject) || firstLine || "Untitled draft";
    data.body ??= "";
  }
  return data;
}

/** A new draft in the client's email, when the draft is to a client and has no recipient yet. */
export async function defaultRecipient(clientId: string | null | undefined) {
  if (!clientId) return [];
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { email: true } });
  return client?.email ? [client.email.toLowerCase()] : [];
}

/**
 * Add references to documents of the draft's matter and to issued invoices. Each is checked as
 * the user: documents need the documents permission and the draft's (visible) matter; invoices
 * need billing, the same firm, and to have been issued (a draft invoice can still change).
 */
export async function withAttachments(
  c: Ctx,
  draft: Pick<Draft, "spaceId" | "attachments">,
  add: { documentIds?: string[]; invoiceIds?: string[] }
): Promise<Attachment[]> {
  const list = attachmentsOf(draft);
  const documentIds = [...new Set(add.documentIds ?? [])];
  const invoiceIds = [...new Set(add.invoiceIds ?? [])];
  if (documentIds.length) {
    if (!can(c.role, "documents")) throw new ValidationError("Your role can't attach matter documents.");
    if (!draft.spaceId) throw new ValidationError("Link the draft to a matter before attaching its documents.");
    const docs = await prisma.document.findMany({
      where: { id: { in: documentIds }, spaceId: draft.spaceId, space: spaceVisibleWhere(c) },
      select: { id: true, versionGroupId: true },
    });
    if (docs.length !== documentIds.length) throw new NotFoundError("Document not found in this draft's matter");
    for (const d of docs) {
      if (!list.some((a) => a.type === "document" && a.documentId === d.id)) list.push({ id: randomUUID(), type: "document", documentId: d.id });
    }
  }
  if (invoiceIds.length) {
    if (!can(c.role, "billing")) throw new ValidationError("Your role can't attach invoices.");
    const invs = await prisma.invoice.findMany({ where: { id: { in: invoiceIds }, firmId: c.firmId }, select: { id: true, status: true } });
    if (invs.length !== invoiceIds.length) throw new NotFoundError("Invoice not found");
    if (invs.some((i) => i.status === "draft" || i.status === "void")) throw new ValidationError("Only issued invoices can be attached. Issue it first.");
    for (const i of invs) {
      if (!list.some((a) => a.type === "invoice" && a.invoiceId === i.id)) list.push({ id: randomUUID(), type: "invoice", invoiceId: i.id });
    }
  }
  if (list.length > MAX_ATTACHMENTS) throw new ValidationError(`At most ${MAX_ATTACHMENTS} attachments.`);
  return list;
}

/** When a draft moves to another matter, documents of the old one come off it. */
export async function keepAttachmentsIn(spaceId: string | null, list: Attachment[]) {
  const docIds = list.flatMap((a) => (a.type === "document" ? [a.documentId] : []));
  if (!docIds.length) return list;
  const inSpace = spaceId
    ? new Set((await prisma.document.findMany({ where: { id: { in: docIds }, spaceId }, select: { id: true } })).map((d) => d.id))
    : new Set<string>();
  return list.filter((a) => a.type !== "document" || inSpace.has(a.documentId));
}

/** The current version of each attached document (a newer upload replaces the attached one). */
async function currentDocuments(ids: string[]) {
  if (!ids.length) return new Map<string, { id: string; name: string; filePath: string; spaceId: string }>();
  const attached = await prisma.document.findMany({ where: { id: { in: ids } }, select: { id: true, versionGroupId: true } });
  const current = await prisma.document.findMany({
    where: { versionGroupId: { in: attached.map((d) => d.versionGroupId) }, supersededAt: null },
    orderBy: { version: "desc" },
    select: { id: true, name: true, filePath: true, spaceId: true, versionGroupId: true },
  });
  const byGroup = new Map<string, (typeof current)[number]>();
  for (const d of current) if (!byGroup.has(d.versionGroupId)) byGroup.set(d.versionGroupId, d);
  const out = new Map<string, { id: string; name: string; filePath: string; spaceId: string }>();
  for (const d of attached) {
    const cur = byGroup.get(d.versionGroupId);
    if (cur) out.set(d.id, cur);
  }
  return out;
}

export type AttachmentOut = { id: string; type: Attachment["type"]; name: string; size?: number; missing?: boolean; targetId?: string };

/** Attachments with their names, for showing; ones whose source is gone are marked missing. */
export async function describeAttachments(list: Attachment[]): Promise<AttachmentOut[]> {
  const docs = await currentDocuments(list.flatMap((a) => (a.type === "document" ? [a.documentId] : [])));
  const invIds = list.flatMap((a) => (a.type === "invoice" ? [a.invoiceId] : []));
  const invs = invIds.length
    ? new Map((await prisma.invoice.findMany({ where: { id: { in: invIds } }, select: { id: true, number: true, status: true } })).map((i) => [i.id, i]))
    : new Map<string, { id: string; number: string | null; status: string }>();
  return list.map((a) => {
    if (a.type === "file") return { id: a.id, type: a.type, name: a.name, size: a.size };
    if (a.type === "document") {
      const d = docs.get(a.documentId);
      return d ? { id: a.id, type: a.type, name: d.name, targetId: d.id } : { id: a.id, type: a.type, name: "Deleted document", missing: true };
    }
    const i = invs.get(a.invoiceId);
    return i && i.status !== "void"
      ? { id: a.id, type: a.type, name: invoiceFileName(i), targetId: i.id }
      : { id: a.id, type: a.type, name: "Voided or deleted invoice", missing: true };
  });
}

type DraftRow = Draft & {
  space?: { id: string; name: string } | null;
  client?: { id: string; name: string } | null;
  author?: { id: string; name: string | null; email: string } | null;
};

/** A draft for the app and for assistants; `mine` says whether this user wrote it. */
export async function draftOut(d: DraftRow, userId: string) {
  const { firmId: _f, authorId, grantId: _g, sourceDocumentIds: _s, attachments, author, ...rest } = d;
  return {
    ...rest,
    mine: authorId === userId,
    author: author ? { id: author.id, name: author.name || author.email } : null,
    attachments: await describeAttachments(attachmentsOf({ attachments })),
  };
}

export const draftInclude = {
  space: { select: { id: true, name: true } },
  client: { select: { id: true, name: true } },
  author: { select: { id: true, name: true, email: true } },
} as const;

/** Bytes of every attachment, checked again as the sender at the moment of sending. */
async function attachmentFiles(c: Ctx, d: Draft) {
  const list = attachmentsOf(d);
  const docs = await currentDocuments(list.flatMap((a) => (a.type === "document" ? [a.documentId] : [])));
  const files: { filename: string; content: Buffer; contentType: string }[] = [];
  for (const a of list) {
    if (a.type === "document") {
      const doc = docs.get(a.documentId);
      if (!doc || doc.spaceId !== d.spaceId) throw new ConflictError("An attached document was deleted. Remove it and try again.");
      if (!can(c.role, "documents")) throw new ConflictError("Your role can't send matter documents.");
      const bytes = await readFile(doc.filePath);
      if (!bytes) throw new ConflictError(`Couldn't read "${doc.name}". Remove it and try again.`);
      files.push({ filename: doc.name.toLowerCase().endsWith(".pdf") ? doc.name : `${doc.name}.pdf`, content: bytes, contentType: "application/pdf" });
    } else if (a.type === "invoice") {
      if (!can(c.role, "billing")) throw new ConflictError("Your role can't send invoices.");
      const inv = await prisma.invoice.findFirst({ where: { id: a.invoiceId, firmId: c.firmId }, include: { lines: true } });
      if (!inv || inv.status === "draft" || inv.status === "void") throw new ConflictError("An attached invoice was voided or deleted. Remove it and try again.");
      files.push({ filename: invoiceFileName(inv), content: await renderInvoicePdf(inv, await snapshotFor(inv), inv.razorpayLinkUrl), contentType: "application/pdf" });
    } else {
      const bytes = await readFile(a.key);
      if (!bytes) throw new ConflictError(`Couldn't read "${a.name}". Remove it and try again.`);
      files.push({ filename: a.name, content: bytes, contentType: a.contentType });
    }
  }
  const total = files.reduce((n, f) => n + f.content.length, 0);
  if (total > MAX_EMAIL_BYTES) throw new ValidationError(`Attachments come to ${(total / 1048576).toFixed(1)} MB; the most an email takes is 18 MB.`);
  return files;
}

/**
 * Send a draft by email, as its author pressed Send. dryRun answers who it would come from.
 * The row is claimed (draft → sending) first, so a double click sends once; a failure puts it
 * back to draft.
 */
export async function sendDraft(c: Ctx, id: string, dryRun: boolean) {
  const d = await findDraft(c, id, { author: true });
  if (d.status !== "draft") throw new ConflictError("This draft was already sent.");
  if (!d.to.length) throw new ValidationError("Add a recipient first.");
  const subject = d.subject?.trim() || d.title;
  if (!d.body.trim()) throw new ValidationError("The email is empty.");
  if (dryRun) return { from: await senderFor(c.userId), sent: false };

  const claimed = await prisma.draft.updateMany({ where: { id, status: "draft" }, data: { status: "sending" } });
  if (!claimed.count) throw new ConflictError("This draft was already sent.");
  try {
    const attachments = await attachmentFiles(c, d);
    const sentFrom = await sendAsUser(c.userId, { to: d.to, cc: d.cc, subject, text: d.body, html: textToHtml(d.body), attachments });
    const sent = await prisma.draft.update({ where: { id }, data: { status: "sent", sentAt: new Date(), sentFrom, kind: "email" }, include: draftInclude });
    return { draft: await draftOut(sent, c.userId), sent: true };
  } catch (err) {
    await prisma.draft.update({ where: { id }, data: { status: "draft" } });
    throw err;
  }
}

/**
 * Clear every draft that drew on these document versions or attaches them: its body goes, and
 * so do those attachments. Run in the same transaction that deletes the documents.
 */
export async function redactDraftsUsing(tx: Prisma.TransactionClient, spaceId: string, documentIds: string[]) {
  if (!documentIds.length) return 0;
  const ids = new Set(documentIds);
  const drafts = await tx.draft.findMany({
    where: { OR: [{ sourceDocumentIds: { hasSome: documentIds } }, { spaceId }] },
    select: { id: true, sourceDocumentIds: true, attachments: true },
  });
  let n = 0;
  for (const d of drafts) {
    const list = attachmentsOf(d);
    const quoted = d.sourceDocumentIds.some((x) => ids.has(x));
    const kept = list.filter((a) => a.type !== "document" || !ids.has(a.documentId));
    if (!quoted && kept.length === list.length) continue;
    await tx.draft.update({
      where: { id: d.id },
      data: {
        attachments: kept as unknown as Prisma.InputJsonValue,
        ...(quoted ? { body: REDACTED_DRAFT, sourceDocumentIds: d.sourceDocumentIds.filter((x) => !ids.has(x)) } : {}),
      },
    });
    n++;
  }
  return n;
}
