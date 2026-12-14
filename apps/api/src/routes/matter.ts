import { Router, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import { prisma } from "../lib/prisma.js";
import { ALL_DAY_HOUR, REMINDER_KINDS, isYmd, syncAlerts, zonedTime } from "../lib/reminders.js";
import { NotFoundError, ValidationError, bool, date, defined, email, offsets, oneOf, phone, str } from "../lib/validate.js";
import { resolveClientId } from "./clients.js";
import { ctx, resolveMemberId } from "../lib/access.js";
import { buildChronology, renderChronologyPdf } from "../lib/chronology.js";
import { clientUpdate } from "../lib/clientUpdate.js";
import { sendPdf } from "../lib/pdfStream.js";

/**
 * Matter management inside a space: details, parties, reminders and tasks.
 * Mounted behind loadSpace (routes/spaces.ts), so req.params.id is a matter the user can see.
 * Every child lookup is `where: { id, spaceId }`: an id from another space is a 404.
 */

type P = { id: string; itemId?: string };
type Handler = (req: Request<P>, res: Response) => Promise<void>;

/** Express 5 forwards rejected promises; this also turns ValidationError into a 400. */
const h =
  (fn: Handler): RequestHandler<P> =>
  async (req, res, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof ValidationError) res.status(400).json({ error: err.message });
      else if (err instanceof NotFoundError) res.status(404).json({ error: err.message });
      else next(err);
    }
  };

const notFound = (res: Response, what: string) => res.status(404).json({ error: `${what} not found` });

/** Add the source document's name to suggestion rows, so the UI can open it at the page. */
async function withSourceNames<T extends { sourceDocumentId: string | null }>(spaceId: string, rows: T[]) {
  const ids = [...new Set(rows.map((r) => r.sourceDocumentId).filter((x): x is string => !!x))];
  const docs = ids.length
    ? await prisma.document.findMany({ where: { id: { in: ids }, spaceId }, select: { id: true, name: true } })
    : [];
  const names = new Map(docs.map((d) => [d.id, d.name]));
  return rows.map((r) => ({ ...r, sourceDocumentName: r.sourceDocumentId ? (names.get(r.sourceDocumentId) ?? null) : null }));
}

export const MATTER_STATUSES = ["open", "on_hold", "closed"] as const;
export const PARTY_ROLES = ["client", "opposing_party", "opposing_counsel", "our_counsel", "witness", "expert", "other"] as const;

/* ---------- Matter details ---------- */

export const matterRouter = Router({ mergeParams: true });

const matterSelect = {
  id: true,
  name: true,
  createdAt: true,
  matterNumber: true,
  clientId: true,
  client: { select: { id: true, name: true, type: true } },
  /** Access: restricted matters are seen only by members, the creator and admins. */
  restricted: true,
  userId: true,
  members: { select: { user: { select: { id: true, name: true, email: true } } } },
  practiceArea: true,
  status: true,
  openedAt: true,
  description: true,
  court: true,
  caseNumber: true,
  judge: true,
} as const;

matterRouter.get(
  "/",
  h(async (req, res) => {
    res.json(await prisma.space.findUnique({ where: { id: req.params.id }, select: matterSelect }));
  })
);

matterRouter.patch(
  "/",
  h(async (req, res) => {
    const b = req.body ?? {};
    const data = defined({
      name: str(b, "name", { max: 120 }) ?? undefined, // name can be changed, never cleared
      matterNumber: str(b, "matterNumber", { max: 60 }),
      clientId: await resolveClientId(ctx(req).firmId, b.clientId),
      practiceArea: str(b, "practiceArea", { max: 80 }),
      status: oneOf(b, "status", MATTER_STATUSES),
      openedAt: date(b, "openedAt"),
      description: str(b, "description", { max: 4000 }),
      court: str(b, "court", { max: 160 }),
      caseNumber: str(b, "caseNumber", { max: 80 }),
      judge: str(b, "judge", { max: 160 }),
    });
    res.json(await prisma.space.update({ where: { id: req.params.id }, data, select: matterSelect }));
  })
);

/* ---------- List of dates, client updates ---------- */

/** The matter's chronology: hearings with outcomes, deadlines, and dated notes. */
matterRouter.get(
  "/list-of-dates",
  h(async (req, res) => {
    res.json(await buildChronology(req.params.id, ctx(req).timeZone));
  })
);

matterRouter.get(
  "/list-of-dates.pdf",
  h(async (req, res) => {
    const c = ctx(req);
    const [ch, firm] = await Promise.all([
      buildChronology(req.params.id, c.timeZone),
      prisma.firm.findUniqueOrThrow({ where: { id: c.firmId }, select: { name: true } }),
    ]);
    sendPdf(res, await renderChronologyPdf(ch, firm.name), `List of Dates - ${ch.matter.name}.pdf`);
  })
);

