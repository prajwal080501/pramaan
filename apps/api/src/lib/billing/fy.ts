/** Indian financial year (April–March) of a date in the given time zone, e.g. "2026-27". */
export function financialYear(d: Date, timeZone: string): string {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" })
    .format(d)
    .split("-")
    .map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** YYYY-MM-DD of a date in a time zone. */
export const ymdIn = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);

/** Whole days from a to b (b − a), by calendar day in the time zone. */
export function daysBetween(a: Date, b: Date, timeZone: string): number {
  const da = Date.parse(`${ymdIn(a, timeZone)}T00:00:00Z`);
  const db = Date.parse(`${ymdIn(b, timeZone)}T00:00:00Z`);
  return Math.round((db - da) / 86_400_000);
}
