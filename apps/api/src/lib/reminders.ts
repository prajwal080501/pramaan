import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { escapeHtml, sendEmail } from "./email.js";
import { markReadyFollowUps } from "./billing/followups.js";
import { cleanIdempotencyKeys } from "../middleware/idempotency.js";
import { runMorningBriefs } from "./diary/brief.js";
import { cleanRateLimits } from "./rateLimit.js";
import { cleanMcpTokens } from "../mcp/tokens.js";
import { retryPendingDocuments } from "../ingest/pipeline.js";

type Tx = Prisma.TransactionClient;

export const REMINDER_KINDS = ["deadline", "hearing", "followup", "other"] as const;

/** All-day reminders are due at this local hour, so "at due time" alerts arrive in the morning. */
export const ALL_DAY_HOUR = 9;

/* ---------- Time zones (no library: Intl gives the offset) ---------- */

function zoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return asUtc - at.getTime();
}

/** The instant at which the wall clock in `timeZone` reads the given local date and time. */
export function zonedTime(ymd: string, hour: number, minute: number, timeZone: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  // Two passes settle the offset across DST changes.
  let t = guess - zoneOffsetMs(new Date(guess), timeZone);
  t = guess - zoneOffsetMs(new Date(t), timeZone);
  return new Date(t);
}

export const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function formatDue(dueAt: Date, allDay: boolean, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    dateStyle: "full",
    ...(allDay ? {} : { timeStyle: "short" }),
  }).format(dueAt);
}

/* ---------- Alert rows ---------- */

/**
 * Rebuild a reminder's pending alerts from its due time and offsets. Sent alerts are kept as
 * history; alerts whose time has passed are not created. Closed reminders get none.
 */
export async function syncAlerts(tx: Tx, reminderId: string, now = new Date()) {
  const r = await tx.reminder.findUniqueOrThrow({
    where: { id: reminderId },
    select: { dueAt: true, alertOffsets: true, status: true },
  });
  await tx.reminderAlert.deleteMany({ where: { reminderId, sentAt: null } });
  if (r.status !== "open") return;

  const times = r.alertOffsets
    .map((min) => new Date(r.dueAt.getTime() - min * 60_000))
    .filter((t) => t > now);
  if (times.length) {
    await tx.reminderAlert.createMany({
      data: times.map((sendAt) => ({ reminderId, sendAt })),
      skipDuplicates: true, // an already-sent alert at the same instant is not repeated
    });
  }
}

/* ---------- Scheduler ---------- */

const BATCH = 50;
const MAX_ATTEMPTS = 5;
/** An alert this late (API was down) is skipped rather than sent out of context. */
const STALE_MS = 6 * 60 * 60_000;

interface DueAlert {
  id: string;
  sendAt: Date;
  attempts: number;
  reminderId: string;
}

/**
 * Send every alert that is due. Rows are claimed with FOR UPDATE SKIP LOCKED inside one
 * transaction, so several API instances never send the same alert. Returns the number sent.
 */
export async function runDueAlerts(now = new Date()): Promise<number> {
  return prisma.$transaction(
    async (tx) => {
      const due = await tx.$queryRaw<DueAlert[]>`
        SELECT "id", "sendAt", "attempts", "reminderId" FROM "ReminderAlert"
        WHERE "sentAt" IS NULL AND "sendAt" <= ${now} AND "attempts" < ${MAX_ATTEMPTS}
        ORDER BY "sendAt"
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED`;
      if (!due.length) return 0;

      const reminders = await tx.reminder.findMany({
        where: { id: { in: due.map((a) => a.reminderId) } },
        include: {
          assignee: { select: { email: true, timezone: true, emailReminders: true } },
          space: {
            select: {
              id: true,
              name: true,
              matterNumber: true,
              user: { select: { email: true, timezone: true, emailReminders: true } },
            },
          },
        },
      });
      const byId = new Map(reminders.map((r) => [r.id, r]));

      let sent = 0;
      for (const alert of due) {
        const r = byId.get(alert.reminderId);
        const to = r ? recipientOf(r) : null;
        const skip =
          !r || r.status !== "open"
            ? "reminder closed"
            : !to
              ? "no recipient"
            : !to.emailReminders
              ? "email reminders off"
              : now.getTime() - alert.sendAt.getTime() > STALE_MS
                ? "stale"
                : null;
        if (skip) {
          await tx.reminderAlert.update({ where: { id: alert.id }, data: { sentAt: now, lastError: `skipped: ${skip}` } });
          continue;
        }
        try {
          await sendEmail(reminderEmail(r!, now));
          await tx.reminderAlert.update({ where: { id: alert.id }, data: { sentAt: now, lastError: null } });
          sent++;
        } catch (err) {
          await tx.reminderAlert.update({
            where: { id: alert.id },
            data: { attempts: alert.attempts + 1, lastError: (err instanceof Error ? err.message : String(err)).slice(0, 500) },
          });
        }
      }
      return sent;
    },
    { timeout: 60_000 }
  );
}

