/**
 * Outgoing email behind one function, so the provider can change without touching callers.
 *   EMAIL_PROVIDER=console (default)  logs the message; for development and tests
 *   EMAIL_PROVIDER=resend             Resend HTTP API (RESEND_API_KEY, EMAIL_FROM)
 * Callers must never put document text in an email: it would leave our systems.
 */

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Replies go to the firm, not to the sending address. */
  replyTo?: string;
  attachments?: { filename: string; content: Buffer }[];
}

export async function sendEmail(email: Email): Promise<void> {
  const provider = process.env.EMAIL_PROVIDER ?? "console"; // read per call, so tests can switch it
  if (provider === "resend") return sendWithResend(email);
  if (provider !== "console") throw new Error(`Unknown EMAIL_PROVIDER "${provider}"`);
  const files = email.attachments?.map((a) => `${a.filename} (${a.content.length} bytes)`).join(", ");
  console.log(`[email] to=${email.to} subject=${JSON.stringify(email.subject)}${files ? ` attachments=${files}` : ""}\n${email.text}`);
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
      to: [email.to],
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
