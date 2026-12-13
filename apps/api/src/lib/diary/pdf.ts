import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { dayDate, type DiaryDay } from "./day.js";

/**
 * The day as a printable A4 sheet, laid out like a cause list: hearings by court, then what is
 * due, then the day's notes. Same fonts as the invoice PDF. Carries only what the user typed
 * and matter details, never document text.
 */

const FONTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../assets/fonts");
const INK = "#1d1d1f";
const GREY = "#6e6e73";
const LINE = "#d2d2d7";

export function renderDiaryPdf(day: DiaryDay, firmName: string, timeZone: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 44, info: { Title: `Diary ${day.date}` } });
  doc.registerFont("r", path.join(FONTS, "NotoSans-Regular.ttf"));
  doc.registerFont("b", path.join(FONTS, "NotoSans-SemiBold.ttf"));
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const L = doc.page.margins.left;
  const R = doc.page.width - doc.page.margins.right;
  const W = R - L;
  const time = (at: Date, allDay: boolean) =>
    allDay ? "—" : new Intl.DateTimeFormat("en-IN", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
  const shortDate = (at: Date) => new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "short" }).format(at);
  const room = (h: number) => {
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
  };
  const heading = (t: string) => {
    room(40);
    doc.moveDown(0.6);
    doc.font("b").fontSize(11).fillColor(INK).text(t, L, doc.y, { width: W });
    doc.moveTo(L, doc.y + 2).lineTo(R, doc.y + 2).strokeColor(LINE).lineWidth(0.5).stroke();
    doc.y += 6;
  };
  const row = (cells: { t: string; w: number; b?: boolean; c?: string }[]) => {
    room(28);
    const y = doc.y;
    let x = L;
    let bottom = y;
    for (const cell of cells) {
      doc.font(cell.b ? "b" : "r").fontSize(9).fillColor(cell.c ?? INK).text(cell.t, x, y, { width: cell.w * W - 8 });
      bottom = Math.max(bottom, doc.y);
      x += cell.w * W;
    }
    doc.y = bottom + 5;
  };

  const title = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(dayDate(day.date));
  doc.font("r").fontSize(9).fillColor(GREY).text(firmName, L, 44, { width: W });
  doc.font("b").fontSize(18).fillColor(INK).text(title, { width: W });
  doc.font("r").fontSize(9).fillColor(GREY).text(
    `${day.hearingCount} hearing${day.hearingCount === 1 ? "" : "s"} · ${day.due.today.length} due${day.scope === "mine" ? " · assigned to me" : ""}`,
    { width: W }
  );

  if (!day.courts.length) {
    heading("Hearings");
    doc.font("r").fontSize(9).fillColor(GREY).text("No hearings.", L);
  }
  for (const g of day.courts) {
    heading(g.court);
    row([
      { t: "Time", w: 0.09, c: GREY },
      { t: "Matter", w: 0.33, c: GREY },
      { t: "Client · Judge", w: 0.22, c: GREY },
      { t: "Last time", w: 0.24, c: GREY },
      { t: "Outcome", w: 0.12, c: GREY },
    ]);
    for (const h of g.hearings) {
      const s = h.space;
      row([
        { t: time(h.dueAt, h.allDay), w: 0.09 },
        { t: [s.name, s.caseNumber || s.matterNumber, h.title !== "Hearing" ? h.title : null].filter(Boolean).join("\n"), w: 0.33, b: true },
        { t: [s.client?.name, s.judge].filter(Boolean).join("\n") || "—", w: 0.22 },
        { t: h.lastTime ? `${h.lastTime.text}` : "—", w: 0.24, c: GREY },
        { t: h.outcomeNote?.text ?? (h.status === "done" ? "Done" : "____________"), w: 0.12 },
      ]);
    }
  }

  const due = [...day.due.overdue, ...day.due.today];
  if (due.length) {
    heading("Due");
    for (const r of due) {
      const overdue = day.due.overdue.includes(r);
      row([
        { t: overdue ? `Overdue · ${shortDate(r.dueAt)}` : time(r.dueAt, r.allDay), w: 0.16, c: overdue ? "#d70015" : INK },
        { t: r.title, w: 0.5, b: true },
        { t: r.space.name, w: 0.34, c: GREY },
      ]);
    }
  }

  if (day.notes.length) {
    heading("Notes");
    for (const n of day.notes) {
      row([
        { t: n.space?.name ?? "Private", w: 0.25, c: GREY },
        { t: n.text, w: 0.75 },
      ]);
    }
  }

  doc.end();
  return done;
}
