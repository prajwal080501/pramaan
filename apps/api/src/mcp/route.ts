import type { Request, Response, NextFunction } from "express";
import { Router } from "express";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { hit, tooMany } from "../lib/rateLimit.js";
import { createPramaanServer, sessionFrom } from "./server.js";
import { ALL_SCOPES, resourceMetadataUrl, verifyAccessToken } from "./tokens.js";

/*
 * POST /api/mcp: Pramaan as an MCP server (Streamable HTTP, stateless: a fresh server per
 * request, so it runs the same on Vercel). Callers send `Authorization: Bearer <token>`: an OAuth
 * access token, or a token made in Settings. verifyAccessToken checks it is live, issued for this
 * endpoint, in a firm that allows assistants, for someone still in that firm; the role is read
 * from the database on every request, like requireAuth.
 *
 * Without a valid token the answer is 401 with a WWW-Authenticate challenge naming our Protected
 * Resource Metadata, which is how OAuth-capable clients find the sign-in flow (RFC 9728).
 */

const handler = createMcpHandler((req) => createPramaanServer(sessionFrom(req)), {
  onerror: (err) => console.error("MCP:", err.message),
});
const serve = toNodeHandler(handler);

/** Per connection, and per person across all their connections. */
const PER_GRANT = { limit: 60, windowSeconds: 60 };
const PER_USER = { limit: 600, windowSeconds: 3600 };

declare module "express-serve-static-core" {
  interface Request {
    /** Read by toNodeHandler and passed to the server factory as `authInfo`. */
    auth?: { token: string; clientId: string; scopes: string[]; expiresAt?: number; extra?: Record<string, unknown> };
  }
}

function challenge(res: Response, status: 401 | 403, error: string, description: string) {
  const params = [`resource_metadata="${resourceMetadataUrl()}"`, `scope="${ALL_SCOPES}"`];
  if (error) params.unshift(`error="${error}"`, `error_description="${description}"`);
  res.status(status).set("WWW-Authenticate", `Bearer ${params.join(", ")}`).json({ error: error || "unauthorized", error_description: description });
}

async function requireMcpToken(req: Request, res: Response, next: NextFunction) {
  const header = req.get("Authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return challenge(res, 401, "", "Sign in to Pramaan to connect this assistant.");
  const v = await verifyAccessToken(token);
  if (!v.ok) {
    if (v.reason === "disabled") return challenge(res, 403, "access_denied", "Your firm has turned off AI assistants.");
    return challenge(res, 401, "invalid_token", "The token is invalid, expired or disconnected.");
  }
  try {
    const [g, u] = await Promise.all([hit(`mcp-grant:${v.grantId}`, PER_GRANT), hit(`mcp-user:${v.ctx.userId}`, PER_USER)]);
    if (!g.ok || !u.ok) return tooMany(res, Math.max(g.ok ? 0 : g.retryAfter, u.ok ? 0 : u.retryAfter), "Too many requests from this assistant. Try again shortly.");
  } catch (err) {
    console.error("MCP rate limit failed:", err instanceof Error ? err.message : err);
  }
  req.auth = { token, clientId: v.grantId, scopes: v.scopes, expiresAt: v.expiresAt, extra: { ctx: v.ctx, grantId: v.grantId, scopes: v.scopes, label: v.label } };
  next();
}

export const mcpRouter = Router();
mcpRouter.all("/", requireMcpToken, (req, res) => serve(req, res, req.body));
