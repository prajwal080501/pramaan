/** Calendar days as "YYYY-MM-DD" strings, no time zone involved (the API decides "today"). */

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
  return dayLabel(day, { weekday: "short", day: "numeric", month: "short" });
}

export const timeOf = (r: { dueAt: string; allDay: boolean }) =>
  r.allDay ? "All day" : new Date(r.dueAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/** "15/01/2027" or "15-1-27" → "2027-01-15"; null if it isn't a real date. */
export function parseTyped(input: string): string | null {
  const m = input.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (!m) return null;
  const [, d, mo, y] = m;
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const iso = `${year}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return utc(iso).toISOString().slice(0, 10) === iso ? iso : null;
}
