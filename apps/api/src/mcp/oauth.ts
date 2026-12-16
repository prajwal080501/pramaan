import { createHash } from "node:crypto";
import express, { Router, type Request, type Response, type NextFunction } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { ctx } from "../lib/access.js";
import { appUrl } from "../lib/appUrl.js";
import { rateLimit } from "../lib/rateLimit.js";
import { OAuthError, isLoopback, registerClient, resolveClient, type ClientInfo } from "./clients.js";
import {
  ACCESS_TTL,
  ALL_SCOPES,
  SCOPE,
  SCOPES,
  hashToken,
  issueTokens,
  issuer,
  mcpResource,
  newAuthCode,
  resourceMetadataUrl,
  revokeGrants,
  sameResource,
} from "./tokens.js";

/*
 * Pramaan as its own OAuth 2.1 authorization server for the MCP endpoint (MCP authorization
 * spec, 2026-07-28): discovery documents, client registration, the consent step (a web page,
 * /oauth/authorize, that calls GET/POST /api/oauth/authorize with the user's session), and the
 * token and revocation endpoints. Authorization code + PKCE (S256) only; public clients only;
 * refresh tokens rotate; tokens are bound to the MCP server's URL (RFC 8707 `resource`).
 */

const CODE_TTL_MS = 2 * 60 * 1000;

/* ---------- Discovery (served at the site root through the web app's rewrites) ---------- */

export const wellKnownRouter = Router();

function cors(_req: Request, res: Response, next: NextFunction) {
  res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" });
  if (_req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
}
wellKnownRouter.use(cors);

/** RFC 9728 Protected Resource Metadata, at the path-inserted URL and at the root. */
wellKnownRouter.get(["/oauth-protected-resource", "/oauth-protected-resource/api/mcp"], (_req, res) => {
  res.json({
    resource: mcpResource(),
    authorization_servers: [issuer()],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Pramaan",
    resource_documentation: `${appUrl()}/`,
  });
});

/** RFC 8414 Authorization Server Metadata. */
wellKnownRouter.get("/oauth-authorization-server", (_req, res) => {
  const base = appUrl();
  res.json({
    issuer: issuer(),
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    scopes_supported: [...SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
});

/* ---------- Endpoints ---------- */

export const oauthRouter = Router();

function oauthError(res: Response, err: unknown) {
  if (err instanceof OAuthError) {
    res.status(err.status).set("Cache-Control", "no-store").json({ error: err.code, error_description: err.message });
    return;
  }
  console.error("OAuth:", err);
  res.status(500).set("Cache-Control", "no-store").json({ error: "server_error", error_description: "Something went wrong." });
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** Dynamic Client Registration (RFC 7591). Open to anyone, so limited per IP. */
oauthRouter.post("/register", cors, rateLimit("oauth-register", { limit: 20, windowSeconds: 3600 }), async (req, res) => {
  try {
    res.status(201).set("Cache-Control", "no-store").json(await registerClient(req.body));
  } catch (err) {
    oauthError(res, err);
  }
});
oauthRouter.options("/register", cors);

/* ----- The authorization request, validated the same way for the consent page and the decision ----- */

type AuthorizeRequest = {
  client: ClientInfo;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  scope: string;
  resource: string;
};

/**
 * Errors are of two kinds. Until client_id and redirect_uri check out, nothing may be sent to the
 * redirect URI (it could be anyone's): the page shows the error. After that, errors go back to
 * the client on its redirect URI, as OAuth expects.
 */
class NotRedirectable extends Error {}
class Redirectable extends Error {
  constructor(
    public code: string,
    message: string,
    public redirectUri: string,
    public state?: string
  ) {
    super(message);
  }
}

async function checkAuthorizeRequest(q: Record<string, unknown>): Promise<AuthorizeRequest> {
  let client: ClientInfo;
  try {
    client = await resolveClient(q.client_id);
  } catch (err) {
    throw new NotRedirectable(err instanceof OAuthError ? err.message : "This assistant could not be identified.");
  }
  const asked = str(q.redirect_uri);
  const redirectUri = asked ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  // Exact match only (no prefix or pattern matching), so codes can't be sent elsewhere.
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    throw new NotRedirectable("The redirect address doesn't match this assistant's registration.");
  }
  const state = str(q.state);
  const fail = (code: string, message: string) => new Redirectable(code, message, redirectUri, state);

  if (q.response_type !== "code") throw fail("unsupported_response_type", "Only response_type=code is supported.");
  const codeChallenge = str(q.code_challenge);
  if (!codeChallenge || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) throw fail("invalid_request", "A PKCE code_challenge is required.");
  if (q.code_challenge_method !== "S256") throw fail("invalid_request", "code_challenge_method must be S256.");
  // No scope asked: everything. Read is always included (nothing works without it).
  const wanted = new Set((str(q.scope) ?? ALL_SCOPES).split(" ").filter(Boolean));
  if (![...wanted].every((s) => (SCOPES as readonly string[]).includes(s))) throw fail("invalid_scope", `Scopes are: ${ALL_SCOPES}.`);
  const scope = SCOPES.filter((s) => s === SCOPE || wanted.has(s)).join(" ");
  // Clients must name the MCP server they want a token for (RFC 8707); it can only be ours.
  const resource = str(q.resource) ?? mcpResource();
  if (!sameResource(resource, mcpResource())) throw fail("invalid_target", "Tokens can only be issued for this server's MCP endpoint.");
  return { client, redirectUri, state, codeChallenge, scope, resource: mcpResource() };
}

/** Where the browser goes after the decision: code or error, state, and our issuer (RFC 9207). */
function redirectWith(redirectUri: string, params: Record<string, string | undefined>) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...params, iss: issuer() })) if (v !== undefined) url.searchParams.set(k, v);
  return url.toString();
}

