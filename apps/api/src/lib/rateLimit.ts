import type { Request, Response, NextFunction } from "express";
import { prisma } from "./prisma.js";

/*
 * Fixed-window rate limits, counted in Postgres (one upsert per hit) so they hold across
 * serverless instances, where an in-memory counter would reset on every cold start.
 */

export type Limit = { limit: number; windowSeconds: number };

/** Count one hit for `key`; `ok` is false once the window's limit is passed. */
export async function hit(key: string, { limit, windowSeconds }: Limit, now = Date.now()) {
  const size = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now / size) * size);
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count") VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT ("key", "windowStart") DO UPDATE SET "count" = "RateLimit"."count" + 1
    RETURNING "count"`;
  const retryAfter = Math.max(1, Math.ceil((windowStart.getTime() + size - now) / 1000));
  return { ok: Number(row.count) <= limit, retryAfter };
}

/** Answer 429 with Retry-After when over the limit. */
export function tooMany(res: Response, retryAfter: number, message = "Too many requests. Try again shortly.") {
  res.status(429).set("Retry-After", String(retryAfter)).json({ error: "rate_limited", error_description: message });
}

/**
 * The caller's IP for per-IP limits. Vercel sets x-forwarded-for itself (the client's address
 * first); a directly reachable server could be sent a forged one, so per-IP limits are a brake
 * on abuse, not an identity.
 */
export function clientIp(req: Request): string {
  const forwarded = req.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.socket.remoteAddress || "unknown";
}

/** Express middleware: limit by a key derived from the request (null skips the limit). */
export function rateLimit(name: string, limit: Limit, keyOf: (req: Request) => string | null = clientIp) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = keyOf(req);
    if (!key) return next();
    try {
      const r = await hit(`${name}:${key}`, limit);
      if (!r.ok) return tooMany(res, r.retryAfter);
    } catch (err) {
      // A counter failure must not take the endpoint down with it.
      console.error(`Rate limit ${name} failed:`, err instanceof Error ? err.message : err);
    }
    next();
  };
}

/** Delete counters from finished windows (run by the scheduled work). */
export function cleanRateLimits(now = new Date()) {
  return prisma.rateLimit.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } });
}
