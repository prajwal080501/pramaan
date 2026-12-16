import * as z from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { spaceVisibleWhere } from "../lib/access.js";
import { deleteFiles } from "../lib/storage.js";
import { appUrl } from "../lib/appUrl.js";
import { ValidationError } from "../lib/validate.js";
import { clientFields } from "../routes/clients.js";
import { createDraft, dateOnly, updateDraft, type LineInput } from "../lib/billing/invoices.js";
import { formatINR, rupees } from "../lib/billing/money.js";
import {
  DRAFT_KINDS, attachmentsOf, defaultRecipient, fileKeysOf, draftFields, draftInclude, draftOut, draftsVisibleWhere, findDraft, keepAttachmentsIn, withAttachments,
  type Attachment,
} from "../lib/drafts.js";
import { DAY, ToolError, id, json, text, visibleMatter, type McpSession, type RegisterTool } from "./util.js";

/*
 * Tools that write, for an assistant acting as the user (see the rules in server.ts):
 *   - read helpers for writing: list_clients, list_drafts, get_draft;
 *   - drafts: create_draft, update_draft (need matters:write);
 *   - actions: add_client, create_matter, create_invoice (also need the firm's aiActions switch).
 * Each goes through the same validation and visibility checks as the web app's routes, and each
 * answer carries a link so the user can review the result in Pramaan.
 */

const asJson = (list: Attachment[]) => list as unknown as Prisma.InputJsonValue;
const link = (path: string) => `${appUrl()}${path}`;
/** How far back "what the assistant read" goes when a draft is saved. */
const READ_WINDOW_MS = 6 * 60 * 60 * 1000;

const emails = z.array(z.string().max(254)).max(10);
const optText = (max: number) => z.string().max(max).optional();

