import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { blobAuth } from "../lib/storage.js";
import {
  AUTH_COOKIE,
  authCookieOptions,
  hashPassword,
  signToken,
  verifyPassword,
  verifyToken,
  signGmailTicket,
  verifyGmailTicket,
  signMcpToken,
  MCP_TOKEN_DAYS,
} from "../lib/auth.js";
import { disconnectGmail, saveGmailSender } from "../lib/gmail.js";
import { ValidationError, bool, defined, timezone } from "../lib/validate.js";
import { ALL_DAY_HOUR, syncAlerts, zonedTime } from "../lib/reminders.js";
import { requireAuth, requireUser } from "../middleware/requireAuth.js";
import { createFirmFor, permissions, resolveCtx } from "../lib/access.js";
import { exchangeCode, googleConfigured, safeNext, signInWithGoogle, startGoogleAuth, verifyGoogleIdToken } from "../lib/google.js";
import { NotFoundError } from "../lib/validate.js";

export const authRouter = Router();

authRouter.post("/signup", async (req, res) => {
  const { email, password, name } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required" });
    return;
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const passwordHash = await hashPassword(password);
  // Every new account starts its own firm as its admin; joining another firm is by invitation.
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { email, passwordHash, name: name || null } });
    await createFirmFor(tx, u.id, typeof req.body.firmName === "string" && req.body.firmName.trim() ? req.body.firmName.trim().slice(0, 160) : name || email);
    return u;
  });

  const token = await signToken({ userId: user.id, email: user.email });
  res.cookie(AUTH_COOKIE, token, authCookieOptions);
  res.json({ id: user.id, email: user.email, name: user.name, ...(req.body.client === "mobile" ? { token } : {}) });
});

authRouter.post("/login", async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required" });
    return;
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (user && !user.passwordHash) {
    res.status(401).json({ error: "This account signs in with Google. Use Continue with Google." });
    return;
  }
  if (!user || !(await verifyPassword(password, user.passwordHash!))) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const token = await signToken({ userId: user.id, email: user.email });
  res.cookie(AUTH_COOKIE, token, authCookieOptions);
  // Mobile apps can't use the httpOnly cookie: they ask for the token to send as a Bearer header.
  res.json({ id: user.id, email: user.email, name: user.name, ...(req.body.client === "mobile" ? { token } : {}) });
});

/* ---------- Sign in with Google ---------- */

/** Which sign-in methods the login page should offer. */
authRouter.get("/providers", (_req, res) => {
  // uploads: "blob" / "blob-presigned" = the browser uploads PDFs straight to private Vercel Blob
  // storage first (client token / presigned URL); "direct" = multipart to the API.
  res.json({ password: true, google: googleConfigured(), uploads: { oidc: "blob-presigned", token: "blob", none: "direct" }[blobAuth() ?? "none"] });
});

const OAUTH_COOKIE = "g_oauth";
const oauthCookie = { ...authCookieOptions, maxAge: 10 * 60 * 1000, path: "/api/auth/google" };

/** Web: send the browser to Google, remembering state, the PKCE verifier and where to go after. */
authRouter.get("/google/start", (req, res) => {
  if (!googleConfigured()) {
    res.redirect("/login?error=" + encodeURIComponent("Google sign-in isn't set up on this server."));
    return;
  }
  const { url, state, verifier } = startGoogleAuth();
  const invite = typeof req.query.invite === "string" ? req.query.invite.slice(0, 100) : "";
  res.cookie(OAUTH_COOKIE, JSON.stringify({ state, verifier, next: safeNext(req.query.next), invite }), oauthCookie);
  res.redirect(url);
});

/**
 * Web: connect the signed-in user's Gmail so invitations go out from it. Same callback URL as
 * sign-in (one redirect URI in Google Cloud); the cookie says which flow it is and for whom.
 */
authRouter.get("/google/gmail/start", requireUser, (req, res) => {
  const next = safeNext(req.query.next);
  const back = (msg: string) => res.redirect(`${next}${next.includes("?") ? "&" : "?"}gmail_error=${encodeURIComponent(msg)}`);
  if (!googleConfigured()) return void back("Google isn't set up on this server.");
  const { url, state, verifier } = startGoogleAuth({ gmail: true, loginHint: req.session!.email });
  res.cookie(OAUTH_COOKIE, JSON.stringify({ state, verifier, next, purpose: "gmail", userId: req.session!.userId }), oauthCookie);
  res.redirect(url);
});

/**
 * Mobile: the app can't hand its Bearer token to a browser, so it asks for a short-lived ticket
 * and opens this URL in a browser tab. Google sends the result back to the app (pramaan://gmail).
 * Without a session cookie, the Google account must be the user's own sign-in email: a ticket
 * sent to someone else can't attach their Gmail to another account.
 */
