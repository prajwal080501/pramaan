import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { idempotent } from "../middleware/idempotency.js";
import { can, ctx, ForbiddenError, requirePermission, spaceVisibleWhere, todayIn, type Ctx } from "../lib/access.js";
import { ConflictError, NotFoundError, ValidationError, oneOf, str } from "../lib/validate.js";
import { isYmd, syncAlerts, zonedTime, ALL_DAY_HOUR } from "../lib/reminders.js";
import { diaryDay, dayDate, notesVisibleWhere, type Scope } from "../lib/diary/day.js";
import { OUTCOMES, parseCapture, type MatterCandidate } from "../lib/diary/parse.js";
import { openHearingFor, recordOutcome, recordWithoutHearing } from "../lib/diary/outcome.js";
import { renderDiaryPdf } from "../lib/diary/pdf.js";
import { CALENDAR_MAX_DAYS, diaryCalendar } from "../lib/diary/calendar.js";

/**
 * The daily diary: the court board, what is due, notes, one-tap hearing outcomes and Quick
 * Capture. Every reminder and matter lookup goes through spaceVisibleWhere; a note without a
 * matter is private to its author. No LLM calls: parsing is rules (lib/diary/parse.ts).
 */
export const diaryRouter = Router();
diaryRouter.use(requireAuth, requirePermission("matters.view"));

type Handler = (req: Request, res: Response) => Promise<void>;
const h =
  (fn: Handler): RequestHandler =>
  async (req, res, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof ValidationError) res.status(400).json({ error: err.message });
      else if (err instanceof NotFoundError) res.status(404).json({ error: err.message });
      else if (err instanceof ForbiddenError) res.status(403).json({ error: err.message });
      else if (err instanceof ConflictError) res.status(409).json({ error: err.message });
      else next(err);
    }
  };

const scopeOf = (v: unknown): Scope => (v === "mine" ? "mine" : "firm");
const dayOf = (c: Ctx, v: unknown) => {
  if (v === undefined || v === "" || v === "today") return todayIn(c.timeZone);
  if (!isYmd(v)) throw new ValidationError("date must be YYYY-MM-DD");
  return v;
};
const time = (b: Record<string, unknown>, key: string) => {
  const v = b[key];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new ValidationError(`${key} must be HH:MM`);
  return v;
};
const ymd = (b: Record<string, unknown>, key: string) => {
  const v = b[key];
  if (v === undefined || v === null || v === "") return undefined;
  if (!isYmd(v)) throw new ValidationError(`${key} must be YYYY-MM-DD`);
  return v;
};
const needs = (c: Ctx, action: "matters") => {
  if (!can(c.role, action)) throw new ForbiddenError("Your role can't do this");
};

/** A matter id from the body: one the user can see, else 404. */
async function visibleSpace(c: Ctx, raw: unknown): Promise<string | null> {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new NotFoundError("Matter not found");
  const s = await prisma.space.findFirst({ where: { id: raw, ...spaceVisibleWhere(c) }, select: { id: true } });
  if (!s) throw new NotFoundError("Matter not found");
  return s.id;
}

/* ---------- The day ---------- */

diaryRouter.get(
  "/",
  h(async (req, res) => {
    const c = ctx(req);
    res.json(await diaryDay(c, dayOf(c, req.query.date), scopeOf(req.query.scope)));
  })
);

/** Days from..to (at most CALENDAR_MAX_DAYS): hearings per day with matter and court, counts of what is due and notes. */
diaryRouter.get(
  "/calendar",
  h(async (req, res) => {
    const c = ctx(req);
    const { from, to } = req.query;
    if (!isYmd(from) || !isYmd(to)) throw new ValidationError("from and to must be YYYY-MM-DD");
    const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (span < 0 || span >= CALENDAR_MAX_DAYS) throw new ValidationError(`from..to must be 1 to ${CALENDAR_MAX_DAYS} days`);
    res.json(await diaryCalendar(c, from, to, scopeOf(req.query.scope)));
  })
);

