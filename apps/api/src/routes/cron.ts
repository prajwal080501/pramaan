import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { runScheduledWork } from "../lib/reminders.js";

/**
 * GET/POST /api/cron/tick: the scheduled work, for hosts without a long-running process
 * (Vercel). An external scheduler calls it every minute with Authorization: Bearer $CRON_SECRET
 * (Vercel's own cron sends the same header). Without CRON_SECRET the route doesn't exist.
 * Safe to call more often or twice at once: every part claims its rows before acting.
 */
export const cronRouter = Router();

function authorised(header: string | undefined, secret: string) {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

cronRouter.all("/tick", async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || (req.method !== "GET" && req.method !== "POST")) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (!authorised(req.get("authorization"), secret)) {
    res.status(401).json({ error: "Unauthorised" });
    return;
  }
  res.json(await runScheduledWork());
});
