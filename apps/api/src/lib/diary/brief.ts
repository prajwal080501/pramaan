import { prisma } from "../prisma.js";
import { resolveCtx } from "../access.js";
import { escapeHtml, sendEmail } from "../email.js";
import { diaryDay, localDay } from "./day.js";

/**
 * The morning brief: an opt-in email at 7:00 in the user's own time zone listing their hearings
 * and what is due that day. At most one per user per day, claimed with a conditional update so
 * several API instances never send it twice. Matter names, times and titles only: never
 * document text. Skipped on days with nothing in it, and after noon (the API was down).
 */

const BRIEF_HOUR = 7;
const LATEST_HOUR = 12;

const hourIn = (at: Date, timeZone: string) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at));

export async function runMorningBriefs(now = new Date(), onlyUserIds?: string[]): Promise<number> {
  const users = await prisma.user.findMany({
    where: { morningBrief: true, ...(onlyUserIds ? { id: { in: onlyUserIds } } : {}) },
    select: { id: true, email: true, timezone: true, lastBriefOn: true },
  });
  let sent = 0;
  for (const u of users) {
    const today = localDay(now, u.timezone);
    const hour = hourIn(now, u.timezone);
    if (u.lastBriefOn === today || hour < BRIEF_HOUR || hour >= LATEST_HOUR) continue;
    const { count } = await prisma.user.updateMany({
      where: { id: u.id, morningBrief: true, OR: [{ lastBriefOn: null }, { lastBriefOn: { not: today } }] },
      data: { lastBriefOn: today },
    });
    if (!count) continue;

    const c = await resolveCtx(u.id, u.email);
    if (!c) continue;
    const day = await diaryDay(c, today, "mine");
    const hearings = day.courts.flatMap((g) => g.hearings.map((h) => ({ ...h, court: g.court })));
    const due = [...day.due.overdue, ...day.due.today];
    if (!hearings.length && !due.length && !day.pending.length) continue;
    try {
      await sendEmail(briefEmail(u.email, today, u.timezone, hearings, due, day.pending.length));
      sent++;
    } catch (err) {
      // Let it try again on the next tick.
      await prisma.user.update({ where: { id: u.id }, data: { lastBriefOn: null } });
      console.error("Morning brief failed:", err instanceof Error ? err.message : err);
    }
  }
  return sent;
}

type Item = { title: string; dueAt: Date; allDay: boolean; space: { name: string; caseNumber: string | null } };

function briefEmail(to: string, today: string, tz: string, hearings: (Item & { court: string })[], due: Item[], pending: number) {
  const app = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const when = (r: Item) => (r.allDay ? "" : new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(r.dueAt));
  const title = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${today}T00:00:00Z`));
  const matter = (r: Item) => (r.space.caseNumber ? `${r.space.name} (${r.space.caseNumber})` : r.space.name);

  const lines = [
    `Your diary for ${title}`,
    "",
    hearings.length ? `Hearings (${hearings.length})` : "No hearings today.",
    ...hearings.map((h) => `  ${when(h) || "All day"} · ${matter(h)} · ${h.court}`),
    "",
    ...(due.length ? [`Due (${due.length})`, ...due.map((r) => `  ${r.title} · ${r.space.name}`), ""] : []),
    ...(pending ? [`${pending} earlier hearing(s) still need an outcome.`, ""] : []),
    `Open the diary: ${app}/diary`,
  ];
  const li = (s: string) => `<li style="margin:0 0 6px">${s}</li>`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;color:#1d1d1f">
<p style="margin:0 0 4px;color:#6e6e73;font-size:13px">Morning brief</p>
<h2 style="margin:0 0 16px;font-size:20px">${escapeHtml(title)}</h2>
<h3 style="margin:0 0 8px;font-size:15px">${hearings.length ? `Hearings (${hearings.length})` : "No hearings today"}</h3>
<ul style="padding-left:18px;margin:0 0 16px">${hearings
    .map((h) => li(`<strong>${escapeHtml(when(h) || "All day")}</strong> · ${escapeHtml(matter(h))} <span style="color:#6e6e73">· ${escapeHtml(h.court)}</span>`))
    .join("")}</ul>
${due.length ? `<h3 style="margin:0 0 8px;font-size:15px">Due (${due.length})</h3><ul style="padding-left:18px;margin:0 0 16px">${due.map((r) => li(`${escapeHtml(r.title)} <span style="color:#6e6e73">· ${escapeHtml(r.space.name)}</span>`)).join("")}</ul>` : ""}
${pending ? `<p style="margin:0 0 16px;color:#6e6e73">${pending} earlier hearing${pending === 1 ? "" : "s"} still need${pending === 1 ? "s" : ""} an outcome.</p>` : ""}
<a href="${escapeHtml(app)}/diary" style="display:inline-block;background:#0071e3;color:#fff;text-decoration:none;padding:9px 18px;border-radius:980px">Open diary</a>
</div>`;
  return { to, subject: `Today: ${hearings.length} hearing${hearings.length === 1 ? "" : "s"}${due.length ? `, ${due.length} due` : ""}`, text: lines.join("\n"), html };
}
