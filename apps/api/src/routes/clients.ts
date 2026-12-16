import { Router, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { ForbiddenError, ctx, requirePermission, spaceVisibleWhere } from "../lib/access.js";
import { GSTIN_RE, GST_STATES } from "../lib/billing/tax.js";
import { ConflictError, NotFoundError, ValidationError, defined, email, oneOf, phone, str } from "../lib/validate.js";

/**
 * The firm's clients. Every query is scoped by firmId; another firm's client is a 404.
 * Matters link to a client with Space.clientId (see resolveClientId); matter lists here only
 * include the matters the user can see.
 */

export const CLIENT_TYPES = ["individual", "organisation"] as const;
const PAGE = 100;

/** Express 5 forwards rejected promises; this maps validation and not-found errors to 400/404. */
export const handle =
  <P>(fn: (req: Request<P>, res: Response) => Promise<void>): RequestHandler<P> =>
  async (req, res, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof ValidationError) res.status(400).json({ error: err.message });
      else if (err instanceof NotFoundError) res.status(404).json({ error: err.message });
      else if (err instanceof ConflictError) res.status(409).json({ error: err.message });
      else if (err instanceof ForbiddenError) res.status(403).json({ error: err.message });
      else next(err);
    }
  };

/**
 * `clientId` from a request body: undefined (leave unchanged), null (unlink), or the id of a
 * client of this firm. Anything else is a 404, so nobody can attach another firm's client.
 */
export async function resolveClientId(firmId: string, raw: unknown): Promise<string | null | undefined> {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new ValidationError("clientId must be text");
  const client = await prisma.client.findFirst({ where: { id: raw, firmId }, select: { id: true } });
  if (!client) throw new NotFoundError("Client not found");
  return client.id;
}

export function clientFields(b: Record<string, unknown>, creating: boolean) {
  const gstin = str({ g: typeof b.gstin === "string" ? b.gstin.trim().toUpperCase() : b.gstin }, "g", { max: 15 });
  if (gstin && !GSTIN_RE.test(gstin)) throw new ValidationError("GSTIN doesn't look right (15 characters, e.g. 27ABCDE1234F1Z5)");
  let stateCode = str(b, "stateCode", { max: 2 });
  if (stateCode && !GST_STATES[stateCode]) throw new ValidationError("Unknown state code");
  if (gstin && !stateCode) stateCode = gstin.slice(0, 2);
  return defined({
    gstin,
    stateCode,
    type: oneOf(b, "type", CLIENT_TYPES),
    name: str(b, "name", { max: 160, required: creating }) ?? undefined,
    contactPerson: str(b, "contactPerson", { max: 160 }),
    email: email(b, "email"),
    phone: phone(b, "phone"),
    address: str(b, "address", { max: 400 }),
    taxId: str(b, "taxId", { max: 40 }),
    notes: str(b, "notes", { max: 4000 }),
  });
}

export const clientsRouter = Router();
clientsRouter.use(requireAuth, requirePermission("clients"));

/** List or search (?q=) the user's clients, A–Z, with matter and overdue counts. Paged by ?cursor=. */
clientsRouter.get(
  "/",
  handle(async (req, res) => {
    const c = ctx(req);
    const visible = spaceVisibleWhere(c);
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined;
    const where: Prisma.ClientWhereInput = {
      firmId: c.firmId,
      ...(q
        ? {
            OR: ["name", "contactPerson", "email", "phone"].map((field) => ({
              [field]: { contains: q, mode: "insensitive" as const },
            })),
          }
        : {}),
    };
    const rows = await prisma.client.findMany({
      where,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: PAGE + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { _count: { select: { spaces: true } } },
    });
    const page = rows.slice(0, PAGE);

    const ids = page.map((c) => c.id);
    const [open, overdue] = ids.length
      ? await Promise.all([
          prisma.space.groupBy({ by: ["clientId"], where: { AND: [visible, { clientId: { in: ids }, status: "open" }] }, _count: true }),
          prisma.reminder.findMany({
            where: { status: "open", dueAt: { lt: new Date() }, space: { AND: [visible, { clientId: { in: ids } }] } },
            select: { space: { select: { clientId: true } } },
          }),
        ])
      : [[], []];
    const openBy = new Map(open.map((g) => [g.clientId, g._count]));
    const overdueBy = new Map<string, number>();
    for (const r of overdue) overdueBy.set(r.space.clientId!, (overdueBy.get(r.space.clientId!) ?? 0) + 1);

    res.json({
      clients: page.map(({ _count, ...c }) => ({
        ...c,
        matters: _count.spaces,
        openMatters: openBy.get(c.id) ?? 0,
        overdueReminders: overdueBy.get(c.id) ?? 0,
      })),
      nextCursor: rows.length > PAGE ? page.at(-1)!.id : null,
    });
  })
);

clientsRouter.post(
  "/",
  handle(async (req, res) => {
    const fields = clientFields(req.body ?? {}, true);
    const client = await prisma.client.create({ data: { ...fields, name: fields.name!, firmId: ctx(req).firmId, userId: ctx(req).userId } });
    res.status(201).json(client);
  })
);

/** One client with their matters (and each matter's next date) and open reminders. */
clientsRouter.get(
  "/:id",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const client = await prisma.client.findFirst({ where: { id: req.params.id, firmId: c.firmId } });
    if (!client) throw new NotFoundError("Client not found");

    const spaces = await prisma.space.findMany({
      where: { AND: [spaceVisibleWhere(c), { clientId: client.id }] },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, matterNumber: true, status: true, court: true, caseNumber: true },
    });
    const spaceIds = spaces.map((s) => s.id);
    const now = new Date();
    const reminders = spaceIds.length
      ? await prisma.reminder.findMany({
          where: { spaceId: { in: spaceIds }, status: "open" },
          orderBy: { dueAt: "asc" },
          take: 50,
          select: { id: true, title: true, kind: true, dueAt: true, allDay: true, spaceId: true },
        })
      : [];
    const names = new Map(spaces.map((s) => [s.id, s.name]));

    res.json({
      ...client,
      matters: spaces.map((s) => {
        const next = reminders.find((r) => r.spaceId === s.id && r.dueAt >= now) ?? null;
        const overdue = reminders.filter((r) => r.spaceId === s.id && r.dueAt < now).length;
        return { ...s, nextReminder: next, overdueReminders: overdue };
      }),
      reminders: reminders.map((r) => ({ ...r, spaceName: names.get(r.spaceId) ?? "" })),
    });
  })
);

clientsRouter.patch(
  "/:id",
  handle<{ id: string }>(async (req, res) => {
    const data = clientFields(req.body ?? {}, false);
    const { count } = await prisma.client.updateMany({ where: { id: req.params.id, firmId: ctx(req).firmId }, data });
    if (!count) throw new NotFoundError("Client not found");
    res.json(await prisma.client.findUnique({ where: { id: req.params.id } }));
  })
);

/** Delete a client. Their matters stay, unlinked (Space.clientId is ON DELETE SET NULL). */
clientsRouter.delete(
  "/:id",
  handle<{ id: string }>(async (req, res) => {
    const client = await prisma.client.findFirst({ where: { id: req.params.id, firmId: ctx(req).firmId }, include: { _count: { select: { spaces: true } } } });
    if (!client) throw new NotFoundError("Client not found");
    await prisma.client.delete({ where: { id: client.id } });
    res.json({ success: true, unlinkedMatters: client._count.spaces });
  })
);
