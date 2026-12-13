import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";

/** Reminders across all of the user's matters: everything overdue plus the next `days` days. */
export const upcomingRouter = Router();
upcomingRouter.use(requireAuth);

upcomingRouter.get("/upcoming", async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 14, 1), 90);
  const until = new Date(Date.now() + days * 86_400_000);
  const reminders = await prisma.reminder.findMany({
    where: { status: "open", dueAt: { lte: until }, space: { userId: req.session!.userId } },
    orderBy: { dueAt: "asc" },
    take: 100,
    select: {
      id: true,
      title: true,
      kind: true,
      dueAt: true,
      allDay: true,
      space: { select: { id: true, name: true, matterNumber: true } },
    },
  });
  const now = new Date();
  res.json({ reminders, overdue: reminders.filter((r) => r.dueAt < now).length });
});
