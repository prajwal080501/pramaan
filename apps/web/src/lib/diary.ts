import type { ReminderKind } from "./matter";

/** Types and helpers for the daily diary (API: /api/diary). */

export type Scope = "mine" | "firm";
export type Outcome = "adjourned" | "heard" | "reserved" | "disposed" | "not_reached";
export type Intent = "adjournment" | "outcome" | "reminder" | "note";

export const OUTCOME_LABEL: Record<Outcome, string> = {
  adjourned: "Adjourned",
  heard: "Heard",
  reserved: "Reserved",
  disposed: "Disposed",
  not_reached: "Not reached",
};

interface Person {
  id: string;
  name: string | null;
  email: string;
}

export interface DiarySpace {
  id: string;
  name: string;
  matterNumber: string | null;
  caseNumber: string | null;
  court: string | null;
  judge: string | null;
  client: { id: string; name: string } | null;
}

export interface DiaryReminder {
  id: string;
  title: string;
  kind: ReminderKind;
  dueAt: string;
  allDay: boolean;
  status: "open" | "done";
  outcome: Outcome | null;
  assignee: Person | null;
  space: DiarySpace;
}

export interface Hearing extends DiaryReminder {
  lastTime: { date: string; text: string } | null;
  outcomeNote: { id: string; text: string } | null;
}

export interface DiaryNote {
  id: string;
  date: string;
  kind: "note" | "outcome";
  text: string;
  createdAt: string;
  author: Person | null;
  space: { id: string; name: string; matterNumber: string | null } | null;
}

export interface DiaryDay {
  date: string;
  today: string;
  scope: Scope;
  courts: { court: string; hearings: Hearing[] }[];
  hearingCount: number;
  pending: Hearing[];
  due: { overdue: DiaryReminder[]; today: DiaryReminder[] };
  notes: DiaryNote[];
  strip: Record<string, { hearings: number; due: number; notes: number }>;
}

/** GET /api/diary/calendar: a range of days at a glance (month view, mini calendar, date picker). */
export interface CalendarHearing {
  id: string;
  dueAt: string;
  allDay: boolean;
  status: "open" | "done";
  outcome: Outcome | null;
  space: { id: string; name: string; court: string | null };
}
export interface CalendarDay {
  hearings: CalendarHearing[];
  due: number;
  notes: number;
}
export interface DiaryCalendar {
  from: string;
  to: string;
  today: string;
  scope: Scope;
  days: Record<string, CalendarDay>;
}

export interface CaptureMatch {
  id: string;
  name: string;
  matterNumber: string | null;
  caseNumber: string | null;
  score: number;
  hearing: { id: string; title: string; dueAt: string; allDay: boolean } | null;
}

export interface CapturePreview {
  text: string;
  intent: Intent;
  outcome?: Outcome;
  date?: string;
  time?: string;
  purpose?: string;
  today: string;
  matches: CaptureMatch[];
}

/* ---------- Calendar dates (YYYY-MM-DD, no time zone involved) ---------- */

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number) => {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const addMonths = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
};
export const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-IN", { ...opts, timeZone: "UTC" }).format(utc(day));
/** "Today", "Tomorrow", "Yesterday" or "Mon, 15 Jan". */
export function relativeDay(day: string, today: string) {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  return dayLabel(day, { weekday: "short", day: "numeric", month: "short", year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" });
}

/** 0 = Monday … 6 = Sunday (diaries here run Monday to Sunday). */
export const weekdayIndex = (day: string) => (utc(day).getUTCDay() + 6) % 7;
export const isWeekend = (day: string) => weekdayIndex(day) >= 5;
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

/** The weeks (Monday first) covering the month of `day`: 5 or 6 rows of 7 dates. */
export function monthWeeks(day: string): string[][] {
  const first = monthStart(day);
  const gridStart = addDays(first, -weekdayIndex(first));
  const last = addDays(addMonths(first, 1), -1);
  const weeks: string[][] = [];
  for (let d = gridStart; d <= last || weeks.length === 0; d = addDays(d, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  }
  return weeks;
}

/** How full a day is, from its hearing count: drives the shading in every calendar. */
export function loadLevel(hearings: number): 0 | 1 | 2 | 3 {
  if (hearings === 0) return 0;
  if (hearings <= 2) return 1;
  if (hearings <= 5) return 2;
  return 3;
}
export const LOAD_LABEL = ["Free", "Light", "Busy", "Heavy"] as const;

/** Hearing time in the browser's zone, or "All day". */
export const timeOf = (r: { dueAt: string; allDay: boolean }) =>
  r.allDay ? "All day" : new Date(r.dueAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/** Something in the diary changed (capture, outcome): pages showing it reload. */
export const DIARY_CHANGED = "verbatix:diary-changed";
export const diaryChanged = () => window.dispatchEvent(new Event(DIARY_CHANGED));

/** POST that a retry with the same key can't repeat (the API stores the response under the key). */
export async function postOnce<T>(path: string, body: unknown, key: string = crypto.randomUUID()): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}
