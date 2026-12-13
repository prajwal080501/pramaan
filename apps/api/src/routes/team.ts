import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { ROLES, ctx, requirePermission, type Role } from "../lib/access.js";
import { AUTH_COOKIE, authCookieOptions, hashPassword, signToken, verifyToken } from "../lib/auth.js";
import { ConflictError, NotFoundError, ValidationError, email as emailField, oneOf, str } from "../lib/validate.js";
import { escapeHtml, sendEmail } from "../lib/email.js";
import { sendViaGmail } from "../lib/gmail.js";
import { handle } from "./clients.js";

/**
 * The firm's team: members and their roles, and email invitations. Reading the team is open to
 * every member (to pick assignees); changing it is admin only. A firm always keeps one admin.
 *
 * Invitations: a random token is emailed (and shown once to the admin, to share another way); only
 * its sha256 is stored. It expires after 7 days and works once.
 */

export const teamRouter = Router();
teamRouter.use(requireAuth);

const INVITE_DAYS = 7;
export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", lawyer: "Lawyer", staff: "Staff", accounts: "Accounts" };

const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

async function adminCount(tx: Prisma.TransactionClient, firmId: string) {
  return tx.membership.count({ where: { firmId, role: "admin" } });
}

teamRouter.get(
  "/",
  handle(async (req, res) => {
    const c = ctx(req);
    const [firm, members, invitations] = await Promise.all([
      prisma.firm.findUniqueOrThrow({ where: { id: c.firmId }, select: { id: true, name: true } }),
      prisma.membership.findMany({
        where: { firmId: c.firmId },
        orderBy: { createdAt: "asc" },
        select: { role: true, createdAt: true, user: { select: { id: true, name: true, email: true } } },
      }),
      c.role === "admin"
        ? prisma.invitation.findMany({
            where: { firmId: c.firmId, acceptedAt: null },
            orderBy: { createdAt: "desc" },
            select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
          })
        : [],
    ]);
    res.json({
      firm,
      role: c.role,
      members: members.map((m) => ({ ...m.user, role: m.role, joinedAt: m.createdAt, you: m.user.id === c.userId })),
      invitations: invitations.map((i) => ({ ...i, expired: i.expiresAt < new Date() })),
    });
  })
);

teamRouter.patch(
  "/",
  requirePermission("team"),
  handle(async (req, res) => {
    const name = str(req.body ?? {}, "name", { max: 160, required: true })!;
    res.json(await prisma.firm.update({ where: { id: ctx(req).firmId }, data: { name }, select: { id: true, name: true } }));
  })
);

/* ---------- Invitations ---------- */

