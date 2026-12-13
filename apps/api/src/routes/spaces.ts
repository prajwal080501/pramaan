import { rm } from "node:fs/promises";
import path from "node:path";
import { Router, type Request, type Response, type NextFunction } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { documentsRouter } from "./documents.js";
import { chatRouter } from "./chat.js";
import { matterRouter, partiesRouter, remindersRouter, tasksRouter } from "./matter.js";
import { spaceBillingRouter } from "./spaceBilling.js";
import { NotFoundError, str } from "../lib/validate.js";
import { resolveClientId } from "./clients.js";

export const spacesRouter = Router();
spacesRouter.use(requireAuth);

spacesRouter.get("/", async (req, res) => {
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId : undefined;
  const spaces = await prisma.space.findMany({
    where: { userId: req.session!.userId, ...(clientId ? { clientId } : {}) },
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

spacesRouter.post("/", async (req, res) => {
  const body = req.body ?? {};
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (!name) {
    res.status(400).json({ error: "Name is required" });
    return;
  }
  const matterNumber = typeof body.matterNumber === "string" ? str(body, "matterNumber", { max: 60 }) : null;
  let clientId: string | null;
  try {
    clientId = (await resolveClientId(req.session!.userId, body.clientId)) ?? null;
  } catch (err) {
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    throw err;
  }
  const space = await prisma.space.create({
    data: { name, matterNumber, clientId, openedAt: new Date(), userId: req.session!.userId },
  });
  res.status(201).json(space);
});

/**
 * Ownership guard for every /spaces/:id/* route: the space must belong to the
 * logged-in user, otherwise respond 404 (not 403, so we don't leak existence).
 */
async function loadOwnedSpace(req: Request, res: Response, next: NextFunction) {
  const space = await prisma.space.findFirst({
    where: { id: req.params.id as string, userId: req.session!.userId },
  });
  if (!space) {
    res.status(404).json({ error: "Space not found" });
    return;
  }
  next();
}

/** Delete a space: its documents, chunks and chat cascade in the database; its files go from disk. */
spacesRouter.delete("/:id", loadOwnedSpace, async (req: Request<{ id: string }>, res) => {
  await prisma.space.delete({ where: { id: req.params.id } });
  await rm(path.resolve(process.cwd(), "uploads", req.params.id), { recursive: true, force: true });
  res.json({ success: true });
});

spacesRouter.use("/:id/documents", loadOwnedSpace, documentsRouter);
spacesRouter.use("/:id/chat", loadOwnedSpace, chatRouter);
spacesRouter.use("/:id/matter", loadOwnedSpace, matterRouter);
spacesRouter.use("/:id/billing", loadOwnedSpace, spaceBillingRouter);
spacesRouter.use("/:id/parties", loadOwnedSpace, partiesRouter);
spacesRouter.use("/:id/reminders", loadOwnedSpace, remindersRouter);
spacesRouter.use("/:id/tasks", loadOwnedSpace, tasksRouter);
