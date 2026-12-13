import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { spaceVisibleWhere, type Ctx } from "../access.js";
import { ALL_DAY_HOUR, syncAlerts, zonedTime } from "../reminders.js";
import { ConflictError, NotFoundError, ValidationError } from "../validate.js";
import { dayDate, localDay } from "./day.js";
import { addDays, type Outcome } from "./parse.js";

type Tx = Prisma.TransactionClient;

export const OUTCOME_LABEL: Record<Outcome, string> = {
  adjourned: "Adjourned",
  heard: "Heard",
  reserved: "Order reserved",
  disposed: "Disposed",
  not_reached: "Not reached",
};

const longDate = (day: string) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(dayDate(day));

export interface OutcomeInput {
  outcome: Outcome;
  /** YYYY-MM-DD of the next hearing; required for "adjourned". */
  nextDate?: string;
  /** HH:MM; without it the next hearing keeps this one's time of day. */
  nextTime?: string;
  /** What the next date is for, or anything else worth keeping ("for arguments"). */
  note?: string;
}

/** When the next hearing falls: an explicit time, else the same clock time as before, else all day. */
function nextDue(day: string, time: string | undefined, prev: { dueAt: Date; allDay: boolean } | null, tz: string) {
  if (time) {
    const [h, m] = time.split(":").map(Number);
    return { allDay: false, dueAt: zonedTime(day, h, m, tz) };
  }
  if (prev && !prev.allDay) {
    const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .format(prev.dueAt)
      .split(":")
      .map(Number);
    return { allDay: false, dueAt: zonedTime(day, h, m, tz) };
  }
  return { allDay: true, dueAt: zonedTime(day, ALL_DAY_HOUR, 0, tz) };
}

function outcomeText(input: OutcomeInput) {
  return [OUTCOME_LABEL[input.outcome], input.nextDate && `next date ${longDate(input.nextDate)}`, input.note].filter(Boolean).join(" · ");
}

/** The next hearing on a matter: same alerts and assignee as the one it follows. One per matter per day. */
async function createNextHearing(
  tx: Tx,
  c: Ctx,
  spaceId: string,
  input: OutcomeInput,
  prev: { title: string; dueAt: Date; allDay: boolean; alertOffsets: number[]; assigneeId: string | null } | null
) {
  // Already in the diary for that day (entered by hand, or recorded twice): keep the one hearing.
  const existing = await tx.reminder.findFirst({
    where: {
      spaceId,
      kind: "hearing",
      status: "open",
      dueAt: { gte: zonedTime(input.nextDate!, 0, 0, c.timeZone), lt: zonedTime(addDays(input.nextDate!, 1), 0, 0, c.timeZone) },
    },
  });
  if (existing) return existing;
  const due = nextDue(input.nextDate!, input.nextTime, prev, c.timeZone);
  const title = input.note ? `Hearing: ${input.note}`.slice(0, 200) : prev?.title ?? "Hearing";
  const next = await tx.reminder.create({
    data: {
      spaceId,
      title,
      kind: "hearing",
      ...due,
      ...(prev ? { alertOffsets: prev.alertOffsets } : {}),
      assigneeId: prev ? prev.assigneeId : c.userId,
    },
  });
  await syncAlerts(tx, next.id);
  return next;
}

/**
 * Record what happened at a hearing, in one transaction: the hearing is marked done with its
 * outcome (so it shows in Billing → Ready to bill), the next hearing is created when there is a
 * next date, and an outcome note goes in the diary. Only an open hearing can be recorded; a second
 * attempt is a 409, so a retried tap can't create two next hearings.
 */
export async function recordOutcome(c: Ctx, hearingId: string, input: OutcomeInput) {
  if (input.outcome === "adjourned" && !input.nextDate) throw new ValidationError("Pick the next date");
  const h = await prisma.reminder.findFirst({
    where: { id: hearingId, kind: "hearing", space: spaceVisibleWhere(c) },
    select: { id: true, spaceId: true, title: true, dueAt: true, allDay: true, alertOffsets: true, assigneeId: true, status: true },
  });
  if (!h) throw new NotFoundError("Hearing not found");

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.reminder.updateMany({
      where: { id: h.id, status: "open" },
      data: { status: "done", completedAt: new Date(), outcome: input.outcome },
    });
    if (!count) throw new ConflictError("This hearing's outcome is already recorded");
    await syncAlerts(tx, h.id);
    const next = input.nextDate ? await createNextHearing(tx, c, h.spaceId, input, h) : null;
    const note = await tx.diaryNote.create({
      data: {
        firmId: c.firmId,
        authorId: c.userId,
        date: dayDate(localDay(h.dueAt, c.timeZone)),
        spaceId: h.spaceId,
        reminderId: h.id,
        kind: "outcome",
        text: outcomeText(input),
      },
    });
    const hearing = await tx.reminder.findUniqueOrThrow({ where: { id: h.id } });
    return { hearing, next, note };
  });
}

/**
 * An outcome on a matter with no open hearing in the diary (it was never entered): the note,
 * and the next hearing if there is a next date.
 */
export async function recordWithoutHearing(c: Ctx, spaceId: string, day: string, input: OutcomeInput) {
  return prisma.$transaction(async (tx) => {
    const next = input.nextDate ? await createNextHearing(tx, c, spaceId, input, null) : null;
    const note = await tx.diaryNote.create({
      data: { firmId: c.firmId, authorId: c.userId, date: dayDate(day), spaceId, kind: "outcome", text: outcomeText(input) },
    });
    return { hearing: null, next, note };
  });
}

/** The hearing an outcome most likely belongs to: the latest open one on the matter up to today. */
export async function openHearingFor(c: Ctx, spaceId: string, today: string) {
  return prisma.reminder.findFirst({
    where: { spaceId, kind: "hearing", status: "open", dueAt: { lt: zonedTime(addDays(today, 1), 0, 0, c.timeZone) }, space: spaceVisibleWhere(c) },
    orderBy: { dueAt: "desc" },
    select: { id: true, title: true, dueAt: true, allDay: true },
  });
}