/** Sends from the inviter's connected Gmail when there is one, else the default provider. */
async function sendInvite(invitationId: string, token: string, inviterId: string) {
  const inviterName = await nameOf(inviterId);
  const inv = await prisma.invitation.findUniqueOrThrow({ where: { id: invitationId }, include: { firm: { select: { name: true } } } });
  const link = `${appUrl()}/invite/${token}`;
  const role = ROLE_LABEL[inv.role as Role] ?? inv.role;
  const subject = `${inviterName} invited you to ${inv.firm.name} on Pramaan`;
  const text = `${inviterName} invited you to join ${inv.firm.name} on Pramaan as ${role}.\n\nAccept: ${link}\n\nThe link works once and expires in ${INVITE_DAYS} days.\n`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;color:#1d1d1f">
<p>${escapeHtml(inviterName)} invited you to join <strong>${escapeHtml(inv.firm.name)}</strong> on Pramaan as ${escapeHtml(role)}.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0071e3;color:#fff;text-decoration:none;padding:9px 18px;border-radius:980px">Accept invitation</a></p>
<p style="color:#6e6e73;font-size:13px">The link works once and expires in ${INVITE_DAYS} days.</p>
</div>`;
  const sentFrom = await sendViaGmail(inviterId, inviterName, { to: inv.email, subject, text, html });
  if (!sentFrom) await sendEmail({ to: inv.email, subject, text, html });
  return { inviteUrl: link, sentFrom };
}

async function nameOf(userId: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true } });
  return u.name || u.email;
}

teamRouter.post(
  "/invitations",
  requirePermission("team"),
  handle(async (req, res) => {
    const c = ctx(req);
    const b = req.body ?? {};
    const address = emailField(b, "email");
    if (!address) throw new ValidationError("email is required");
    const to = address.toLowerCase();
    const role = oneOf(b, "role", ROLES, true)!;
    const already = await prisma.membership.findFirst({ where: { firmId: c.firmId, user: { email: { equals: to, mode: "insensitive" } } } });
    if (already) throw new ConflictError("They're already in the firm.");
    const token = newToken();
    // One open invitation per address: a new one replaces the old.
    const inv = await prisma.$transaction(async (tx) => {
      await tx.invitation.deleteMany({ where: { firmId: c.firmId, email: to, acceptedAt: null } });
      return tx.invitation.create({
        data: { firmId: c.firmId, email: to, role, tokenHash: hashToken(token), invitedById: c.userId, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) },
        select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      });
    });
    const sent = await sendInvite(inv.id, token, c.userId);
    res.status(201).json({ ...inv, expired: false, ...sent });
  })
);

teamRouter.post(
  "/invitations/:id/resend",
  requirePermission("team"),
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const token = newToken();
    const { count } = await prisma.invitation.updateMany({
      where: { id: req.params.id, firmId: c.firmId, acceptedAt: null },
      data: { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) },
    });
    if (!count) throw new NotFoundError("Invitation not found");
    res.json({ success: true, ...(await sendInvite(req.params.id, token, c.userId)) });
  })
);

teamRouter.delete(
  "/invitations/:id",
  requirePermission("team"),
  handle<{ id: string }>(async (req, res) => {
    const { count } = await prisma.invitation.deleteMany({ where: { id: req.params.id, firmId: ctx(req).firmId, acceptedAt: null } });
    if (!count) throw new NotFoundError("Invitation not found");
    res.json({ success: true });
  })
);

/* ---------- Members ---------- */

teamRouter.patch(
  "/members/:userId",
  requirePermission("team"),
  handle<{ userId: string }>(async (req, res) => {
    const c = ctx(req);
    const role = oneOf(req.body ?? {}, "role", ROLES, true)!;
    await prisma.$transaction(async (tx) => {
      // Lock the firm's memberships so two admins can't demote each other at once.
      await tx.$queryRaw`SELECT "id" FROM "Membership" WHERE "firmId" = ${c.firmId} FOR UPDATE`;
      const m = await tx.membership.findUnique({ where: { firmId_userId: { firmId: c.firmId, userId: req.params.userId } } });
      if (!m) throw new NotFoundError("Member not found");
      if (m.role === "admin" && role !== "admin" && (await adminCount(tx, c.firmId)) <= 1) {
        throw new ConflictError("The firm needs at least one admin. Make someone else an admin first.");
      }
      await tx.membership.update({ where: { id: m.id }, data: { role } });
    });
    res.json({ success: true });
  })
);

/**
 * Remove someone from the firm (admin), or leave it (yourself). What they created stays with the
 * firm; their open reminders move to the admin removing them (or the first admin, if they left),
 * and they drop off restricted matters.
 */
teamRouter.delete(
  "/members/:userId",
  handle<{ userId: string }>(async (req, res) => {
    const c = ctx(req);
    const self = req.params.userId === c.userId;
    if (!self && c.role !== "admin") {
      res.status(403).json({ error: "Only an admin can remove people." });
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Membership" WHERE "firmId" = ${c.firmId} FOR UPDATE`;
      const m = await tx.membership.findUnique({ where: { firmId_userId: { firmId: c.firmId, userId: req.params.userId } } });
      if (!m) throw new NotFoundError("Member not found");
      if (m.role === "admin" && (await adminCount(tx, c.firmId)) <= 1) {
        throw new ConflictError("The firm needs at least one admin. Make someone else an admin first.");
      }
      const heir = self
        ? (await tx.membership.findFirst({ where: { firmId: c.firmId, role: "admin", userId: { not: m.userId } }, orderBy: { createdAt: "asc" } }))!.userId
        : c.userId;
      await tx.reminder.updateMany({
        where: { assigneeId: m.userId, status: { in: ["open", "suggested"] }, space: { firmId: c.firmId } },
        data: { assigneeId: heir },
      });
      await tx.spaceMember.deleteMany({ where: { userId: m.userId, space: { firmId: c.firmId } } });
      await tx.membership.delete({ where: { id: m.id } });
      await tx.user.updateMany({ where: { id: m.userId, lastFirmId: c.firmId }, data: { lastFirmId: null } });
    });
    res.json({ success: true });
  })
);