/** The firms this person can connect an assistant in. */
async function firmsOf(userId: string) {
  const ms = await prisma.membership.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { firm: { select: { id: true, name: true, aiAssistants: true } } },
  });
  return ms.map((m) => ({ id: m.firm.id, name: m.firm.name, enabled: m.firm.aiAssistants }));
}

/** For the consent page: who is asking, where the browser will be sent, and in which firm. */
oauthRouter.get("/authorize", requireAuth, async (req, res) => {
  try {
    const r = await checkAuthorizeRequest(req.query as Record<string, unknown>);
    const c = ctx(req);
    res.json({
      client: { id: r.client.id, name: r.client.name, uri: r.client.uri, verifiedHost: r.client.kind === "cimd" ? new URL(r.client.id).hostname : null },
      redirect: { host: new URL(r.redirectUri).host, loopback: isLoopback(r.redirectUri) },
      scope: r.scope,
      firms: await firmsOf(c.userId),
      firmId: c.firmId,
    });
  } catch (err) {
    if (err instanceof NotRedirectable) res.status(400).json({ error: err.message, redirectable: false });
    else if (err instanceof Redirectable) {
      res.status(400).json({ error: err.message, redirectable: true, redirectTo: redirectWith(err.redirectUri, { error: err.code, error_description: err.message, state: err.state }) });
    } else oauthError(res, err);
  }
});

/**
 * The user's decision. Same-origin only (the session cookie is SameSite=Lax and the body JSON,
 * and we also check Origin), so another site can't approve on the user's behalf.
 */
oauthRouter.post(
  "/authorize",
  requireAuth,
  rateLimit("oauth-approve", { limit: 30, windowSeconds: 3600 }, (req) => req.session?.userId ?? null),
  async (req, res) => {
    const origin = req.get("origin");
    if (origin && origin !== new URL(appUrl()).origin) {
      res.status(403).json({ error: "Cross-site request refused." });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const r = await checkAuthorizeRequest((body.request ?? {}) as Record<string, unknown>);
      if (body.decision !== "allow") {
        res.json({ redirectTo: redirectWith(r.redirectUri, { error: "access_denied", error_description: "The user declined.", state: r.state }) });
        return;
      }
      const c = ctx(req);
      const firmId = str(body.firmId) ?? c.firmId;
      const firm = (await firmsOf(c.userId)).find((f) => f.id === firmId);
      if (!firm) {
        res.status(404).json({ error: "Firm not found." });
        return;
      }
      if (!firm.enabled) {
        res.status(403).json({ error: `${firm.name} hasn't turned on AI assistants. An admin can, in Settings → AI assistants.` });
        return;
      }
      const code = newAuthCode();
      await prisma.mcpAuthCode.create({
        data: {
          hash: hashToken(code),
          clientId: r.client.id,
          userId: c.userId,
          firmId,
          redirectUri: r.redirectUri,
          codeChallenge: r.codeChallenge,
          scope: r.scope,
          resource: r.resource,
          expiresAt: new Date(Date.now() + CODE_TTL_MS),
        },
      });
      res.json({ redirectTo: redirectWith(r.redirectUri, { code, state: r.state }) });
    } catch (err) {
      if (err instanceof NotRedirectable) res.status(400).json({ error: err.message });
      else if (err instanceof Redirectable) res.json({ redirectTo: redirectWith(err.redirectUri, { error: err.code, error_description: err.message, state: err.state }) });
      else oauthError(res, err);
    }
  }
);

/* ----- Token endpoint ----- */

const urlencoded = express.urlencoded({ extended: false, limit: "16kb" });
const pkceMatches = (verifier: string, challenge: string) =>
  /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) && createHash("sha256").update(verifier).digest("base64url") === challenge;

