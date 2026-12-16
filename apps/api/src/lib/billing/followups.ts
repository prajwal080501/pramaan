import type { Invoice, InvoiceLine } from "@prisma/client";
import { prisma } from "../prisma.js";
import { addressList, escapeHtml, textToHtml, type Email } from "../email.js";
import { sendAsUser, senderFor } from "../gmail.js";
import { ConflictError, NotFoundError, ValidationError } from "../validate.js";
import { formatINR } from "./money.js";
import { renderInvoicePdf } from "./pdf.js";
import { OPEN_STATUSES, lockInvoice, type Snapshot } from "./invoices.js";

/**
 * Emails to clients. Nothing goes out on its own: the scheduler only moves due follow-ups to
 * "ready", and the lawyer sends each one (POST .../send). Emails carry invoice figures only,
 * never document text.
 */

/** Scheduler step: due follow-ups become "ready"; ones for settled invoices are skipped. */
export async function markReadyFollowUps(now = new Date()) {
  const skipped = await prisma.invoiceFollowUp.updateMany({
    where: { status: { in: ["pending", "ready"] }, invoice: { status: { in: ["paid", "void"] } } },
    data: { status: "skipped" },
  });
  const ready = await prisma.invoiceFollowUp.updateMany({
    where: { status: "pending", dueAt: { lte: now }, invoice: { status: { in: [...OPEN_STATUSES] } } },
    data: { status: "ready" },
  });
  return { ready: ready.count, skipped: skipped.count };
}

const fmtDate = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d) : "";

