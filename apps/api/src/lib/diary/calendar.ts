import { prisma } from "../prisma.js";
import { spaceVisibleWhere, todayIn, type Ctx } from "../access.js";
import { zonedTime } from "../reminders.js";
import { addDays } from "./parse.js";
import { dayDate, localDay, notesVisibleWhere, type Scope } from "./day.js";

/**
 * A range of diary days at a glance (month view, mini calendar, and the next-date picker that
 * shows how full each day already is). Hearings carry only what a calendar cell shows: time,
 * matter name and court, never document text. Same visibility rules as diaryDay.
 */

export const CALENDAR_MAX_DAYS = 62;

export interface CalendarHearing {
  id: string;
  dueAt: Date;
  allDay: boolean;
  status: string;
  outcome: string | null;
  space: { id: string; name: string; court: string | null };
}

export interface CalendarDay {
  hearings: CalendarHearing[];
  due: number;
  notes: number;
}

export async function diaryCalendar(c: Ctx, from: string, to: string, scope: Scope) {
  const tz = c.timeZone;
  const mine = scope === "mine" ? { assigneeId: c.userId } : {};
  const start = zonedTime(from, 0, 0, tz);
  const end = zonedTime(addDays(to, 1), 0, 0, tz);

  const [reminders, notes] = await Promise.all([
    prisma.reminder.findMany({
      where: { space: spaceVisibleWhere(c), ...mine, status: { in: ["open", "done"] }, dueAt: { gte: start, lt: end } },
      orderBy: { dueAt: "asc" },
      select: {
        id: true,
        kind: true,
        dueAt: true,
        allDay: true,
        status: true,
        outcome: true,
        space: { select: { id: true, name: true, court: true } },
      },
    }),
    prisma.diaryNote.findMany({
      where: { ...notesVisibleWhere(c, scope), date: { gte: dayDate(from), lte: dayDate(to) } },
      select: { date: true },
    }),
  ]);

  const days: Record<string, CalendarDay> = {};
  const slot = (d: string) => (days[d] ??= { hearings: [], due: 0, notes: 0 });
  for (const { kind, ...r } of reminders) {
    const d = slot(localDay(r.dueAt, tz));
    if (kind === "hearing") d.hearings.push(r);
    else d.due++;
  }
  for (const n of notes) slot(n.date.toISOString().slice(0, 10)).notes++;

  return { from, to, today: todayIn(tz), scope, days };
}
