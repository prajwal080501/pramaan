import { randomBytes } from "node:crypto";
import { prisma } from "./prisma.js";
import { decryptSecret, encryptSecret } from "./billing/secrets.js";
import { GMAIL_SEND_SCOPE, type GoogleClaims, type GoogleTokens } from "./google.js";
import { ValidationError } from "./validate.js";
import { recipients, sendEmail, type Email } from "./email.js";

/**
 * Sending from the user's own Gmail: invitations, invoice emails and their drafts. The user connects once (scope gmail.send only:
 * we can send as them, never read their mail); the refresh token is stored encrypted. Every send
 * trades it for a short-lived access token. If Google says the grant is gone (revoked in their
 * Google account, password change, 6 months unused), the connection is deleted and the caller
 * falls back to the default email provider.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

/** Store the connection from a completed OAuth exchange. */
export async function saveGmailSender(userId: string, claims: GoogleClaims, tokens: GoogleTokens) {
  if (!claims.email_verified) throw new ValidationError("That Google email isn't verified.");
  if (!tokens.scope?.split(" ").includes(GMAIL_SEND_SCOPE)) {
    throw new ValidationError("Gmail permission wasn't granted. Tick “Send email on your behalf” and try again.");
  }
  if (!tokens.refresh_token) throw new ValidationError("Google didn't return offline access. Please try again.");
  const refreshTokenEnc = encryptSecret(tokens.refresh_token);
  await prisma.gmailSender.upsert({
    where: { userId },
    create: { userId, email: claims.email, refreshTokenEnc },
    update: { email: claims.email, refreshTokenEnc, createdAt: new Date() },
  });
}

export async function gmailSenderOf(userId: string) {
  return prisma.gmailSender.findUnique({ where: { userId }, select: { email: true, refreshTokenEnc: true } });
}

class GrantGone extends Error {}

async function accessToken(refreshTokenEnc: string): Promise<string> {
  let refresh: string;
  try {
    refresh = decryptSecret(refreshTokenEnc);
  } catch {
    throw new GrantGone("stored token unreadable");
  }
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (data.error === "invalid_grant" || data.error === "unauthorized_client") throw new GrantGone(data.error);
  if (!res.ok || !data.access_token) throw new Error(`Google token refresh failed: ${res.status} ${data.error ?? ""}`);
  return data.access_token;
}

/** RFC 2047 for non-ASCII header text (names, subjects). */
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
const noBreaks = (s: string) => s.replace(/[\r\n]+/g, " ");
const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n");

function mime(from: { name: string; email: string }, email: Email): string {
  const tag = randomBytes(12).toString("hex");
  const alt = `pramaan-alt-${tag}`;
  const mixed = `pramaan-mix-${tag}`;
  const files = email.attachments ?? [];
  const list = (xs: string[]) => xs.map(noBreaks).join(", ");
  const body = [
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    "",
    `--${alt}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(email.text, "utf8").toString("base64")),
    `--${alt}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(Buffer.from(email.html, "utf8").toString("base64")),
    `--${alt}--`,
  ];
  const lines = [
    `From: ${header(noBreaks(from.name).replace(/["\\]/g, ""))} <${from.email}>`,
    `To: ${list(recipients(email.to))}`,
    ...(email.cc?.length ? [`Cc: ${list(email.cc)}`] : []),
    `Subject: ${header(noBreaks(email.subject))}`,
    ...(email.replyTo ? [`Reply-To: ${noBreaks(email.replyTo)}`] : []),
    "MIME-Version: 1.0",
    ...(files.length
      ? [
          `Content-Type: multipart/mixed; boundary="${mixed}"`,
          "",
          `--${mixed}`,
          ...body,
          ...files.flatMap((f) => {
            const name = header(noBreaks(f.filename).replace(/["\\]/g, "_"));
            return [
              `--${mixed}`,
              `Content-Type: ${f.contentType ?? "application/octet-stream"}; name="${name}"`,
              `Content-Disposition: attachment; filename="${name}"`,
              "Content-Transfer-Encoding: base64",
              "",
              wrap76(f.content.toString("base64")),
            ];
          }),
          `--${mixed}--`,
        ]
      : body),
    "",
  ];
  return lines.join("\r\n");
}

/**
 * Send from the user's connected Gmail. Returns the address it went from, or null when the user
 * has no (working) connection, so the caller can use the default provider instead.
 */
export async function sendViaGmail(userId: string, fromName: string, email: Email): Promise<string | null> {
  const sender = await gmailSenderOf(userId);
  if (!sender || !process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return null;
  try {
    const token = await accessToken(sender.refreshTokenEnc);
    const res = await fetch(SEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: Buffer.from(mime({ name: fromName, email: sender.email }, email)).toString("base64url") }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) throw new GrantGone(`send ${res.status}`);
    if (!res.ok) throw new Error(`Gmail send failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 300)}`);
    return sender.email;
  } catch (err) {
    if (err instanceof GrantGone) {
      console.warn(`[gmail] connection for user ${userId} no longer works (${err.message}); removed`);
      await prisma.gmailSender.deleteMany({ where: { userId } });
      return null;
    }
    console.error("[gmail] send failed, falling back to the default provider:", err);
    return null;
  }
}

/** Disconnect: revoke the grant at Google (best effort) and delete the stored token. */
export async function disconnectGmail(userId: string) {
  const sender = await gmailSenderOf(userId);
  if (!sender) return;
  try {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: decryptSecret(sender.refreshTokenEnc) }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    /* the row goes regardless */
  }
  await prisma.gmailSender.deleteMany({ where: { userId } });
}

/** Where an email the user sends will come from: their Gmail if connected, else Pramaan's address. */
export async function senderFor(userId: string): Promise<{ gmail: string | null; fallback: string }> {
  const s = await gmailSenderOf(userId);
  const ok = !!s && !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
  return { gmail: ok ? s!.email : null, fallback: process.env.EMAIL_FROM ?? "Pramaan" };
}

/**
 * Send an email the user asked to send: from their connected Gmail, otherwise from Pramaan's
 * address with replies going to them. Returns the address it went from.
 */
export async function sendAsUser(userId: string, email: Email): Promise<string> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true } });
  const via = await sendViaGmail(userId, u.name || u.email, email);
  if (via) return via;
  await sendEmail({ ...email, replyTo: email.replyTo ?? u.email });
  return process.env.EMAIL_FROM ?? "Pramaan";
}