diaryRouter.get(
  "/:date/pdf",
  h(async (req, res) => {
    const c = ctx(req);
    const day = dayOf(c, req.params.date);
    const data = await diaryDay(c, day, scopeOf(req.query.scope));
    const firm = await prisma.firm.findUniqueOrThrow({ where: { id: c.firmId }, select: { name: true } });
    const pdf = await renderDiaryPdf(data, firm.name, c.timeZone);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="diary-${day}.pdf"`);
    res.send(pdf);
  })
);

/* ---------- Notes ---------- */

const noteInclude = {
  author: { select: { id: true, name: true, email: true } },
  space: { select: { id: true, name: true, matterNumber: true } },
} as const;

diaryRouter.post(
  "/notes",
  h(async (req, res) => {
    const c = ctx(req);
    const b = req.body ?? {};
    const text = str(b, "text", { max: 4000, required: true })!;
    const day = dayOf(c, b.date);
    let spaceId = await visibleSpace(c, b.spaceId);
    let reminderId: string | null = null;
    if (b.reminderId) {
      const r = await prisma.reminder.findFirst({
        where: { id: String(b.reminderId), space: spaceVisibleWhere(c), ...(spaceId ? { spaceId } : {}) },
        select: { id: true, spaceId: true },
      });
      if (!r) throw new NotFoundError("Reminder not found");
      reminderId = r.id;
      spaceId = r.spaceId;
    }
    const note = await prisma.diaryNote.create({
      data: { firmId: c.firmId, authorId: c.userId, date: dayDate(day), spaceId, reminderId, kind: "note", text },
      include: noteInclude,
    });
    res.status(201).json(note);
  })
);

/** A note the user can read, else 404; editing is for its author, deleting for the author or an admin. */
async function findNote(c: Ctx, id: string, forDelete: boolean) {
  const note = await prisma.diaryNote.findFirst({ where: { id, ...notesVisibleWhere(c, "firm") } });
  if (!note) throw new NotFoundError("Note not found");
  if (note.authorId !== c.userId && !(forDelete && c.role === "admin")) {
    throw new ForbiddenError(forDelete ? "Only the author or an admin can delete this note" : "Only the author can edit this note");
  }
  return note;
}

diaryRouter.patch(
  "/notes/:id",
  h(async (req, res) => {
    const c = ctx(req);
    const note = await findNote(c, String(req.params.id), false);
    const b = req.body ?? {};
    const text = str(b, "text", { max: 4000, required: true })!;
    const spaceId = b.spaceId === undefined ? undefined : await visibleSpace(c, b.spaceId);
    const updated = await prisma.diaryNote.update({
      where: { id: note.id },
      data: { text, ...(spaceId !== undefined ? { spaceId, ...(spaceId !== note.spaceId ? { reminderId: null } : {}) } : {}) },
      include: noteInclude,
    });
    res.json(updated);
  })
);

diaryRouter.delete(
  "/notes/:id",
  h(async (req, res) => {
    const note = await findNote(ctx(req), String(req.params.id), true);
    await prisma.diaryNote.delete({ where: { id: note.id } });
    res.status(204).end();
  })
);

/* ---------- Hearing outcomes ---------- */

diaryRouter.post(
  "/hearings/:id/outcome",
  idempotent,
  h(async (req, res) => {
    const c = ctx(req);
    needs(c, "matters");
    const b = req.body ?? {};
    const result = await recordOutcome(c, String(req.params.id), {
      outcome: oneOf(b, "outcome", OUTCOMES, true)!,
      nextDate: ymd(b, "nextDate"),
      nextTime: time(b, "nextTime"),
      note: str(b, "note", { max: 500 }) ?? undefined,
    });
    res.status(201).json(result);
  })
);

/* ---------- Quick Capture ---------- */

/** The matters a line may refer to: open and on-hold ones the user can see. */
async function candidates(c: Ctx): Promise<MatterCandidate[]> {
  const rows = await prisma.space.findMany({
    where: { ...spaceVisibleWhere(c), status: { not: "closed" } },
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: {
      id: true,
      name: true,
      matterNumber: true,
      caseNumber: true,
      client: { select: { name: true } },
      parties: { where: { status: "active" }, select: { name: true }, take: 20 },
    },
  });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    matterNumber: s.matterNumber,
    caseNumber: s.caseNumber,
    clientName: s.client?.name ?? null,
    parties: s.parties.map((p) => p.name),
  }));
}

/**
 * Preview only, nothing is written: intent, date, time and up to three matters, each with the
 * open hearing an outcome would be recorded against.
 */
diaryRouter.post(
  "/parse",
  h(async (req, res) => {
    const c = ctx(req);
    const text = str(req.body ?? {}, "text", { max: 1000, required: true })!;
    const today = todayIn(c.timeZone);
    const parsed = parseCapture(text, today, await candidates(c));
    const matches = await Promise.all(
      parsed.matches.map(async (m) => ({ ...m, hearing: await openHearingFor(c, m.id, today) }))
    );
    res.json({ ...parsed, today, matches });
  })
);

/**
 * Save a confirmed capture. The client sends back the preview, possibly edited (another matter,
 * another date). A note needs nothing else; a reminder or an outcome needs a matter.
 */
diaryRouter.post(
  "/capture",
  idempotent,
  h(async (req, res) => {
    const c = ctx(req);
    const b = req.body ?? {};
    const text = str(b, "text", { max: 1000, required: true })!;
    const intent = oneOf(b, "intent", ["note", "reminder", "adjournment", "outcome"] as const, true)!;
    const date = ymd(b, "date");
    const at = time(b, "time");
    const day = dayOf(c, b.day);
    const spaceId = await visibleSpace(c, b.spaceId);

    if (intent === "note") {
      const note = await prisma.diaryNote.create({
        data: { firmId: c.firmId, authorId: c.userId, date: dayDate(day), spaceId, kind: "note", text },
        include: noteInclude,
      });
      res.status(201).json({ intent, note });
      return;
    }

    needs(c, "matters");
    if (!spaceId) throw new ValidationError("Pick a matter");

    if (intent === "reminder") {
      if (!date) throw new ValidationError("Pick a date");
      const [hh, mm] = (at ?? "").split(":").map(Number);
      const reminder = await prisma.$transaction(async (tx) => {
        const r = await tx.reminder.create({
          data: {
            spaceId,
            title: text.slice(0, 200),
            kind: "deadline",
            allDay: !at,
            dueAt: at ? zonedTime(date, hh, mm, c.timeZone) : zonedTime(date, ALL_DAY_HOUR, 0, c.timeZone),
            assigneeId: c.userId,
          },
        });
        await syncAlerts(tx, r.id);
        return r;
      });
      res.status(201).json({ intent, reminder });
      return;
    }

    const outcome = oneOf(b, "outcome", OUTCOMES) ?? (intent === "adjournment" ? "adjourned" : undefined);
    if (!outcome) throw new ValidationError("outcome is required");
    if (intent === "adjournment" && !date) throw new ValidationError("Pick the next date");
    const input = { outcome, nextDate: date, nextTime: at, note: str(b, "purpose", { max: 200 }) ?? undefined };

    let hearingId: string | null = null;
    if (b.hearingId) {
      const hr = await prisma.reminder.findFirst({
        where: { id: String(b.hearingId), spaceId, kind: "hearing", status: "open" },
        select: { id: true },
      });
      if (!hr) throw new NotFoundError("Hearing not found");
      hearingId = hr.id;
    } else {
      hearingId = (await openHearingFor(c, spaceId, todayIn(c.timeZone)))?.id ?? null;
    }
    const result = hearingId
      ? await recordOutcome(c, hearingId, input)
      : await recordWithoutHearing(c, spaceId, day, input);
    res.status(201).json({ intent, ...result });
  })
);
