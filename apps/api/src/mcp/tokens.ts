import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { appUrl } from "../lib/appUrl.js";
import { resolveCtxInFirm, type Ctx } from "../lib/access.js";

/*
 * Tokens for AI assistants (MCP). Opaque random strings; only their sha256 is stored, so a
 * database leak doesn't leak working tokens, and deleting a row revokes at once. Every token
 * hangs off an McpGrant (one connected assistant), which is what users see and disconnect.
 *
 * - OAuth: a 1-hour access token and a 30-day refresh token that rotates on every use.
 * - Settings: one 30-day access token, shown once, for clients that take a static header.
 */

/**
 * matters:read: read what the user can see. matters:write: save drafts, and (when the firm's
 * aiActions switch is on) create clients, matters and draft invoices. Connections made before
 * matters:write existed keep read only until reconnected.
 */
export const SCOPE = "matters:read";
export const WRITE_SCOPE = "matters:write";
export const SCOPES = [SCOPE, WRITE_SCOPE] as const;
export const ALL_SCOPES = SCOPES.join(" ");
const HOUR = 60 * 60;
const DAY = 24 * HOUR;
export const ACCESS_TTL = HOUR;
export const REFRESH_TTL = 30 * DAY;
export const STATIC_TTL = 30 * DAY;

/** OAuth issuer (the web origin) and the MCP server's canonical URL, which is the token audience. */
export const issuer = () => appUrl();
export const mcpResource = () => `${appUrl()}/api/mcp`;
export const resourceMetadataUrl = () => `${appUrl()}/.well-known/oauth-protected-resource/api/mcp`;

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
/** Prefixed so secret scanners (and people) can recognise a leaked Pramaan token. */
const newToken = (prefix: "pmn_at" | "pmn_rt" | "pmn_ac") => `${prefix}_${randomBytes(32).toString("base64url")}`;
export const newAuthCode = () => newToken("pmn_ac");

/** Compare resource URIs as RFC 8707 asks: scheme and host case-insensitive, no fragment or trailing slash. */
export function sameResource(a: string, b: string): boolean {
  const canon = (s: string) => {
    try {
      const u = new URL(s);
      u.hash = "";
      return u.toString().replace(/\/+$/, "");
    } catch {
      return null;
    }
  };
  const x = canon(a);
  return x !== null && x === canon(b);
}

type Tx = Prisma.TransactionClient;

/** New access (and optionally refresh) tokens for a grant. */
export async function issueTokens(tx: Tx, grantId: string, opts: { refresh: boolean; accessTtl: number }) {
  const access = newToken("pmn_at");
  const now = Date.now();
  const rows: Prisma.McpTokenCreateManyInput[] = [
    { grantId, kind: "access", hash: hashToken(access), expiresAt: new Date(now + opts.accessTtl * 1000) },
  ];
  let refresh: string | undefined;
  if (opts.refresh) {
    refresh = newToken("pmn_rt");
    rows.push({ grantId, kind: "refresh", hash: hashToken(refresh), expiresAt: new Date(now + REFRESH_TTL * 1000) });
  }
  await tx.mcpToken.createMany({ data: rows });
  return { access, refresh, expiresIn: opts.accessTtl };
}

/** A connection made from Settings: one long-lived access token for a static Authorization header. */
export async function createStaticGrant(userId: string, firmId: string) {
  return prisma.$transaction(async (tx) => {
    const grant = await tx.mcpGrant.create({
      data: { userId, firmId, label: "Token for Claude Code", scope: ALL_SCOPES, resource: mcpResource() },
    });
    const { access } = await issueTokens(tx, grant.id, { refresh: false, accessTtl: STATIC_TTL });
    return { token: access, grantId: grant.id, expiresInDays: STATIC_TTL / DAY };
  });
}

/** Disconnect: the grant is marked revoked and its tokens deleted, in one step. */
export async function revokeGrants(where: Prisma.McpGrantWhereInput) {
  return prisma.$transaction(async (tx) => {
    const grants = await tx.mcpGrant.findMany({ where: { ...where, revokedAt: null }, select: { id: true } });
    const ids = grants.map((g) => g.id);
    if (!ids.length) return 0;
    await tx.mcpToken.deleteMany({ where: { grantId: { in: ids } } });
    await tx.mcpGrant.updateMany({ where: { id: { in: ids } }, data: { revokedAt: new Date() } });
    return ids.length;
  });
}

export type Verified =
  | { ok: true; ctx: Ctx; grantId: string; expiresAt: number; scopes: string[]; label: string }
  | { ok: false; reason: "invalid" | "disabled" };

/**
 * Check a bearer token for /api/mcp: an unexpired access token of a live grant, issued for this
 * MCP server (audience), in a firm that allows assistants, for someone still in that firm. The
 * role is read now, so role changes and removals apply to the next call.
 */
export async function verifyAccessToken(token: string): Promise<Verified> {
  if (!token.startsWith("pmn_at_")) return { ok: false, reason: "invalid" };
  const row = await prisma.mcpToken.findUnique({
    where: { hash: hashToken(token) },
    select: {
      kind: true,
      expiresAt: true,
      grant: {
        select: { id: true, userId: true, firmId: true, resource: true, revokedAt: true, lastUsedAt: true, scope: true, label: true, firm: { select: { aiAssistants: true } } },
      },
    },
  });
  if (!row || row.kind !== "access" || row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "invalid" };
  const g = row.grant;
  if (g.revokedAt || !sameResource(g.resource, mcpResource())) return { ok: false, reason: "invalid" };
  if (!g.firm.aiAssistants) return { ok: false, reason: "disabled" };
  const ctx = await resolveCtxInFirm(g.userId, g.firmId);
  if (!ctx) return { ok: false, reason: "invalid" };
  // "Last used", at most one write a minute per connection.
  if (!g.lastUsedAt || Date.now() - g.lastUsedAt.getTime() > 60_000) {
    await prisma.mcpGrant.update({ where: { id: g.id }, data: { lastUsedAt: new Date() } }).catch(() => {});
  }
  return { ok: true, ctx, grantId: g.id, expiresAt: Math.floor(row.expiresAt.getTime() / 1000), scopes: g.scope.split(" ").filter(Boolean), label: g.label };
}

/**
 * Delete expired tokens and codes; then connections with no token left (expired or
 * disconnected: they can never work again); then registered clients nobody uses after 30 days.
 * The access log keeps its rows (grantId becomes null).
 */
export async function cleanMcpTokens(now = new Date()) {
  const hourAgo = new Date(now.getTime() - HOUR * 1000);
  const monthAgo = new Date(now.getTime() - 30 * DAY * 1000);
  await prisma.$transaction([
    prisma.mcpToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.mcpAuthCode.deleteMany({ where: { expiresAt: { lt: now } } }),
    prisma.mcpGrant.deleteMany({ where: { tokens: { none: {} }, createdAt: { lt: hourAgo } } }),
    prisma.mcpClient.deleteMany({ where: { kind: "dcr", createdAt: { lt: monthAgo }, grants: { none: {} } } }),
  ]);
}