authRouter.post("/google/gmail/ticket", requireUser, async (req, res) => {
  if (!googleConfigured()) {
    res.status(404).json({ error: "Google isn't set up on this server." });
    return;
  }
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  res.json({ url: `${base}/api/auth/google/gmail/app-start?ticket=${encodeURIComponent(await signGmailTicket(req.session!.userId))}` });
});

const APP_RETURN = "pramaan://gmail";
const appReturn = (q: Record<string, string>) => `${APP_RETURN}?${new URLSearchParams(q)}`;

authRouter.get("/google/gmail/app-start", async (req, res) => {
  const userId = typeof req.query.ticket === "string" ? await verifyGmailTicket(req.query.ticket) : null;
  if (!userId) return void res.redirect(appReturn({ status: "error", message: "That link expired. Try again from the app." }));
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user || !googleConfigured()) return void res.redirect(appReturn({ status: "error", message: "Gmail can't be connected right now." }));
  const { url, state, verifier } = startGoogleAuth({ gmail: true, loginHint: user.email });
  res.cookie(OAUTH_COOKIE, JSON.stringify({ state, verifier, purpose: "gmail", userId, app: true }), oauthCookie);
  res.redirect(url);
});

/** Stop sending from Gmail: revokes the grant at Google and deletes the stored token. */
authRouter.delete("/google/gmail", requireUser, async (req, res) => {
  await disconnectGmail(req.session!.userId);
  res.json({ success: true });
});

/** Web: Google sends the browser back here with a code. */
authRouter.get("/google/callback", async (req, res) => {
  const { maxAge: _m, ...clear } = oauthCookie;
  res.clearCookie(OAUTH_COOKIE, clear);
  let saved: { state?: string; verifier?: string; next?: string; invite?: string; purpose?: string; userId?: string; app?: boolean } = {};
  try {
    saved = JSON.parse(req.cookies?.[OAUTH_COOKIE] ?? "{}");
  } catch {
    /* treated as missing below */
  }
  if (saved.purpose === "gmail") return void gmailCallback(req, res, saved);
  const fail = (msg: string) => res.redirect("/login?error=" + encodeURIComponent(msg));
  if (typeof req.query.error === "string") return void fail("Google sign-in was cancelled.");
  if (!saved.state || req.query.state !== saved.state || typeof req.query.code !== "string" || !saved.verifier) {
    return void fail("Google sign-in expired. Please try again.");
  }
  try {
    const claims = await verifyGoogleIdToken((await exchangeCode(req.query.code, saved.verifier)).id_token);
    const user = await signInWithGoogle(claims, saved.invite || null);
    res.cookie(AUTH_COOKIE, await signToken({ userId: user.id, email: user.email }), authCookieOptions);
    res.redirect(saved.invite ? "/dashboard" : safeNext(saved.next));
  } catch (err) {
    fail(err instanceof ValidationError || err instanceof NotFoundError ? err.message : "Google sign-in failed. Please try again.");
  }
});

/** The Gmail-connect leg of the callback: only for the same signed-in user who started it. */
async function gmailCallback(
  req: import("express").Request,
  res: import("express").Response,
  saved: { state?: string; verifier?: string; next?: string; userId?: string; app?: boolean }
) {
  const next = safeNext(saved.next);
  const sep = next.includes("?") ? "&" : "?";
  const fail = (msg: string) =>
    res.redirect(saved.app ? appReturn({ status: "error", message: msg }) : `${next}${sep}gmail_error=${encodeURIComponent(msg)}`);
  if (typeof req.query.error === "string") return fail("Gmail wasn't connected.");
  if (!saved.state || req.query.state !== saved.state || typeof req.query.code !== "string" || !saved.verifier) {
    return fail("That took too long. Please try again.");
  }
  // Web: the browser's own session must be the user who started. App: the ticket named the user,
  // and the Google account must be that user's sign-in email (checked below).
  const userId = saved.app ? saved.userId : (await verifyToken(req.cookies?.[AUTH_COOKIE] ?? ""))?.userId;
  if (!userId || userId !== saved.userId) return fail("Sign in again, then connect Gmail.");
  try {
    const tokens = await exchangeCode(req.query.code, saved.verifier);
    const claims = await verifyGoogleIdToken(tokens.id_token);
    if (saved.app) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      if (!user || user.email.toLowerCase() !== claims.email) {
        return fail(`Choose the Google account ${user?.email ?? "you sign in with"}. To use another Gmail, connect it from the website.`);
      }
    }
    await saveGmailSender(userId, claims, tokens);
    res.redirect(saved.app ? appReturn({ status: "connected" }) : `${next}${sep}gmail=connected`);
  } catch (err) {
    fail(err instanceof ValidationError ? err.message : "Gmail couldn't be connected. Please try again.");
  }
}

/**
 * Mobile (and any client with a Google ID token): verify it and sign in. Returns the session as a
 * cookie and as `token` for an Authorization: Bearer header.
 */
