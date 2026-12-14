import PDFDocument from "pdfkit";
import { prisma } from "./prisma.js";
import { pdfFonts } from "./fonts.js";
import { OUTCOME_LABEL } from "./diary/outcome.js";
import { localDay } from "./diary/day.js";
import type { Outcome } from "./diary/parse.js";

/**
 * The matter's "List of Dates and Events": hearings (with what happened), deadlines and other
 * reminders, and dated notes on the matter (past events the user adds, like filing or service).
 * Rows from a document carry its name and page, never its text. Dismissed and unconfirmed
 * suggestions are left out, so every row is something a person entered or confirmed.
 */

export interface ChronologyRow {
  id: string;
  date: string; // YYYY-MM-DD in the user's time zone
  time: string | null;
  kind: "hearing" | "deadline" | "followup" | "other" | "event";
  event: string;
  status: "open" | "done" | null;
  /** Diary note id, for rows the user added (they can be edited or deleted as notes). */
  noteId: string | null;
  source: { documentId: string; documentName: string; page: number | null } | null;
}

export interface Chronology {
  matter: { name: string; caseNumber: string | null; court: string | null; client: string | null };
  rows: ChronologyRow[];
}

export async function buildChronology(spaceId: string, timeZone: string): Promise<Chronology> {
  const [space, reminders, notes] = await Promise.all([
    prisma.space.findUniqueOrThrow({ where: { id: spaceId }, select: { name: true, caseNumber: true, court: true, client: { select: { name: true } } } }),
    prisma.reminder.findMany({
      where: { spaceId, status: { in: ["open", "done"] } },
      orderBy: { dueAt: "asc" },
      select: { id: true, title: true, kind: true, dueAt: true, allDay: true, status: true, outcome: true, sourceDocumentId: true, sourcePage: true },
    }),
    prisma.diaryNote.findMany({
      where: { spaceId },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      select: { id: true, date: true, kind: true, text: true, reminderId: true },
    }),
  ]);

  const docIds = [...new Set(reminders.map((r) => r.sourceDocumentId).filter((x): x is string => !!x))];
  const docs = docIds.length ? await prisma.document.findMany({ where: { id: { in: docIds }, spaceId }, select: { id: true, name: true } }) : [];
  const docName = new Map(docs.map((d) => [d.id, d.name]));
  // Outcome notes say what happened at a hearing ("Adjourned · next date … · for arguments").
  const outcomeNote = new Map(notes.filter((n) => n.kind === "outcome" && n.reminderId).map((n) => [n.reminderId!, n.text]));
  const time = (at: Date) => new Intl.DateTimeFormat("en-IN", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);

  const rows: ChronologyRow[] = reminders.map((r) => {
    const outcome = r.outcome ? (OUTCOME_LABEL[r.outcome as Outcome] ?? r.outcome) : null;
    const event =
      r.kind === "hearing" && r.status === "done"
        ? `${r.title}: ${outcomeNote.get(r.id) ?? outcome ?? "Attended"}`
        : r.title;
    const name = r.sourceDocumentId ? docName.get(r.sourceDocumentId) : undefined;
    return {
      id: r.id,
      date: localDay(r.dueAt, timeZone),
      time: r.allDay ? null : time(r.dueAt),
      kind: (["hearing", "deadline", "followup", "other"].includes(r.kind) ? r.kind : "other") as ChronologyRow["kind"],
      event,
      status: r.status as "open" | "done",
      noteId: null,
      source: r.sourceDocumentId && name ? { documentId: r.sourceDocumentId, documentName: name, page: r.sourcePage } : null,
    };
  });
  for (const n of notes) {
    if (n.kind === "outcome" && n.reminderId && rows.some((r) => r.id === n.reminderId)) continue; // shown on its hearing
    rows.push({ id: n.id, date: n.date.toISOString().slice(0, 10), time: null, kind: "event", event: n.text, status: null, noteId: n.id, source: null });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "event" ? -1 : 0) - (b.kind === "event" ? -1 : 0));

  return { matter: { name: space.name, caseNumber: space.caseNumber, court: space.court, client: space.client?.name ?? null }, rows };
}

const INK = "#1d1d1f";
const GREY = "#6e6e73";
const LINE = "#d2d2d7";

/** The list as an A4 table: Date | Event | Source. */
export function renderChronologyPdf(ch: Chronology, firmName: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 44, info: { Title: `List of Dates: ${ch.matter.name}` } });
  doc.registerFont("r", pdfFonts().regular);
  doc.registerFont("b", pdfFonts().semibold);
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;
  const col = { date: 86, source: 120 };
  const eventW = W - col.date - col.source - 16;
  const long = (ymd: string) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${ymd}T00:00:00Z`));

  doc.font("b").fontSize(15).fillColor(INK).text("LIST OF DATES AND EVENTS", L, doc.y, { width: W, align: "center" });
  doc.moveDown(0.3);
  doc.font("r").fontSize(10.5).fillColor(INK).text(ch.matter.name, { width: W, align: "center" });
  const ref = [ch.matter.caseNumber && `Case No. ${ch.matter.caseNumber}`, ch.matter.court].filter(Boolean).join(" · ");
  if (ref) doc.fillColor(GREY).text(ref, { width: W, align: "center" });
  doc.moveDown(1);

  const header = () => {
    const y = doc.y;
    doc.font("b").fontSize(9.5).fillColor(GREY);
    doc.text("DATE", L, y, { width: col.date });
    doc.text("EVENT", L + col.date + 8, y, { width: eventW });
    doc.text("SOURCE", R - col.source, y, { width: col.source });
    doc.y = y + 14;
    doc.moveTo(L, doc.y).lineTo(R, doc.y).strokeColor(LINE).lineWidth(0.6).stroke();
    doc.y += 6;
  };
  header();

  if (!ch.rows.length) doc.font("r").fontSize(10).fillColor(GREY).text("Nothing recorded on this matter yet.", L, doc.y, { width: W });
  for (const r of ch.rows) {
    const source = r.source ? `${r.source.documentName}${r.source.page ? `, p. ${r.source.page}` : ""}` : "";
    doc.font("r").fontSize(10);
    const h = Math.max(doc.heightOfString(r.event, { width: eventW }), source ? doc.fontSize(8.5).heightOfString(source, { width: col.source }) : 0, 12) + 8;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      header();
    }
    const y = doc.y;
    doc.font("b").fontSize(10).fillColor(INK).text(long(r.date), L, y, { width: col.date });
    if (r.time) doc.font("r").fontSize(8.5).fillColor(GREY).text(r.time, L, doc.y, { width: col.date });
    doc.font("r").fontSize(10).fillColor(INK).text(r.event, L + col.date + 8, y, { width: eventW });
    if (source) doc.font("r").fontSize(8.5).fillColor(GREY).text(source, R - col.source, y, { width: col.source });
    doc.y = y + h;
    doc.moveTo(L, doc.y - 4).lineTo(R, doc.y - 4).strokeColor("#ececf0").lineWidth(0.4).stroke();
  }

  doc.moveDown(1.2);
  doc.font("r").fontSize(8.5).fillColor(GREY).text(`Prepared by ${firmName} on ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date())} with Pramaan.`, L, doc.y, { width: W });
  doc.end();
  return done;
}
