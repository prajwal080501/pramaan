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
import { requireAuth } from "../middleware/requireAuth.js";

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
  const user = await prisma.user.create({
    data: { email, passwordHash, name: name || null },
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
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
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

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.session!.userId },
    select: { id: true, email: true, name: true, timezone: true, emailReminders: true },
  });
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json(user);
});

/** Reminder settings: time zone (for emails and all-day reminders) and the email switch. */
authRouter.patch("/me", requireAuth, async (req, res) => {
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
          where: { allDay: true, status: { in: ["open", "suggested"] }, space: { userId } },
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
    res.json(user);
  } catch (err) {
    if (err instanceof ValidationError) res.status(400).json({ error: err.message });
    else throw err;
  }
});