export function invoiceEmail(
  inv: Invoice,
  snap: Snapshot,
  kind: "invoice" | "reminder",
  replyTo: string,
  today: string
): Omit<Email, "attachments"> & { to: string } {
  const to = snap.client?.email;
  if (!to) throw new ValidationError("Add an email address to this client first.");
  const balance = inv.total - inv.amountPaid;
  const firm = snap.firm.name;
  const overdue = !!inv.dueDate && inv.dueDate.toISOString().slice(0, 10) < today;
  const subject =
    kind === "invoice"
      ? `Invoice ${inv.number} from ${firm}`
      : overdue
        ? `Payment overdue: invoice ${inv.number} from ${firm}`
        : `Payment reminder: invoice ${inv.number} from ${firm}`;
  const greeting = `Dear ${snap.client?.contactPerson || snap.client?.name},`;
  const body =
    kind === "invoice"
      ? `Please find attached invoice ${inv.number}${snap.matter ? ` for ${snap.matter.name}` : ""}, for ${formatINR(inv.total)}, due by ${fmtDate(inv.dueDate)}.`
      : `This is a reminder that ${formatINR(balance)} is ${overdue ? "overdue" : "due"} on invoice ${inv.number}${snap.matter ? ` (${snap.matter.name})` : ""}, which was due on ${fmtDate(inv.dueDate)}. The invoice is attached. If you have already paid, please ignore this message.`;
  const pay = [
    inv.razorpayLinkUrl && `Pay online: ${inv.razorpayLinkUrl}`,
    snap.firm.upiId && `UPI: ${snap.firm.upiId}`,
    snap.firm.bankDetails && `Bank transfer:\n${snap.firm.bankDetails}`,
  ].filter(Boolean) as string[];
  const text = [greeting, body, ...pay, `Regards,\n${firm}`].join("\n\n");
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#1d1d1f">
${[greeting, body].map((p) => `<p>${escapeHtml(p)}</p>`).join("\n")}
${inv.razorpayLinkUrl ? `<p><a href="${escapeHtml(inv.razorpayLinkUrl)}" style="display:inline-block;background:#0071e3;color:#fff;text-decoration:none;padding:9px 18px;border-radius:980px">Pay ${escapeHtml(formatINR(balance))}</a></p>` : ""}
${pay.filter((p) => !p.startsWith("Pay online")).map((p) => `<p style="white-space:pre-line;color:#6e6e73">${escapeHtml(p)}</p>`).join("\n")}
<p>Regards,<br>${escapeHtml(firm)}</p>
</div>`;
  return { to, subject, text, html, replyTo };
}

/** Who is sending: their firm, and their email (the client's replies go to them). */
export type Sender = { firmId: string; userId: string };

async function context(by: Sender, inv: Invoice) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: by.userId }, select: { email: true, timezone: true } });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: user.timezone }).format(new Date());
  return { replyTo: user.email, today, snap: inv.snapshot as unknown as Snapshot };
}

export const invoiceFileName = (inv: { number: string | null }) => `Invoice ${inv.number?.replace(/\//g, "-")}.pdf`;

async function withPdf(inv: Invoice & { lines: InvoiceLine[] }, email: Omit<Email, "attachments">, snap: Snapshot): Promise<Email> {
  const pdf = await renderInvoicePdf(inv, snap, inv.razorpayLinkUrl);
  return { ...email, attachments: [{ filename: invoiceFileName(inv), content: pdf, contentType: "application/pdf" }] };
}

/** What the person changed in the preview before pressing Send. */
export type EmailEdits = { to?: unknown; cc?: unknown; subject?: unknown; text?: unknown };

/**
 * The email as it will go: the generated one, with the person's edits. An edited message keeps
 * the "Pay" button (the payment link is the invoice's own).
 */
function applyEdits(inv: Invoice, email: Omit<Email, "attachments"> & { to: string }, edits: EmailEdits | undefined) {
  if (!edits) return { ...email, to: [email.to], cc: [] as string[] };
  const to = edits.to !== undefined ? addressList(edits.to, "To") : [email.to];
  if (!to.length) throw new ValidationError("Add at least one recipient.");
  const cc = addressList(edits.cc, "Cc");
  const subject = typeof edits.subject === "string" && edits.subject.trim() ? edits.subject.trim().slice(0, 300) : email.subject;
  const edited = typeof edits.text === "string" && edits.text.trim() && edits.text !== email.text;
  if (typeof edits.text === "string" && edits.text.length > 20_000) throw new ValidationError("The message is too long.");
  const balance = inv.total - inv.amountPaid;
  const pay = inv.razorpayLinkUrl
    ? `<p><a href="${escapeHtml(inv.razorpayLinkUrl)}" style="display:inline-block;background:#0071e3;color:#fff;text-decoration:none;padding:9px 18px;border-radius:980px">Pay ${escapeHtml(formatINR(balance))}</a></p>`
    : "";
  return {
    ...email,
    to,
    cc,
    subject,
    ...(edited ? { text: edits.text as string, html: textToHtml(edits.text as string, pay) } : {}),
  };
}

/** Email the invoice to the client. dryRun returns the email (and who it will come from) without sending. */
export async function sendInvoice(by: Sender, id: string, dryRun: boolean, edits?: EmailEdits) {
  const inv = await prisma.invoice.findFirst({ where: { id, firmId: by.firmId }, include: { lines: true } });
  if (!inv) throw new NotFoundError("Invoice not found");
  if (!(OPEN_STATUSES as readonly string[]).includes(inv.status) && inv.status !== "paid") {
    throw new ConflictError("Issue the invoice before sending it.");
  }
  const { replyTo, today, snap } = await context(by, inv);
  const email = applyEdits(inv, invoiceEmail(inv, snap, "invoice", replyTo, today), edits);
  if (dryRun) return { email, from: await senderFor(by.userId), attachment: invoiceFileName(inv), sent: false };
  const from = await sendAsUser(by.userId, await withPdf(inv, email, snap));
  await prisma.invoice.update({ where: { id }, data: { sentAt: new Date() } });
  return { email, sentFrom: from, sent: true };
}

/** Send (or preview) a follow-up that is ready. Marks it sent in the same transaction as a lock. */
export async function sendFollowUp(by: Sender, followUpId: string, dryRun: boolean, edits?: EmailEdits) {
  const fu = await prisma.invoiceFollowUp.findFirst({ where: { id: followUpId, invoice: { firmId: by.firmId } } });
  if (!fu) throw new NotFoundError("Follow-up not found");
  if (fu.status !== "ready" && fu.status !== "pending") throw new ConflictError("This follow-up was already handled.");
  const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: fu.invoiceId }, include: { lines: true } });
  if (!(OPEN_STATUSES as readonly string[]).includes(inv.status)) throw new ConflictError("This invoice is no longer unpaid.");
  const { replyTo, today, snap } = await context(by, inv);
  const email = applyEdits(inv, invoiceEmail(inv, snap, "reminder", replyTo, today), edits);
  if (dryRun) return { email, from: await senderFor(by.userId), attachment: invoiceFileName(inv), sent: false };

  // Claim it first so a double click can't send twice.
  const claimed = await prisma.$transaction(async (tx) => {
    await lockInvoice(tx, by.firmId, inv.id);
    const r = await tx.invoiceFollowUp.updateMany({
      where: { id: followUpId, status: { in: ["ready", "pending"] } },
      data: { status: "sent", sentAt: new Date() },
    });
    return r.count === 1;
  });
  if (!claimed) throw new ConflictError("This follow-up was already handled.");
  let from: string;
  try {
    from = await sendAsUser(by.userId, await withPdf(inv, email, snap));
  } catch (err) {
    await prisma.invoiceFollowUp.update({ where: { id: followUpId }, data: { status: "ready", sentAt: null } });
    throw err;
  }
  return { email, sentFrom: from, sent: true };
}

export async function skipFollowUp(firmId: string, followUpId: string) {
  const r = await prisma.invoiceFollowUp.updateMany({
    where: { id: followUpId, invoice: { firmId }, status: { in: ["ready", "pending"] } },
    data: { status: "skipped" },
  });
  if (!r.count) throw new NotFoundError("Follow-up not found");
}