/** WhatsApp text about a hearing for the matter's client; the app opens wa.me, the user sends. */
matterRouter.get(
  "/hearings/:itemId/client-update",
  h(async (req, res) => {
    res.json(await clientUpdate(ctx(req), req.params.id, req.params.itemId!));
  })
);

/* ---------- Parties ---------- */

export const partiesRouter = Router({ mergeParams: true });

function partyFields(b: Record<string, unknown>, creating: boolean) {
  return defined({
    role: oneOf(b, "role", PARTY_ROLES, creating),
    name: str(b, "name", { max: 160, required: creating }) ?? undefined,
    organisation: str(b, "organisation", { max: 160 }),
    email: email(b, "email"),
    phone: phone(b, "phone"),
    address: str(b, "address", { max: 400 }),
    notes: str(b, "notes", { max: 4000 }),
  });
}

partiesRouter.get(
  "/",
  h(async (req, res) => {
    const rows = await prisma.party.findMany({
      where: { spaceId: req.params.id, status: { in: ["active", "suggested"] } },
      orderBy: [{ role: "asc" }, { name: "asc" }],
    });
    res.json(await withSourceNames(req.params.id, rows));
  })
);

partiesRouter.post(
  "/",
  h(async (req, res) => {
    const fields = partyFields(req.body ?? {}, true);
    const party = await prisma.party.create({
      data: { ...fields, role: fields.role!, name: fields.name!, spaceId: req.params.id },
    });
    res.status(201).json(party);
  })
);

partiesRouter.patch(
  "/:itemId",
  h(async (req, res) => {
    const data = partyFields(req.body ?? {}, false);
    const { count } = await prisma.party.updateMany({ where: { id: req.params.itemId, spaceId: req.params.id }, data });
    if (!count) return void notFound(res, "Party");
    res.json(await prisma.party.findUnique({ where: { id: req.params.itemId } }));
  })
);

/** Accept a suggestion (optionally with edits from the confirm sheet), or dismiss it. */
partiesRouter.post(
  "/:itemId/confirm",
  h(async (req, res) => {
    const data = partyFields(req.body ?? {}, false);
    const { count } = await prisma.party.updateMany({
      where: { id: req.params.itemId, spaceId: req.params.id, status: "suggested" },
      data: { ...data, status: "active" },
    });
    if (!count) return void notFound(res, "Suggestion");
    res.json(await prisma.party.findUnique({ where: { id: req.params.itemId } }));
  })
);

partiesRouter.post(
  "/:itemId/dismiss",
  h(async (req, res) => {
    // Dismissed rows are kept (without the quote) so the same suggestion is not offered again.
    const { count } = await prisma.party.updateMany({
      where: { id: req.params.itemId, spaceId: req.params.id, status: "suggested" },
      data: { status: "dismissed", sourceQuote: null },
    });
    if (!count) return void notFound(res, "Suggestion");
    res.json({ success: true });
  })
);

partiesRouter.delete(
  "/:itemId",
  h(async (req, res) => {
    const { count } = await prisma.party.deleteMany({ where: { id: req.params.itemId, spaceId: req.params.id } });
    if (!count) return void notFound(res, "Party");
    res.json({ success: true });
  })
);

/* ---------- Reminders ---------- */

export const remindersRouter = Router({ mergeParams: true });

/**
 * Due time from the body. All-day reminders send `date` as YYYY-MM-DD and are placed at
 * ALL_DAY_HOUR in the user's time zone; timed reminders send `dueAt` as an ISO instant.
 */
async function dueFields(req: Request<P>, creating: boolean) {
  const b = req.body ?? {};
  const allDay = bool(b, "allDay");
  if (allDay) {
    if (!isYmd(b.date)) throw new ValidationError("date (YYYY-MM-DD) is required for an all-day reminder");
    return { allDay: true, dueAt: zonedTime(b.date, ALL_DAY_HOUR, 0, ctx(req).timeZone) };
  }
  const dueAt = date(b, "dueAt", creating && allDay === undefined) ?? undefined;
  if (allDay === false && !dueAt) throw new ValidationError("dueAt is required");
  return defined({ allDay, dueAt });
}

async function reminderFields(req: Request<P>, creating: boolean) {
  const b = req.body ?? {};
  return {
    ...defined({
      title: str(b, "title", { max: 200, required: creating }) ?? undefined,
      notes: str(b, "notes", { max: 4000 }),
      kind: oneOf(b, "kind", REMINDER_KINDS),
      alertOffsets: offsets(b, "alertOffsets"),
      assigneeId: await resolveMemberId(ctx(req).firmId, b.assigneeId),
    }),
    ...(await dueFields(req, creating)),
  };
}

