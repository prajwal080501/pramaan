import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { ALL_DAY_HOUR, REMINDER_KINDS, isYmd, zonedTime } from "./reminders.js";
import type { ExtractedDate, ExtractedParty } from "./insights.js";
import type { RawChunk } from "../parser/index.js";

/**
 * Parties and dates found in a document at ingestion become "suggested" rows that the user
 * confirms or dismisses. The model's output is untrusted: an item is kept only if its quote
 * really occurs in the document text (like citation checks), and dates must be real and upcoming.
 */

type Tx = Prisma.TransactionClient;

const PARTY_ROLES = new Set(["client", "opposing_party", "opposing_counsel", "our_counsel", "witness", "expert", "other"]);

/** Lowercase, unify quotes/dashes, collapse whitespace, drop markdown emphasis. */
export const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[*_`|#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The page whose text contains the quote, preferring the page the model named; null if nowhere. */
function locate(quote: string, page: number | null, pages: { page: number | null; text: string }[]): { page: number | null } | null {
  const q = normalize(quote);
  if (q.length < 3) return null;
  const onPage = pages.find((p) => p.page === page && p.text.includes(q));
  if (onPage) return { page: onPage.page };
  const anywhere = pages.find((p) => p.text.includes(q));
  return anywhere ? { page: anywhere.page } : null;
}

export async function storeSuggestions(
  documentId: string,
  chunks: RawChunk[],
  found: { parties: ExtractedParty[]; dates: ExtractedDate[] }
) {
  if (!found.parties.length && !found.dates.length) return { parties: 0, dates: 0 };

  const doc = await prisma.document.findUniqueOrThrow({
    where: { id: documentId },
    select: { spaceId: true, space: { select: { user: { select: { timezone: true } } } } },
  });
  const tz = doc.space.user?.timezone ?? "Asia/Kolkata";
  const pages = chunks.map((c) => ({ page: c.pageNumber, text: normalize(`${c.heading ?? ""} ${c.content}`) }));

  // Existing rows in any status (dismissed included) so nothing is offered twice.
  const [existingParties, existingReminders] = await Promise.all([
    prisma.party.findMany({ where: { spaceId: doc.spaceId }, select: { name: true } }),
    prisma.reminder.findMany({ where: { spaceId: doc.spaceId }, select: { title: true, dueAt: true, allDay: true } }),
  ]);
  const ymdIn = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
  const seenNames = new Set(existingParties.map((p) => normalize(p.name)));
  const seenDates = new Set(existingReminders.map((r) => `${ymdIn(r.dueAt)}|${normalize(r.title)}`));
  const seenDays = new Set(existingReminders.map((r) => ymdIn(r.dueAt)));
  const today = ymdIn(new Date());

  const parties: Prisma.PartyCreateManyInput[] = [];
  for (const p of found.parties) {
    const key = normalize(p.name);
    if (!key || seenNames.has(key)) continue;
    const at = locate(p.quote, p.page, pages);
    if (!at || !pages.some((pg) => pg.text.includes(key))) continue; // name must be in the document
    seenNames.add(key);
    parties.push({
      spaceId: doc.spaceId,
      name: p.name,
      role: PARTY_ROLES.has(p.role) ? p.role : "other",
      organisation: p.organisation || null,
      status: "suggested",
      sourceDocumentId: documentId,
      sourcePage: at.page,
      sourceQuote: p.quote,
    });
  }

  const reminders: Prisma.ReminderCreateManyInput[] = [];
  for (const d of found.dates) {
    if (!d.title || !isYmd(d.date) || d.date < today) continue;
    const parsed = new Date(`${d.date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== d.date) continue; // e.g. 2027-02-30
    const key = `${d.date}|${normalize(d.title)}`;
    // Same day already has a reminder with this title, or (for suggestions) any reminder at all.
    if (seenDates.has(key) || seenDays.has(d.date)) continue;
    const at = locate(d.quote, d.page, pages);
    if (!at) continue;
    seenDates.add(key);
    seenDays.add(d.date);
    reminders.push({
      spaceId: doc.spaceId,
      title: d.title,
      kind: (REMINDER_KINDS as readonly string[]).includes(d.kind) ? d.kind : "deadline",
      dueAt: zonedTime(d.date, ALL_DAY_HOUR, 0, tz),
      allDay: true,
      status: "suggested",
      sourceDocumentId: documentId,
      sourcePage: at.page,
      sourceQuote: d.quote,
    });
  }

  await prisma.$transaction([
    prisma.party.createMany({ data: parties }),
    prisma.reminder.createMany({ data: reminders }),
  ]);
  return { parties: parties.length, dates: reminders.length };
}

/**
 * Called when documents are deleted, in the same transaction. Suggestions (and dismissed
 * suggestions, whose names came from the text) are removed; confirmed rows belong to the user
 * now and stay, but lose the quote and the link to the document.
 */
export async function clearSuggestionsFrom(tx: Tx, spaceId: string, documentIds: string[]) {
  if (!documentIds.length) return;
  const where = { spaceId, sourceDocumentId: { in: documentIds } };
  const unlink = { sourceDocumentId: null, sourcePage: null, sourceQuote: null };
  await tx.party.deleteMany({ where: { ...where, status: { in: ["suggested", "dismissed"] } } });
  await tx.reminder.deleteMany({ where: { ...where, status: { in: ["suggested", "dismissed"] } } });
  await tx.party.updateMany({ where, data: unlink });
  await tx.reminder.updateMany({ where, data: unlink });
  // Fee terms and receipts read from the document (lib/billing/fees.ts) follow the same rule.
  await tx.feeItem.deleteMany({ where: { ...where, status: { in: ["suggested", "dismissed"] } } });
  await tx.expense.deleteMany({ where: { ...where, status: { in: ["suggested", "dismissed"] } } });
  await tx.feeItem.updateMany({ where, data: unlink });
  await tx.expense.updateMany({ where, data: unlink });
}

/**
 * Called when a newer version becomes active: the old version's open suggestions go (the new
 * version brings its own). Dismissed ones stay so the same item is not offered again.
 */
export async function dropSupersededSuggestions(tx: Tx, documentIds: string[]) {
  if (!documentIds.length) return;
  await tx.party.deleteMany({ where: { sourceDocumentId: { in: documentIds }, status: "suggested" } });
  await tx.reminder.deleteMany({ where: { sourceDocumentId: { in: documentIds }, status: "suggested" } });
  await tx.feeItem.deleteMany({ where: { sourceDocumentId: { in: documentIds }, status: "suggested" } });
  await tx.expense.deleteMany({ where: { sourceDocumentId: { in: documentIds }, status: "suggested" } });
}
