import type { Request, Response, NextFunction } from "express";
import { Router } from "express";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { verifyMcpToken } from "../lib/auth.js";
import { resolveCtx } from "../lib/access.js";
import { createPramaanServer, ctxFrom } from "./server.js";

/*
 * POST /api/mcp: Pramaan as an MCP server (Streamable HTTP, stateless: a fresh server per
 * request, so it runs the same on Vercel). Callers send `Authorization: Bearer <MCP token>` from
 * POST /api/auth/mcp-token. The token says who they are; firm, role and visibility are read from
 * the database on every request, like requireAuth, so removing someone takes effect at once.
 */

const handler = createMcpHandler((req) => createPramaanServer(ctxFrom(req)), {
  onerror: (err) => console.error("MCP:", err.message),
});
const serve = toNodeHandler(handler);

declare module "express-serve-static-core" {
  interface Request {
    /** Read by toNodeHandler and passed to the server factory as `authInfo`. */
    auth?: { token: string; clientId: string; scopes: string[]; expiresAt?: number; extra?: Record<string, unknown> };
  }
}

async function requireMcpToken(req: Request, res: Response, next: NextFunction) {
  const header = req.get("Authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const session = token ? await verifyMcpToken(token) : null;
  if (!session) {
    res
      .status(401)
      .set("WWW-Authenticate", 'Bearer realm="pramaan"')
      .json({ error: "Create a token in Pramaan (Settings → Connect an AI assistant) and send it as a Bearer token." });
    return;
  }
  const c = await resolveCtx(session.userId, session.email);
  if (!c) {
    res.status(403).json({ error: "You're not part of a firm." });
    return;
  }
  req.auth = { token, clientId: session.userId, scopes: [], expiresAt: session.expiresAt, extra: { ctx: c } };
  next();
}

export const mcpRouter = Router();
mcpRouter.all("/", requireMcpToken, (req, res) => serve(req, res, req.body));
