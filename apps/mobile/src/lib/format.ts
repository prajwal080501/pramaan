/** Display helpers shared with the web app's wording (apps/web/src/lib). */

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
/** Paise → "₹1,23,456". */
export const money = (paise: number) => inr.format(paise / 100);

/** A calendar date stored as UTC midnight → "15 Jan 2027". */
export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";

/** "1 h 30 min". */
export function fmtMinutes(m: number) {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return [h ? `${h} h` : "", r ? `${r} min` : ""].filter(Boolean).join(" ") || "0 min";
}

const pad = (n: number) => String(n).padStart(2, "0");
/** YYYY-MM-DD in the phone's local time. */
export const toYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Today", "Tomorrow", "Mon 16 Dec", plus the time unless all-day. */
export function formatDue(iso: string, allDay: boolean): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86_400_000);
  const day =
    days === 0
      ? "Today"
      : days === 1
        ? "Tomorrow"
        : days === -1
          ? "Yesterday"
          : d.toLocaleDateString("en-IN", {
              weekday: Math.abs(days) < 7 ? "short" : undefined,
              day: "numeric",
              month: "short",
              year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
            });
  return allDay ? day : `${day}, ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
}

export const isOverdue = (r: { dueAt: string; status?: string }) =>
  (r.status === undefined || r.status === "open") && new Date(r.dueAt).getTime() < Date.now();

/** Up to two initials for avatars. */
export const initials = (name: string) =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** "₹" amount typed by the user → a number of rupees, or null. */
export function rupeesOf(input: string): number | null {
  const v = Number(input.replace(/[,₹\s]/g, ""));
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
}
