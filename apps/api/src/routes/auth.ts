import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import {
  AUTH_COOKIE,
  authCookieOptions,
  hashPassword,
  signToken,
  verifyPassword,
} from "../lib/auth.js";
import { ValidationError, bool, defined, timezone } from "../lib/validate.js";
import { ALL_DAY_HOUR, syncAlerts, zonedTime } from "../lib/reminders.js";
import { requireUser } from "../middleware/requireAuth.js";
import { createFirmFor, permissions, resolveCtx } from "../lib/access.js";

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
  res.json({ id: user.id, email: user.email, name: user.name });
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
  res.json({ id: user.id, email: user.email, name: user.name });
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
      id: true, email: true, name: true, timezone: true, emailReminders: true,
      memberships: { select: { role: true, firm: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!user) return null;
  const c = await resolveCtx(userId, email);
  const { memberships, ...rest } = user;
  const current = memberships.find((m) => m.firm.id === c?.firmId);
  return {
    ...rest,
    firm: current ? current.firm : null,
    role: c?.role ?? null,
    permissions: c ? permissions(c.role) : [],
    firms: memberships.map((m) => ({ ...m.firm, role: m.role })),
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

/** Reminder settings: time zone (for emails and all-day reminders) and the email switch. */
authRouter.patch("/me", requireUser, async (req, res) => {
  try {
    const b = req.body ?? {};
    const data = defined({ timezone: timezone(b, "timezone"), emailReminders: bool(b, "emailReminders") });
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