export function registerWriteTools(session: McpSession, tool: RegisterTool) {
  const c = session.ctx;

  /**
   * Documents this connection read (in this matter, if given) in the last hours: a draft written
   * now may quote them, so it is redacted if any of them is deleted.
   */
  async function recentlyRead(matterId: string | null) {
    const rows = await prisma.mcpAccessLog.findMany({
      where: { grantId: session.grantId, createdAt: { gte: new Date(Date.now() - READ_WINDOW_MS) }, ...(matterId ? { spaceId: matterId } : {}) },
      select: { sources: true },
    });
    const ids = new Set<string>();
    for (const r of rows) for (const s of Array.isArray(r.sources) ? (r.sources as { documentId?: string }[]) : []) if (s?.documentId) ids.add(s.documentId);
    return [...ids];
  }

  tool(
    "list_clients",
    "clients",
    {
      title: "List clients",
      description: "The firm's clients, A–Z, with contact details and how many matters each has. Search by name, contact person, email or phone. Use it to find a clientId, or to check a client doesn't already exist before add_client.",
      inputSchema: z.object({ query: z.string().max(100).optional() }),
    },
    async ({ query }) => {
      const q = query?.trim();
      const clients = await prisma.client.findMany({
        where: {
          firmId: c.firmId,
          ...(q ? { OR: ["name", "contactPerson", "email", "phone"].map((f) => ({ [f]: { contains: q, mode: "insensitive" as const } })) } : {}),
        },
        orderBy: { name: "asc" },
        take: 50,
        select: { id: true, name: true, type: true, contactPerson: true, email: true, phone: true, gstin: true, _count: { select: { spaces: true } } },
      });
      if (!clients.length) return text(q ? "No clients match." : "No clients yet.");
      return json(clients.map(({ _count, ...cl }) => ({ ...cl, matters: _count.spaces })));
    }
  );

  tool(
    "list_drafts",
    "matters.view",
    {
      title: "List drafts",
      description: "Drafts (letters, emails, notes) this user can see in Pramaan, newest first: their own and ones teammates shared in a matter. Not yet sent unless status is \"sent\".",
      inputSchema: z.object({
        matterId: id.optional(),
        status: z.enum(["draft", "sent"]).optional(),
      }),
    },
    async ({ matterId, status = "draft" }, note) => {
      if (matterId) {
        await visibleMatter(c, matterId);
        note(matterId);
      }
      const rows = await prisma.draft.findMany({
        where: { AND: [draftsVisibleWhere(c), matterId ? { spaceId: matterId } : {}, status === "sent" ? { status: "sent" } : { status: { in: ["draft", "sending"] } }] },
        orderBy: { updatedAt: "desc" },
        take: 30,
        include: draftInclude,
      });
      if (!rows.length) return text("No drafts.");
      return json(
        rows.map((d) => ({
          id: d.id,
          kind: d.kind,
          title: d.title,
          to: d.to,
          subject: d.subject,
          matter: d.space?.name ?? null,
          by: d.authorId === c.userId ? "you" : (d.author.name || d.author.email),
          writtenBy: d.origin === "ai" ? (d.assistant ?? "assistant") : "person",
          status: d.status,
          updatedAt: d.updatedAt,
          url: link(`/drafts?id=${d.id}`),
        }))
      );
    }
  );

  tool(
    "get_draft",
    "matters.view",
    {
      title: "Get a draft",
      description: "One draft in full: recipients, subject, text and attachments.",
      inputSchema: z.object({ draftId: id }),
    },
    async ({ draftId }, note) => {
      const d = await findDraft(c, draftId);
      note(d.spaceId);
      const out = await draftOut(await prisma.draft.findUniqueOrThrow({ where: { id: d.id }, include: draftInclude }), c.userId);
      return json({ ...out, url: link(`/drafts?id=${d.id}`) });
    }
  );

  const draftInput = {
    kind: z.enum(DRAFT_KINDS).optional().describe('"email" (default), "letter" or "note"'),
    title: optText(200).describe("Short name for the draft list; defaults to the subject"),
    matterId: id.optional().describe("The matter it is about (from list_matters). Needed to attach the matter's documents."),
    clientId: id.optional().describe("The client it is for (from list_clients); defaults to the matter's client"),
    to: emails.optional().describe("Recipient email addresses. For an email to the client, leave out to use the client's email."),
    cc: emails.optional(),
    subject: optText(300),
    attachDocumentIds: z.array(id).max(10).optional().describe("Documents of the matter to attach (documentId from get_matter)"),
    attachInvoiceIds: z.array(id).max(10).optional().describe("Issued invoices to attach"),
  };

  tool(
    "create_draft",
    "matters.view",
    {
      title: "Save a draft",
      description:
        "Save a letter, email or note you wrote to the user's Drafts in Pramaan, marked as written by AI. It is NOT sent: the user reviews, edits and sends it from Pramaan. Plain text; use blank lines between paragraphs. Returns a link to the draft.",
      writes: "draft",
      inputSchema: z.object({ ...draftInput, body: z.string().min(1).max(100_000).describe("The full text") }),
    },
    async (a, note) => {
      const b: Record<string, unknown> = { kind: a.kind ?? "email", title: a.title, subject: a.subject, body: a.body, to: a.to, cc: a.cc };
      if (a.matterId) b.spaceId = a.matterId;
      if (a.clientId) b.clientId = a.clientId;
      const data = await draftFields(c, b, true);
      if (data.kind === "email" && a.to === undefined) data.to = await defaultRecipient(data.clientId as string | null);
      const spaceId = (data.spaceId as string | null | undefined) ?? null;
      note(spaceId);
      const attachments = await withAttachments(c, { spaceId, attachments: [] }, { documentIds: a.attachDocumentIds, invoiceIds: a.attachInvoiceIds });
      const d = await prisma.draft.create({
        data: {
          ...(data as Prisma.DraftUncheckedCreateInput),
          firmId: c.firmId,
          authorId: c.userId,
          origin: "ai",
          grantId: session.grantId,
          assistant: session.label,
          attachments: asJson(attachments),
          sourceDocumentIds: await recentlyRead(spaceId),
        },
      });
      return json({
        saved: true,
        draftId: d.id,
        title: d.title,
        to: d.to,
        attachments: attachments.length,
        url: link(`/drafts?id=${d.id}`),
        next: "Tell the user it's in Pramaan → Drafts to review and send (include the link). It has not been sent.",
      });
    }
  );

  tool(
    "update_draft",
    "matters.view",
    {
      title: "Revise a draft",
      description: "Change a draft that hasn't been sent: any of its fields, its text (replaced whole), or its attachments. Only drafts the user can see.",
      writes: "draft",
      inputSchema: z.object({
        draftId: id,
        ...draftInput,
        body: z.string().min(1).max(100_000).optional().describe("The new full text (replaces the old)"),
        removeAttachmentIds: z.array(z.string().max(64)).max(10).optional().describe("Attachment ids from get_draft to remove"),
      }),
    },
    async (a, note) => {
      const d = await findDraft(c, a.draftId);
      if (d.status !== "draft") throw new ToolError("This draft was already sent; create a new one.");
      if (a.matterId !== undefined && a.matterId !== d.spaceId && d.authorId !== c.userId) throw new ToolError("Only the draft's author can move it to another matter.");
      const b: Record<string, unknown> = { kind: a.kind, title: a.title, subject: a.subject, body: a.body, to: a.to, cc: a.cc, spaceId: a.matterId, clientId: a.clientId };
      const data = await draftFields(c, b, false);
      const spaceId = data.spaceId !== undefined ? (data.spaceId as string | null) : d.spaceId;
      note(spaceId);
      const remove = new Set(a.removeAttachmentIds ?? []);
      let list = attachmentsOf(d).filter((x) => !remove.has(x.id));
      const gone = attachmentsOf(d).filter((x) => remove.has(x.id));
      if (data.spaceId !== undefined) list = await keepAttachmentsIn(spaceId, list);
      list = await withAttachments(c, { spaceId, attachments: asJson(list) as Prisma.JsonValue }, { documentIds: a.attachDocumentIds, invoiceIds: a.attachInvoiceIds });
      const read = await recentlyRead(spaceId);
      const n = await prisma.draft.updateMany({
        where: { id: d.id, status: "draft", updatedAt: d.updatedAt },
        data: {
          ...(data as Prisma.DraftUncheckedUpdateManyInput),
          attachments: asJson(list),
          sourceDocumentIds: [...new Set([...d.sourceDocumentIds, ...read])],
          ...(!spaceId ? { shared: false } : {}),
        },
      });
      if (!n.count) throw new ToolError("The draft changed in the meantime (perhaps the user is editing it). Fetch it again with get_draft.");
      await deleteFiles(fileKeysOf([{ attachments: asJson(gone) as Prisma.JsonValue }])).catch(() => {});
      return json({ saved: true, draftId: d.id, url: link(`/drafts?id=${d.id}`), next: "Not sent. The user reviews and sends it from Pramaan." });
    }
  );

  tool(
    "add_client",
    "clients",
    {
      title: "Add a client",
      description:
        "Add a client (person or organisation) to the firm. Ask the user for the name and, if they have them, email, phone, contact person, address and GSTIN; confirm the details with them before calling. Refuses a likely duplicate unless allowDuplicate is true.",
      writes: "action",
      inputSchema: z.object({
        name: z.string().min(1).max(160),
        type: z.enum(["individual", "organisation"]).optional(),
        contactPerson: optText(160),
        email: optText(254),
        phone: optText(40),
        address: optText(400),
        gstin: optText(15).describe("15-character GSTIN, if GST-registered"),
        taxId: optText(40).describe("PAN or other ID"),
        notes: optText(4000),
        allowDuplicate: z.boolean().optional().describe("Set only after the user confirms it is a different client with the same name"),
      }),
    },
    async ({ allowDuplicate, ...b }) => {
      const fields = clientFields(b, true);
      if (!allowDuplicate) {
        const same = await prisma.client.findFirst({
          where: { firmId: c.firmId, name: { equals: fields.name!, mode: "insensitive" } },
          select: { id: true, name: true, email: true },
        });
        if (same) {
          return json({
            created: false,
            existing: { ...same, url: link(`/clients/${same.id}`) },
            next: "A client with this name exists. Ask the user whether to use it, or (if it's someone else) call again with allowDuplicate: true.",
          });
        }
      }
      const client = await prisma.client.create({ data: { ...fields, name: fields.name!, firmId: c.firmId, userId: c.userId } });
      return json({ created: true, clientId: client.id, name: client.name, url: link(`/clients/${client.id}`) });
    }
  );

  tool(
    "create_matter",
    "matters",
    {
      title: "Open a matter",
      description:
        "Open a new matter (case) in Pramaan, visible to the firm like one made in the app. Ask for the matter name and client (find or add the client first); court, case number, judge and practice area are optional. Confirm with the user before calling.",
      writes: "action",
      inputSchema: z.object({
        name: z.string().min(1).max(120).describe('e.g. "Sharma v. Union of India"'),
        clientId: id.optional().describe("From list_clients or add_client"),
        matterNumber: optText(60).describe("The firm's own reference"),
        court: optText(160),
        caseNumber: optText(80),
        judge: optText(120),
        practiceArea: optText(80),
        description: optText(4000),
      }),
    },
    async ({ clientId, ...f }, note) => {
      if (clientId && !(await prisma.client.findFirst({ where: { id: clientId, firmId: c.firmId }, select: { id: true } }))) {
        throw new ToolError("Client not found. Use list_clients to find its id.");
      }
      const clean = (v: string | undefined) => v?.replace(/\s+/g, " ").trim() || null;
      const space = await prisma.space.create({
        data: {
          firmId: c.firmId,
          userId: c.userId,
          name: f.name.replace(/\s+/g, " ").trim(),
          clientId: clientId ?? null,
          matterNumber: clean(f.matterNumber),
          court: clean(f.court),
          caseNumber: clean(f.caseNumber),
          judge: clean(f.judge),
          practiceArea: clean(f.practiceArea),
          description: f.description?.trim() || null,
          openedAt: new Date(),
        },
      });
      note(space.id);
      return json({ created: true, matterId: space.id, name: space.name, url: link(`/space/${space.id}`), next: "Documents are uploaded in Pramaan." });
    }
  );

  tool(
    "create_invoice",
    "billing",
    {
      title: "Draft an invoice",
      description:
        "Create a DRAFT invoice for a client or a matter. It is not issued or sent: a person reviews, issues and sends it in Pramaan. Optionally bill the matter's unbilled work (hearings, time, expenses, fees) and/or add lines with amounts in rupees. Ask the user for the amounts; never guess them. Confirm before calling.",
      writes: "action",
      inputSchema: z.object({
        matterId: id.optional(),
        clientId: id.optional().describe("Defaults to the matter's client"),
        includeUnbilledWork: z.boolean().optional().describe("Add the matter's unbilled work as lines"),
        lines: z
          .array(
            z.object({
              description: z.string().min(1).max(300),
              amount: z.union([z.number(), z.string().max(20)]).describe("Rate in rupees, e.g. 25000"),
              quantity: z.number().positive().max(100_000).optional().describe("Default 1"),
              kind: z.enum(["fee", "expense"]).optional().describe("Expenses carry no GST"),
            })
          )
          .max(50)
          .optional(),
        dueDate: z.string().regex(DAY).optional().describe("YYYY-MM-DD"),
        notes: optText(2000),
      }),
    },
    async (a, note) => {
      if (!a.matterId && !a.clientId) throw new ToolError("Name a client or a matter.");
      if (!a.includeUnbilledWork && !a.lines?.length) throw new ToolError("Add lines, or set includeUnbilledWork for a matter.");
      if (a.includeUnbilledWork && !a.matterId) throw new ToolError("Unbilled work belongs to a matter: give matterId.");
      if (a.matterId) {
        const m = await prisma.space.findFirst({ where: { id: a.matterId, ...spaceVisibleWhere(c) }, select: { id: true } });
        if (!m) throw new ToolError("Matter not found. Use list_matters to find its id.");
        note(m.id);
      }
      if (a.clientId && !(await prisma.client.findFirst({ where: { id: a.clientId, firmId: c.firmId }, select: { id: true } }))) {
        throw new ToolError("Client not found. Use list_clients to find its id.");
      }
      const added: LineInput[] = (a.lines ?? []).map((l, i) => {
        const rate = rupees({ amount: l.amount }, "amount", { required: true });
        if (!rate) throw new ValidationError(`Line ${i + 1}: amount must be more than zero`);
        return { kind: l.kind ?? "fee", description: l.description.trim(), quantity: Math.round((l.quantity ?? 1) * 1000), rate, taxable: l.kind !== "expense" };
      });
      const inv = await createDraft(c.firmId, c.timeZone, { spaceId: a.matterId ?? null, clientId: a.clientId ?? null, sources: a.includeUnbilledWork ? "all" : [] });
      const existing = await prisma.invoiceLine.findMany({ where: { invoiceId: inv.id }, orderBy: { position: "asc" } });
      if (!existing.length && !added.length) {
        await prisma.invoice.delete({ where: { id: inv.id } });
        throw new ToolError("This matter has no unbilled work. Add lines with amounts instead.");
      }
      const final = await updateDraft(c.firmId, inv.id, {
        ...(a.dueDate ? { dueDate: dateOnly(a.dueDate) } : {}),
        ...(a.notes ? { notes: a.notes.trim() } : {}),
        ...(added.length
          ? {
              lines: [
                ...existing.map((l) => ({ id: l.id, kind: l.kind as LineInput["kind"], description: l.description, quantity: l.quantity, rate: l.rate, taxable: l.taxable })),
                ...added,
              ],
            }
          : {}),
      });
      const lines = await prisma.invoiceLine.count({ where: { invoiceId: inv.id } });
      return json({
        created: true,
        status: "draft",
        invoiceId: inv.id,
        lines,
        subtotal: formatINR(final.subtotal),
        total: formatINR(final.total),
        url: link(`/billing/invoices/${inv.id}`),
        next: "Tell the user to review it in Pramaan, then issue and send it there. It has not been issued or sent.",
      });
    }
  );
}
