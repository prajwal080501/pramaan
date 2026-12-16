import { ValidationError } from "./validate.js";

/**
 * Outgoing email behind one function, so the provider can change without touching callers.
 *   EMAIL_PROVIDER=console (default)  logs the message; for development and tests
 *   EMAIL_PROVIDER=resend             Resend HTTP API (RESEND_API_KEY, EMAIL_FROM)
 * Emails Pramaan writes itself (reminders, invoices, invitations) never carry document text: it
 * would leave our systems. The one exception is a user's own draft (lib/drafts.ts), which carries
 * what they wrote and attached, and goes only when they press Send.
 */

export interface Email {
  to: string | string[];
  cc?: string[];
  subject: string;
  text: string;
  html: string;
  /** Replies go to the firm, not to the sending address. */
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
}

export const recipients = (to: string | string[]) => (Array.isArray(to) ? to : [to]);

export async function sendEmail(email: Email): Promise<void> {
  const provider = process.env.EMAIL_PROVIDER ?? "console"; // read per call, so tests can switch it
  if (provider === "resend") return sendWithResend(email);
  if (provider !== "console") throw new Error(`Unknown EMAIL_PROVIDER "${provider}"`);
  const files = email.attachments?.map((a) => `${a.filename} (${a.content.length} bytes)`).join(", ");
  console.log(`[email] to=${recipients(email.to).join(", ")}${email.cc?.length ? ` cc=${email.cc.join(", ")}` : ""} subject=${JSON.stringify(email.subject)}${files ? ` attachments=${files}` : ""}\n${email.text}`);
}

async function sendWithResend(email: Email) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) throw new Error("RESEND_API_KEY and EMAIL_FROM must be set for EMAIL_PROVIDER=resend");

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: recipients(email.to),
      ...(email.cc?.length ? { cc: email.cc } : {}),
      subject: email.subject,
      text: email.text,
      html: email.html,
      reply_to: email.replyTo,
      attachments: email.attachments?.map((a) => ({ filename: a.filename, content: a.content.toString("base64") })),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Resend responded ${res.status}: ${body.slice(0, 300)}`);
  }
}

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Plain text someone wrote, as simple HTML: paragraphs on blank lines, line breaks kept. */
export function textToHtml(text: string, extra = ""): string {
  const paras = text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  return `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.5;color:#1d1d1f">\n${paras}\n${extra}</div>`;
}

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
/** A list of addresses from text ("a@x.in, b@y.com") or an array; at most `max`, each checked. */
export function addressList(raw: unknown, label: string, max = 10): string[] {
  const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;\s]+/) : raw == null ? [] : null;
  if (!parts) throw new ValidationError(`${label} must be a list of email addresses`);
  const out = [...new Set(parts.map((p) => (typeof p === "string" ? p.trim().toLowerCase() : "")).filter(Boolean))];
  for (const a of out) if (a.length > 254 || !EMAIL_RE.test(a)) throw new ValidationError(`${label}: "${a.slice(0, 60)}" isn't an email address`);
  if (out.length > max) throw new ValidationError(`${label}: at most ${max} addresses`);
  return out;
}