type ReminderWithSpace = Prisma.ReminderGetPayload<{
  include: {
    assignee: { select: { email: true; timezone: true; emailReminders: true } };
    space: { select: { id: true; name: true; matterNumber: true; user: { select: { email: true; timezone: true; emailReminders: true } } } };
  };
}>;

/** Alerts go to the reminder's assignee, else to whoever created the matter. */
function recipientOf(r: ReminderWithSpace) {
  return r.assignee ?? r.space.user;
}

/** Title, matter and due time only: never document text. */
function reminderEmail(r: ReminderWithSpace, now: Date) {
  const to = recipientOf(r)!;
  const tz = to.timezone;
  const when = formatDue(r.dueAt, r.allDay, tz);
  const overdue = r.dueAt < now;
  const matter = r.space.matterNumber ? `${r.space.name} (${r.space.matterNumber})` : r.space.name;
  const link = `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/space/${r.space.id}?tab=reminders`;
  const kind = r.kind === "hearing" ? "Hearing" : r.kind === "followup" ? "Follow-up" : r.kind === "deadline" ? "Deadline" : "Reminder";

  const subject = `${overdue ? "Overdue" : kind}: ${r.title} · ${matter}`;
  const text = `${kind}: ${r.title}\nMatter: ${matter}\nDue: ${when}\n\nOpen in Pramaan: ${link}\n`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;color:#1d1d1f">
<p style="margin:0 0 4px;color:#6e6e73;font-size:13px">${escapeHtml(kind)} · ${escapeHtml(matter)}</p>
<h2 style="margin:0 0 8px;font-size:20px">${escapeHtml(r.title)}</h2>
<p style="margin:0 0 20px">Due ${escapeHtml(when)}${overdue ? ' <strong style="color:#d70015">(overdue)</strong>' : ""}</p>
<a href="${escapeHtml(link)}" style="display:inline-block;background:#0071e3;color:#fff;text-decoration:none;padding:9px 18px;border-radius:980px">Open matter</a>
</div>`;
  return { to: to.email, subject, text, html };
}

/**
 * Everything that runs on a schedule, once per call: reminder alerts, invoice follow-ups (marked
 * ready only, never sent), morning briefs, stale idempotency keys, and documents whose processing
 * was cut off. Called every minute by the local timer below, or by /api/cron/tick on Vercel.
 * Each part is independent: one failing doesn't stop the others.
 */
export async function runScheduledWork(now = new Date()) {
  const part = <T>(name: string, p: Promise<T>) =>
    p.catch((err) => {
      console.error(`${name} failed:`, err instanceof Error ? err.message : err);
      return null;
    });
  const [alerts, followUps, briefs, , documents] = await Promise.all([
    part("Reminder alerts", runDueAlerts(now)),
    part("Follow-ups", markReadyFollowUps(now)),
    part("Morning briefs", runMorningBriefs(now)),
    part("Idempotency cleanup", cleanIdempotencyKeys()),
    part("Document retry", retryPendingDocuments({ now })),
    part("Rate-limit cleanup", cleanRateLimits(now)),
    part("Assistant token cleanup", cleanMcpTokens(now)),
  ]);
  const result = { alerts, followUpsReady: followUps?.ready ?? null, briefs, documentsRetried: documents };
  if (alerts || followUps?.ready || briefs || documents) console.log("Scheduled work:", JSON.stringify(result));
  return result;
}

let timer: NodeJS.Timeout | null = null;

/** Run the scheduled work every minute in this process (local server and Docker only). */
export function startReminderScheduler(intervalMs = 60_000) {
  if (timer) return;
  const tick = () => void runScheduledWork();
  timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();
}
