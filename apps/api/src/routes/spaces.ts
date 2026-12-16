import { Router, type Request, type Response, type NextFunction } from "express";
import { prisma } from "../lib/prisma.js";
import { deleteFiles, deleteSpaceFiles } from "../lib/storage.js";
import { fileKeysOf } from "../lib/drafts.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { documentsRouter } from "./documents.js";
import { chatRouter } from "./chat.js";
import { matterRouter, partiesRouter, remindersRouter, tasksRouter } from "./matter.js";
import { spaceBillingRouter } from "./spaceBilling.js";
import { NotFoundError, ValidationError, bool, str } from "../lib/validate.js";
import { handle, resolveClientId } from "./clients.js";
import { can, ctx, requireByMethod, requirePermission, resolveMemberId, spaceVisibleWhere } from "../lib/access.js";

export const spacesRouter = Router();
spacesRouter.use(requireAuth);

spacesRouter.get("/", requirePermission("matters.view"), async (req, res) => {
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId : undefined;
  const spaces = await prisma.space.findMany({
    where: { AND: [spaceVisibleWhere(ctx(req)), clientId ? { clientId } : {}] },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { messages: true } }, client: { select: { id: true, name: true, type: true } } },
  });

  // Count documents, not version rows: all versions of a document share a versionGroupId.
  const groups = spaces.length
    ? await prisma.document.groupBy({
        by: ["spaceId", "versionGroupId"],
        where: { spaceId: { in: spaces.map((s) => s.id) } },
      })
    : [];
  const docsPerSpace = new Map<string, number>();
  for (const g of groups) docsPerSpace.set(g.spaceId, (docsPerSpace.get(g.spaceId) ?? 0) + 1);

  // Per matter: its next open reminder and how many are overdue.
  const now = new Date();
  const spaceIds = spaces.map((s) => s.id);
  const [next, overdue] = spaceIds.length
    ? await Promise.all([
        prisma.reminder.findMany({
          where: { spaceId: { in: spaceIds }, status: "open", dueAt: { gte: now } },
          orderBy: { dueAt: "asc" },
          distinct: ["spaceId"],
          select: { id: true, spaceId: true, title: true, kind: true, dueAt: true, allDay: true },
        }),
        prisma.reminder.groupBy({
          by: ["spaceId"],
          where: { spaceId: { in: spaceIds }, status: "open", dueAt: { lt: now } },
          _count: true,
        }),
      ])
    : [[], []];
  const nextBySpace = new Map(next.map((r) => [r.spaceId, r]));
  const overdueBySpace = new Map(overdue.map((g) => [g.spaceId, g._count]));

  res.json(
    spaces.map((s) => ({
      ...s,
      _count: { documents: docsPerSpace.get(s.id) ?? 0, messages: s._count.messages },
      nextReminder: nextBySpace.get(s.id) ?? null,
      overdueReminders: overdueBySpace.get(s.id) ?? 0,
    }))
  );
});

spacesRouter.post("/", requirePermission("matters"), async (req, res) => {
  const body = req.body ?? {};
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (!name) {
    res.status(400).json({ error: "Name is required" });
    return;
  }
  const matterNumber = typeof body.matterNumber === "string" ? str(body, "matterNumber", { max: 60 }) : null;
  let clientId: string | null;
  try {
    clientId = (await resolveClientId(ctx(req).firmId, body.clientId)) ?? null;
  } catch (err) {
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    throw err;
  }
  const space = await prisma.space.create({
    data: { name, matterNumber, clientId, openedAt: new Date(), firmId: ctx(req).firmId, userId: ctx(req).userId },
  });
  res.status(201).json(space);
});

/**
 * Access guard for every /spaces/:id/* route: the matter must be one this user can see (their
 * firm's, and if Restricted, they are on it, created it, or are an admin). Otherwise 404 (not
 * 403, so we don't leak existence).
 */
async function loadSpace(req: Request, res: Response, next: NextFunction) {
  const space = await prisma.space.findFirst({
    where: { id: req.params.id as string, ...spaceVisibleWhere(ctx(req)) },
    select: { id: true },
  });
  if (!space) {
    res.status(404).json({ error: "Space not found" });
    return;
  }
  next();
}

/**
 * Delete a matter (admins, or the person who created it): its documents, chunks and chat cascade
 * in the database; its files go from disk.
 */
spacesRouter.delete("/:id", loadSpace, async (req: Request<{ id: string }>, res) => {
  const c = ctx(req);
  if (!can(c.role, "matters.delete")) {
    const mine = await prisma.space.findFirst({ where: { id: req.params.id, userId: c.userId }, select: { id: true } });
    if (!mine || !can(c.role, "matters")) {
      res.status(403).json({ error: "Only an admin or the person who created this matter can delete it." });
      return;
    }
  }
  // Drafts in the matter go with it (cascade); their uploaded files are deleted here.
  const draftFiles = fileKeysOf(await prisma.draft.findMany({ where: { spaceId: req.params.id }, select: { attachments: true } }));
  await prisma.space.delete({ where: { id: req.params.id } });
  await deleteFiles(draftFiles).catch((err) => console.error("Could not delete draft files:", err instanceof Error ? err.message : err));
  await deleteSpaceFiles(req.params.id).catch((err) =>
    console.error("Could not delete stored files:", err instanceof Error ? err.message : err)
  );
  res.json({ success: true });
});

/**
 * Who can see the matter: everyone at the firm, or (restricted) only the chosen members, the
 * creator and admins. Only admins and the creator can change it.
 */
spacesRouter.put(
  "/:id/access",
  loadSpace,
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const space = await prisma.space.findUniqueOrThrow({ where: { id: req.params.id }, select: { userId: true } });
    if (c.role !== "admin" && space.userId !== c.userId) {
      res.status(403).json({ error: "Only an admin or the person who created this matter can change who sees it." });
      return;
    }
    const b = req.body ?? {};
    const restricted = bool(b, "restricted");
    if (restricted === undefined) throw new ValidationError("restricted is required");
    const raw = b.memberIds ?? [];
    if (!Array.isArray(raw) || raw.length > 200) throw new ValidationError("memberIds must be a list");
    const ids: string[] = [];
    for (const r of raw) ids.push((await resolveMemberId(c.firmId, r))!);
    await prisma.$transaction([
      prisma.space.update({ where: { id: req.params.id }, data: { restricted } }),
      prisma.spaceMember.deleteMany({ where: { spaceId: req.params.id } }),
      prisma.spaceMember.createMany({ data: [...new Set(ids)].map((userId) => ({ spaceId: req.params.id, userId })) }),
    ]);
    const out = await prisma.space.findUniqueOrThrow({
      where: { id: req.params.id },
      select: { restricted: true, userId: true, members: { select: { user: { select: { id: true, name: true, email: true } } } } },
    });
    res.json(out);
  })
);

spacesRouter.use("/:id/documents", loadSpace, requirePermission("documents"), documentsRouter);
spacesRouter.use("/:id/chat", loadSpace, requirePermission("chat"), chatRouter);
spacesRouter.use("/:id/matter", loadSpace, requireByMethod("matters.view", "matters"), matterRouter);
spacesRouter.use("/:id/billing", loadSpace, spaceBillingRouter);
spacesRouter.use("/:id/parties", loadSpace, requireByMethod("matters.view", "matters"), partiesRouter);
spacesRouter.use("/:id/reminders", loadSpace, requireByMethod("matters.view", "matters"), remindersRouter);
spacesRouter.use("/:id/tasks", loadSpace, requireByMethod("matters.view", "matters"), tasksRouter);
