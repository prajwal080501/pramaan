import { prisma } from "./prisma.js";
import { NotFoundError } from "./validate.js";
import { OUTCOME_LABEL } from "./diary/outcome.js";
import type { Outcome } from "./diary/parse.js";
import type { Ctx } from "./access.js";

/**
 * A short update for the client about a hearing, to send on WhatsApp from the user's own phone or
 * browser (wa.me). Nothing is sent from the server: the app opens WhatsApp with the text filled
 * in and the user presses send. Built from matter details and what the user recorded (outcome,
 * next date, its purpose), never from document text.
 */

export interface ClientUpdate {
  text: string;
  /** Digits only with country code (wa.me format), or null when the client has no phone. */
  phone: string | null;
  clientName: string | null;
}

/** wa.me wants the full number in digits: 10-digit Indian mobiles get 91 in front. */
export function waPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = `91${d.slice(1)}`;
  else if (d.length === 10) d = `91${d}`;
  d = d.replace(/\D/g, "");
  return d.length >= 10 && d.length <= 15 ? d : null;
}

export async function clientUpdate(c: Ctx, spaceId: string, hearingId: string): Promise<ClientUpdate> {
  const [space, hearing, me, firm] = await Promise.all([
    prisma.space.findUniqueOrThrow({
      where: { id: spaceId },
      select: { name: true, caseNumber: true, court: true, judge: true, client: { select: { name: true, phone: true } } },
    }),
    prisma.reminder.findFirst({
      where: { id: hearingId, spaceId, kind: "hearing", status: { in: ["open", "done"] } },
      select: { dueAt: true, allDay: true, status: true, outcome: true, title: true },
    }),
    prisma.user.findUniqueOrThrow({ where: { id: c.userId }, select: { name: true, email: true } }),
    prisma.firm.findUniqueOrThrow({ where: { id: c.firmId }, select: { name: true } }),
  ]);
  if (!hearing) throw new NotFoundError("Hearing not found");

  const tz = c.timeZone;
  const date = (at: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: tz, day: "numeric", month: "short", year: "numeric" }).format(at);
  const when = (at: Date, allDay: boolean) =>
    allDay ? date(at) : `${date(at)} at ${new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(at)}`;
  const purpose = (title: string) => {
    const p = title.replace(/^hearing\s*[:\-–]?\s*/i, "").trim();
    return p && p.toLowerCase() !== "hearing" ? p : null;
  };

  const ref = [space.caseNumber && `Case No. ${space.caseNumber}`, space.court].filter(Boolean).join(", ");
  const matter = `${space.name}${ref ? ` (${ref})` : ""}`;
  const greeting = space.client?.name ? `Dear ${space.client.name},` : "Dear Sir/Madam,";
  const lines: string[] = [greeting, ""];

  if (hearing.status === "done") {
    const next = await prisma.reminder.findFirst({
      where: { spaceId, kind: "hearing", status: "open", dueAt: { gt: hearing.dueAt } },
      orderBy: { dueAt: "asc" },
      select: { dueAt: true, allDay: true, title: true },
    });
    const outcome = hearing.outcome ? (OUTCOME_LABEL[hearing.outcome as Outcome] ?? hearing.outcome) : "Attended";
    lines.push(`Update on your matter ${matter}:`, "", `Hearing on ${date(hearing.dueAt)}: ${outcome}.`);
    if (next) {
      const why = purpose(next.title);
      lines.push(`Next date: ${when(next.dueAt, next.allDay)}${why ? ` (${why})` : ""}.`);
    } else if (hearing.outcome === "reserved") lines.push("The order is reserved. We will inform you when it is pronounced.");
    else if (hearing.outcome === "disposed") lines.push("The matter has been disposed of. We will share the order once it is available.");
  } else {
    const why = purpose(hearing.title);
    lines.push(
      `Your matter ${matter} is listed on ${when(hearing.dueAt, hearing.allDay)}${space.judge ? ` before ${space.judge}` : ""}${why ? ` (${why})` : ""}.`
    );
  }
  const signer = me.name || me.email;
  // A new signup's firm is named after the person; don't sign twice.
  lines.push("", "Regards,", signer, ...(firm.name.trim().toLowerCase() === signer.trim().toLowerCase() ? [] : [firm.name]));

  return { text: lines.join("\n"), phone: waPhone(space.client?.phone), clientName: space.client?.name ?? null };
}
