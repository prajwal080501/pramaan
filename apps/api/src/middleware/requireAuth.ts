import type { Request, Response, NextFunction } from "express";
import { AUTH_COOKIE, verifyToken, type Session } from "../lib/auth.js";
import { resolveCtx, type Ctx } from "../lib/access.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      session?: Session;
      ctx?: Ctx;
    }
  }
}

/** The session token from the cookie (web) or an `Authorization: Bearer` header (mobile). */
function tokenOf(req: Request): string | undefined {
  const header = req.get("Authorization");
  if (header?.startsWith("Bearer ")) return header.slice(7).trim();
  return req.cookies?.[AUTH_COOKIE];
}

/** Signed in, whether or not they belong to a firm (e.g. /auth/me, accepting an invitation). */
export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const token = tokenOf(req);
  const session = token ? await verifyToken(token) : null;
  if (!session) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  req.session = session;
  next();
}

/** Signed in and working in a firm: sets req.ctx with the role read from the database. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = tokenOf(req);
  const session = token ? await verifyToken(token) : null;
  if (!session) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  req.session = session;
  const c = await resolveCtx(session.userId, session.email);
  if (!c) {
    res.status(403).json({ error: "You're not part of a firm.", code: "no_firm" });
    return;
  }
  req.ctx = c;
  next();
}
