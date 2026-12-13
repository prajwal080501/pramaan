import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { spaceVisibleWhere, todayIn, type Ctx } from "../access.js";
import { zonedTime } from "../reminders.js";
import { addDays } from "./parse.js";

/**
 * One day of the diary for one person: the court board (hearings grouped by court), what is due,
 * hearings still waiting for an outcome, the day's notes, and counts for the date strip.
 * Shared by the page, the printed day sheet and the morning brief, so they always agree.
 * Everything is limited to matters the person can see; notes without a matter are private.
 */

export type Scope = "mine" | "firm";

/** A diary day is stored as 00:00 UTC of that calendar date. */
export const dayDate = (day: string) => new Date(`${day}T00:00:00Z`);
export const localDay = (at: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);

const spaceSelect = {
  id: true,
  name: true,
  matterNumber: true,
  caseNumber: true,
  court: true,
  judge: true,
  client: { select: { id: true, name: true } },
} satisfies Prisma.SpaceSelect;
const person = { select: { id: true, name: true, email: true } } as const;
const reminderSelect = {
  id: true,
  title: true,
  kind: true,
  dueAt: true,
  allDay: true,
  status: true,
  outcome: true,
  assignee: person,
  space: { select: spaceSelect },
} satisfies Prisma.ReminderSelect;

/** Notes this person may read: their own private notes, and notes on matters they can see. */
export function notesVisibleWhere(c: Ctx, scope: Scope): Prisma.DiaryNoteWhereInput {
  return {
    firmId: c.firmId,
    OR: [{ spaceId: null, authorId: c.userId }, { spaceId: { not: null }, space: spaceVisibleWhere(c) }],
    ...(scope === "mine" ? { authorId: c.userId } : {}),
  };
}

export async function diaryDay(c: Ctx, day: string, scope: Scope) {
  const tz = c.timeZone;
  const today = todayIn(tz);
  const start = zonedTime(day, 0, 0, tz);
  const end = zonedTime(addDays(day, 1), 0, 0, tz);
  const mine: Prisma.ReminderWhereInput = scope === "mine" ? { assigneeId: c.userId } : {};
  const base: Prisma.ReminderWhereInput = { space: spaceVisibleWhere(c), ...mine };

  const stripFrom = zonedTime(addDays(day, -14), 0, 0, tz);
  const stripTo = zonedTime(addDays(day, 15), 0, 0, tz);

  const [hearings, dueToday, overdue, pending, notes, stripReminders, stripNotes] = await Promise.all([
    prisma.reminder.findMany({
      where: { ...base, kind: "hearing", status: { in: ["open", "done"] }, dueAt: { gte: start, lt: end } },
      orderBy: { dueAt: "asc" },
      select: reminderSelect,
    }),
    prisma.reminder.findMany({
      where: { ...base, kind: { not: "hearing" }, status: { in: ["open", "done"] }, dueAt: { gte: start, lt: end } },
      orderBy: { dueAt: "asc" },
      select: reminderSelect,
    }),
    // Overdue and "what happened?" are about now, so only on today's page.
    prisma.reminder.findMany({
      where: { ...base, kind: { not: "hearing" }, status: "open", dueAt: { lt: start } },
      orderBy: { dueAt: "asc" },
      take: day === today ? 50 : 0,
      select: reminderSelect,
    }),
    // Earlier hearings (last 60 days) with no outcome yet: "what happened?"
    prisma.reminder.findMany({
      where: { ...base, kind: "hearing", status: "open", dueAt: { lt: start, gte: zonedTime(addDays(day, -60), 0, 0, tz) } },
      orderBy: { dueAt: "desc" },
      take: day === today ? 30 : 0,
      select: reminderSelect,
    }),
    prisma.diaryNote.findMany({
      where: { ...notesVisibleWhere(c, scope), date: dayDate(day) },
      orderBy: { createdAt: "asc" },
      include: { author: person, space: { select: { id: true, name: true, matterNumber: true } } },
    }),
    prisma.reminder.findMany({
      where: { ...base, status: { in: ["open", "done"] }, dueAt: { gte: stripFrom, lt: stripTo } },
      select: { dueAt: true, kind: true },
    }),
    prisma.diaryNote.findMany({
      where: { ...notesVisibleWhere(c, scope), date: { gte: dayDate(addDays(day, -14)), lte: dayDate(addDays(day, 14)) } },
      select: { date: true },
    }),
  ]);

  // "Last time": the latest outcome recorded on each matter before this day.
  const spaceIds = [...new Set([...hearings, ...pending].map((h) => h.space.id))];
  const [outcomeNotes, previous] = await Promise.all([
    prisma.diaryNote.findMany({
      where: { kind: "outcome", reminderId: { in: hearings.map((h) => h.id) } },
      orderBy: { createdAt: "desc" },
      select: { id: true, reminderId: true, text: true },
    }),
    prisma.diaryNote.findMany({
      where: { kind: "outcome", spaceId: { in: spaceIds }, date: { lt: dayDate(day) } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: { spaceId: true, date: true, text: true },
    }),
  ]);
  const lastBySpace = new Map<string, { date: string; text: string }>();
  for (const n of previous) {
    if (n.spaceId && !lastBySpace.has(n.spaceId)) lastBySpace.set(n.spaceId, { date: n.date.toISOString().slice(0, 10), text: n.text });
  }
  const outcomeByHearing = new Map<string, { id: string; text: string }>();
  for (const n of outcomeNotes) if (n.reminderId && !outcomeByHearing.has(n.reminderId)) outcomeByHearing.set(n.reminderId, n);

  const withContext = <T extends { id: string; space: { id: string } }>(h: T) => ({
    ...h,
    lastTime: lastBySpace.get(h.space.id) ?? null,
    outcomeNote: outcomeByHearing.get(h.id) ?? null,
  });

  // Court board: one group per court, in order of the first hearing.
  const courts: { court: string; hearings: ReturnType<typeof withContext<(typeof hearings)[number]>>[] }[] = [];
  for (const h of hearings) {
    const court = h.space.court?.trim() || "Court not set";
    let g = courts.find((x) => x.court === court);
    if (!g) courts.push((g = { court, hearings: [] }));
    g.hearings.push(withContext(h));
  }

  const strip: Record<string, { hearings: number; due: number; notes: number }> = {};
  const slot = (d: string) => (strip[d] ??= { hearings: 0, due: 0, notes: 0 });
  for (const r of stripReminders) slot(localDay(r.dueAt, tz))[r.kind === "hearing" ? "hearings" : "due"]++;
  for (const n of stripNotes) slot(n.date.toISOString().slice(0, 10)).notes++;

  return {
    date: day,
    today,
    scope,
    courts,
    hearingCount: hearings.length,
    pending: pending.map(withContext),
    due: { overdue, today: dueToday },
    notes,
    strip,
  };
}

export type DiaryDay = Awaited<ReturnType<typeof diaryDay>>;