/* ---------- Accepting (public: the token is the proof) ---------- */

export const invitationsRouter = Router();

export async function findInvitation(token: string) {
  const inv = await prisma.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { firm: { select: { id: true, name: true } } },
  });
  if (!inv || inv.acceptedAt) throw new NotFoundError("This invitation has already been used or was withdrawn.");
  if (inv.expiresAt < new Date()) throw new NotFoundError("This invitation has expired. Ask for a new one.");
  return inv;
}

invitationsRouter.get(
  "/:token",
  handle<{ token: string }>(async (req, res) => {
    const inv = await findInvitation(req.params.token);
    const account = await prisma.user.findFirst({ where: { email: { equals: inv.email, mode: "insensitive" } }, select: { id: true } });
    res.json({ firm: inv.firm, role: inv.role, email: inv.email, hasAccount: !!account });
  })
);

/**
 * Join the firm. Signed in: the account's email must be the invited one. Not signed in: creates
 * the account for the invited email (name + password) and signs in. Single use: the acceptance is
 * claimed with a conditional update.
 */
export async function acceptInvitation(tx: Prisma.TransactionClient, invitationId: string, userId: string) {
  const claimed = await tx.invitation.updateMany({
    where: { id: invitationId, acceptedAt: null, expiresAt: { gt: new Date() } },
    data: { acceptedAt: new Date() },
  });
  if (!claimed.count) throw new NotFoundError("This invitation has already been used or was withdrawn.");
  const inv = await tx.invitation.findUniqueOrThrow({ where: { id: invitationId } });
  await tx.membership.upsert({
    where: { firmId_userId: { firmId: inv.firmId, userId } },
    create: { firmId: inv.firmId, userId, role: inv.role },
    update: {},
  });
  await tx.user.update({ where: { id: userId }, data: { lastFirmId: inv.firmId } });
  return inv;
}

invitationsRouter.post(
  "/:token/accept",
  handle<{ token: string }>(async (req, res) => {
    const inv = await findInvitation(req.params.token);
    const cookieToken = req.cookies?.[AUTH_COOKIE];
    const session = cookieToken ? await verifyToken(cookieToken) : null;

    if (session) {
      if (session.email.toLowerCase() !== inv.email.toLowerCase()) {
        throw new ValidationError(`This invitation is for ${inv.email}. Sign out and sign in with that address.`);
      }
      await prisma.$transaction((tx) => acceptInvitation(tx, inv.id, session.userId));
      res.json({ success: true, firm: inv.firm });
      return;
    }

    const b = req.body ?? {};
    const password = typeof b.password === "string" ? b.password : "";
    if (password.length < 8) throw new ValidationError("Choose a password of at least 8 characters.");
    const name = str(b, "name", { max: 120 }) ?? null;
    const existing = await prisma.user.findFirst({ where: { email: { equals: inv.email, mode: "insensitive" } } });
    if (existing) throw new ConflictError("You already have an account. Sign in to accept.");
    const passwordHash = await hashPassword(password);
    const user = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { email: inv.email, name, passwordHash } });
      await acceptInvitation(tx, inv.id, u.id);
      return u;
    });
    res.cookie(AUTH_COOKIE, await signToken({ userId: user.id, email: user.email }), authCookieOptions);
    res.status(201).json({ success: true, firm: inv.firm });
  })
);