remindersRouter.get(
  "/",
  h(async (req, res) => {
    const rows = await prisma.reminder.findMany({
      where: { spaceId: req.params.id, status: { in: ["open", "done", "suggested"] } },
      orderBy: { dueAt: "asc" },
      include: { assignee: { select: { id: true, name: true, email: true } } },
    });
    res.json(await withSourceNames(req.params.id, rows));
  })
);

remindersRouter.post(
  "/",
  h(async (req, res) => {
    const fields = await reminderFields(req, true);
    if (!fields.dueAt) throw new ValidationError("dueAt is required");
    const reminder = await prisma.$transaction(async (tx) => {
      const r = await tx.reminder.create({
        // Assigned to whoever adds it unless they pick someone; alerts go to the assignee.
        data: { assigneeId: ctx(req).userId, ...fields, title: fields.title!, dueAt: fields.dueAt!, spaceId: req.params.id },
      });
      await syncAlerts(tx, r.id);
      return r;
    });
    res.status(201).json(reminder);
  })
);

/** Update fields and/or status, then rebuild the alerts. `to` limits which statuses may change. */
async function changeReminder(
  req: Request<P>,
  res: Response,
  opts: { from?: string[]; status?: string; edit?: boolean }
) {
  const fields = opts.edit ? await reminderFields(req, false) : {};
  const status = opts.status;
  const updated = await prisma.$transaction(async (tx) => {
    const { count } = await tx.reminder.updateMany({
      where: { id: req.params.itemId, spaceId: req.params.id, ...(opts.from ? { status: { in: opts.from } } : {}) },
      data: {
        ...fields,
        ...(status ? { status, completedAt: status === "done" ? new Date() : null } : {}),
        ...(status === "dismissed" ? { sourceQuote: null } : {}),
      },
    });
    if (!count) return null;
    await syncAlerts(tx, req.params.itemId!);
    return tx.reminder.findUnique({ where: { id: req.params.itemId } });
  });
  if (!updated) return void notFound(res, opts.from?.includes("suggested") ? "Suggestion" : "Reminder");
  res.json(updated);
}

remindersRouter.patch("/:itemId", h((req, res) => changeReminder(req, res, { edit: true, from: ["open", "done"] })));
remindersRouter.post("/:itemId/complete", h((req, res) => changeReminder(req, res, { from: ["open"], status: "done" })));
remindersRouter.post("/:itemId/reopen", h((req, res) => changeReminder(req, res, { from: ["done"], status: "open" })));
remindersRouter.post(
  "/:itemId/confirm",
  h((req, res) => changeReminder(req, res, { from: ["suggested"], status: "open", edit: true }))
);
remindersRouter.post("/:itemId/dismiss", h((req, res) => changeReminder(req, res, { from: ["suggested"], status: "dismissed" })));

remindersRouter.delete(
  "/:itemId",
  h(async (req, res) => {
    const { count } = await prisma.reminder.deleteMany({ where: { id: req.params.itemId, spaceId: req.params.id } });
    if (!count) return void notFound(res, "Reminder");
    res.json({ success: true });
  })
);

/* ---------- Tasks ---------- */

export const tasksRouter = Router({ mergeParams: true });

tasksRouter.get(
  "/",
  h(async (req, res) => {
    res.json(await prisma.task.findMany({ where: { spaceId: req.params.id }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }));
  })
);

tasksRouter.post(
  "/",
  h(async (req, res) => {
    const title = str(req.body ?? {}, "title", { max: 300, required: true })!;
    const last = await prisma.task.findFirst({ where: { spaceId: req.params.id }, orderBy: { position: "desc" } });
    res.status(201).json(await prisma.task.create({ data: { title, spaceId: req.params.id, position: (last?.position ?? -1) + 1 } }));
  })
);

/** New order: the full list of this space's task ids. */
tasksRouter.post(
  "/reorder",
  h(async (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === "string")) throw new ValidationError("ids must be a list");
    await prisma.$transaction(
      ids.map((id: string, position: number) =>
        prisma.task.updateMany({ where: { id, spaceId: req.params.id }, data: { position } })
      )
    );
    res.json({ success: true });
  })
);

tasksRouter.patch(
  "/:itemId",
  h(async (req, res) => {
    const b = req.body ?? {};
    const done = bool(b, "done");
    const data = defined({
      title: str(b, "title", { max: 300 }) ?? undefined,
      done,
      doneAt: done === undefined ? undefined : done ? new Date() : null,
    });
    const { count } = await prisma.task.updateMany({ where: { id: req.params.itemId, spaceId: req.params.id }, data });
    if (!count) return void notFound(res, "Task");
    res.json(await prisma.task.findUnique({ where: { id: req.params.itemId } }));
  })
);

tasksRouter.delete(
  "/:itemId",
  h(async (req, res) => {
    const { count } = await prisma.task.deleteMany({ where: { id: req.params.itemId, spaceId: req.params.id } });
    if (!count) return void notFound(res, "Task");
    res.json({ success: true });
  })
);