oauthRouter.options(["/token", "/revoke"], cors);

oauthRouter.post("/token", cors, urlencoded, rateLimit("oauth-token", { limit: 60, windowSeconds: 60 }), async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  try {
    const clientId = str(b.client_id);
    if (!clientId) throw new OAuthError("invalid_client", "client_id is required.", 401);
    const resource = str(b.resource);
    if (resource && !sameResource(resource, mcpResource())) throw new OAuthError("invalid_target", "Tokens can only be issued for this server's MCP endpoint.");

    if (b.grant_type === "authorization_code") {
      const code = str(b.code);
      const verifier = str(b.code_verifier);
      if (!code || !verifier) throw new OAuthError("invalid_request", "code and code_verifier are required.");
      const row = await prisma.mcpAuthCode.findUnique({ where: { hash: hashToken(code) } });
      if (!row || row.expiresAt.getTime() < Date.now() || row.clientId !== clientId) throw new OAuthError("invalid_grant", "The code is invalid or expired.");
      if (str(b.redirect_uri) !== row.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri doesn't match the authorization request.");
      if (!pkceMatches(verifier, row.codeChallenge)) throw new OAuthError("invalid_grant", "PKCE verification failed.");
      const client = await prisma.mcpClient.findUnique({ where: { id: clientId }, select: { name: true } });

      const tokens = await prisma.$transaction(async (tx) => {
        // Redeemable once: the conditional update is the lock.
        const claimed = await tx.mcpAuthCode.updateMany({ where: { hash: row.hash, usedAt: null }, data: { usedAt: new Date() } });
        if (claimed.count !== 1) throw new OAuthError("invalid_grant", "The code was already used.");
        const grant = await tx.mcpGrant.create({
          data: { userId: row.userId, firmId: row.firmId, clientId, label: client?.name ?? "AI assistant", scope: row.scope, resource: row.resource },
        });
        return issueTokens(tx, grant.id, { refresh: true, accessTtl: ACCESS_TTL });
      });
      res.set("Cache-Control", "no-store").json({ access_token: tokens.access, token_type: "Bearer", expires_in: tokens.expiresIn, refresh_token: tokens.refresh, scope: row.scope });
      return;
    }

    if (b.grant_type === "refresh_token") {
      const presented = str(b.refresh_token);
      if (!presented) throw new OAuthError("invalid_request", "refresh_token is required.");
      const row = await prisma.mcpToken.findUnique({
        where: { hash: hashToken(presented) },
        select: { id: true, kind: true, expiresAt: true, usedAt: true, grant: { select: { id: true, clientId: true, revokedAt: true, scope: true } } },
      });
      if (!row || row.kind !== "refresh" || row.grant.revokedAt || row.grant.clientId !== clientId || row.expiresAt.getTime() < Date.now()) {
        throw new OAuthError("invalid_grant", "The refresh token is invalid or expired.");
      }
      if (row.usedAt) {
        // A rotated refresh token came back: someone kept a copy. Disconnect the assistant.
        await revokeGrants({ id: row.grant.id });
        throw new OAuthError("invalid_grant", "The refresh token was already used; the connection has been revoked.");
      }
      const tokens = await prisma.$transaction(async (tx) => {
        const claimed = await tx.mcpToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
        if (claimed.count !== 1) throw new OAuthError("invalid_grant", "The refresh token was already used.");
        // Earlier access tokens of this grant stop working once a new one is issued.
        await tx.mcpToken.deleteMany({ where: { grantId: row.grant.id, kind: "access" } });
        return issueTokens(tx, row.grant.id, { refresh: true, accessTtl: ACCESS_TTL });
      });
      res.set("Cache-Control", "no-store").json({ access_token: tokens.access, token_type: "Bearer", expires_in: tokens.expiresIn, refresh_token: tokens.refresh, scope: row.grant.scope });
      return;
    }

    throw new OAuthError("unsupported_grant_type", "Supported: authorization_code, refresh_token.");
  } catch (err) {
    oauthError(res, err);
  }
});

/** RFC 7009: a refresh token disconnects the assistant; an access token ends only itself. Always 200. */
oauthRouter.post("/revoke", cors, urlencoded, rateLimit("oauth-revoke", { limit: 60, windowSeconds: 60 }), async (req, res) => {
  const token = str((req.body ?? {}).token);
  if (token) {
    const row = await prisma.mcpToken.findUnique({ where: { hash: hashToken(token) }, select: { id: true, kind: true, grantId: true } });
    if (row?.kind === "refresh") await revokeGrants({ id: row.grantId });
    else if (row) await prisma.mcpToken.delete({ where: { id: row.id } }).catch(() => {});
  }
  res.status(200).end();
});