authRouter.post("/google/token", async (req, res) => {
  const idToken = typeof req.body?.idToken === "string" ? req.body.idToken : "";
  if (!idToken) {
    res.status(400).json({ error: "idToken is required" });
    return;
  }
  let claims;
  try {
    claims = await verifyGoogleIdToken(idToken);
  } catch (err) {
    res.status(401).json({ error: err instanceof ValidationError ? err.message : "Invalid Google token" });
    return;
  }
  try {
    const user = await signInWithGoogle(claims, typeof req.body?.invite === "string" ? req.body.invite : null);
    const token = await signToken({ userId: user.id, email: user.email });
    res.cookie(AUTH_COOKIE, token, authCookieOptions);
    res.json({ token, created: user.created, me: await meOut(user.id, user.email) });
  } catch (err) {
    if (err instanceof ValidationError) res.status(400).json({ error: err.message });
    else if (err instanceof NotFoundError) res.status(404).json({ error: err.message });
    else throw err;
  }
});

authRouter.post("/logout", (_req, res) => {
  const { maxAge: _maxAge, ...opts } = authCookieOptions;
  res.clearCookie(AUTH_COOKIE, opts);
  res.json({ success: true });
});

/** The user, the firm they're working in (null if none), their role and permissions, and all their firms. */
export async function meOut(userId: string, email: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, email: true, name: true, timezone: true, emailReminders: true, morningBrief: true,
      memberships: { select: { role: true, firm: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } },
      gmailSender: { select: { email: true } },
    },
  });
  if (!user) return null;
  const c = await resolveCtx(userId, email);
  const { memberships, gmailSender, ...rest } = user;
  const current = memberships.find((m) => m.firm.id === c?.firmId);
  return {
    ...rest,
    firm: current ? current.firm : null,
    role: c?.role ?? null,
    permissions: c ? permissions(c.role) : [],
    firms: memberships.map((m) => ({ ...m.firm, role: m.role })),
    /** The Gmail address invitations are sent from, if connected. */
    gmailSender: gmailSender?.email ?? null,
    googleAvailable: googleConfigured(),
  };
}

authRouter.get("/me", requireUser, async (req, res) => {
  const me = await meOut(req.session!.userId, req.session!.email);
  if (!me) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json(me);
});

/**
 * A token to connect an AI assistant to /api/mcp as this user (read-only tools). Only a real
 * session can ask for one: an MCP token has an audience, so it is not accepted here.
 */
authRouter.post("/mcp-token", requireAuth, async (req, res) => {
  const token = await signMcpToken(req.session!.userId, req.session!.email);
  res.json({ token, expiresInDays: MCP_TOKEN_DAYS });
});

/** Work in another firm the user belongs to. */
authRouter.post("/switch-firm", requireUser, async (req, res) => {
  const firmId = typeof req.body?.firmId === "string" ? req.body.firmId : "";
  const m = firmId
    ? await prisma.membership.findUnique({ where: { firmId_userId: { firmId, userId: req.session!.userId } } })
    : null;
  if (!m) {
    res.status(404).json({ error: "Firm not found" });
    return;
  }
  await prisma.user.update({ where: { id: req.session!.userId }, data: { lastFirmId: firmId } });
  res.json(await meOut(req.session!.userId, req.session!.email));
});

/** Start a new firm (e.g. after being removed from the only one), as its admin. */
authRouter.post("/firms", requireUser, async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 160) : "";
  if (!name) {
    res.status(400).json({ error: "name is required" });
    return;
  }
  await prisma.$transaction((tx) => createFirmFor(tx, req.session!.userId, name));
  res.status(201).json(await meOut(req.session!.userId, req.session!.email));
});

/** Reminder settings: time zone (for emails and all-day reminders), the email switch and the morning brief. */
authRouter.patch("/me", requireUser, async (req, res) => {
  try {
    const b = req.body ?? {};
    const data = defined({
      timezone: timezone(b, "timezone"),
      emailReminders: bool(b, "emailReminders"),
      morningBrief: bool(b, "morningBrief"),
    });
    const userId = req.session!.userId;
    const user = await prisma.$transaction(async (tx) => {
      const before = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
      const updated = await tx.user.update({
        where: { id: userId },
        data,
        select: { id: true, email: true, name: true, timezone: true, emailReminders: true },
      });
      // All-day reminders are 09:00 local time: keep them on the same calendar day in the new zone.
      if (data.timezone && data.timezone !== before.timezone) {
        const allDay = await tx.reminder.findMany({
          where: { allDay: true, status: { in: ["open", "suggested"] }, assigneeId: userId },
          select: { id: true, dueAt: true },
        });
        for (const r of allDay) {
          const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: before.timezone }).format(r.dueAt);
          await tx.reminder.update({ where: { id: r.id }, data: { dueAt: zonedTime(ymd, ALL_DAY_HOUR, 0, data.timezone) } });
          await syncAlerts(tx, r.id);
        }
      }
      return updated;
    });
    res.json({ ...user, ...(await meOut(userId, req.session!.email)) });
  } catch (err) {
    if (err instanceof ValidationError) res.status(400).json({ error: err.message });
    else throw err;
  }
});
