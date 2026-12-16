import https from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { randomBytes } from "node:crypto";
import { prisma } from "../lib/prisma.js";

/*
 * OAuth clients of the MCP server. Two ways in, per the MCP authorization spec (2026-07-28):
 *
 * - Client ID Metadata Documents (preferred): the client_id is an https URL serving JSON that
 *   names the client and its redirect URIs. We fetch it (guarded against SSRF), check it, and
 *   cache it for an hour.
 * - Dynamic Client Registration (RFC 7591, deprecated by the spec but still used by clients):
 *   POST /api/oauth/register stores a public client and returns a random client_id.
 *
 * Only public clients (token_endpoint_auth_method "none"): PKCE protects the code exchange.
 */

export class OAuthError extends Error {
  constructor(
    public code: string,
    description: string,
    public status = 400
  ) {
    super(description);
  }
}

export type ClientInfo = { id: string; kind: "cimd" | "dcr"; name: string; uri: string | null; redirectUris: string[] };

const CACHE_MS = 60 * 60 * 1000;
const MAX_DOC_BYTES = 64 * 1024;

/** A redirect URI the spec allows: https, or http on the loopback host (native apps, CLIs). */
export function validRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 2000) return false;
  try {
    const u = new URL(raw);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Loopback redirect: the code goes to a program on the user's own computer. */
export function isLoopback(uri: string): boolean {
  const host = new URL(uri).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** A Client ID Metadata Document URL: https with a path. */
export function isMetadataUrl(clientId: string): boolean {
  try {
    const u = new URL(clientId);
    return u.protocol === "https:" && u.pathname.length > 1 && !u.hash && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Check a fetched metadata document (pure, so it can be tested without the network). */
export function validateClientMetadata(url: string, doc: unknown): ClientInfo {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new OAuthError("invalid_client", "Client metadata is not a JSON object.");
  const d = doc as Record<string, unknown>;
  if (d.client_id !== url) throw new OAuthError("invalid_client", "Client metadata client_id does not match its URL.");
  const redirects = d.redirect_uris;
  if (!Array.isArray(redirects) || !redirects.length || redirects.length > 20 || !redirects.every(validRedirectUri)) {
    throw new OAuthError("invalid_client", "Client metadata needs redirect_uris, each https or http on localhost.");
  }
  const auth = d.token_endpoint_auth_method;
  if (auth !== undefined && auth !== "none") throw new OAuthError("invalid_client", "Only public clients (token_endpoint_auth_method \"none\") are supported.");
  const name = typeof d.client_name === "string" && d.client_name.trim() ? d.client_name.trim().slice(0, 100) : new URL(url).hostname;
  const uri = typeof d.client_uri === "string" && /^https:\/\//.test(d.client_uri) ? d.client_uri.slice(0, 500) : null;
  return { id: url, kind: "cimd", name, uri, redirectUris: redirects as string[] };
}

/* ---------- Fetching metadata without SSRF ---------- */

/** Addresses we never connect to: private, loopback, link-local, carrier NAT, multicast, reserved. */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2001:db8::", 32],
] as const) blocked.addSubnet(net, prefix, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family !== 6) return false;
  // BlockList checks IPv4-mapped IPv6 (::ffff:a.b.c.d, in either notation) against the IPv4
  // rules. (Don't add ::ffff:0:0/96 as a rule: it would match every IPv4 address.)
  return !blocked.check(address, "ipv6");
}

/**
 * DNS lookup that refuses non-public addresses. It runs inside the connection itself, so the
 * address checked is the address connected to (no gap for DNS rebinding between check and use).
 */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as unknown as LookupAddress[];
    if (!list.length || !list.every((a) => isPublicAddress(a.address))) {
      return callback(Object.assign(new Error(`Refusing to connect to a non-public address for ${hostname}`), { code: "EADDRNOTPUBLIC" }), "", 4);
    }
    if (options.all) (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    else callback(null, list[0].address, list[0].family);
  });
};

/** GET a client's metadata: https only, public addresses only, no redirects, 5 s, 64 KB. */
function fetchMetadata(url: string): Promise<unknown> {
  // Node connects to an IP-literal host without calling `lookup`, so check those here.
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) {
    return Promise.reject(new OAuthError("invalid_client", "Could not fetch client metadata (Refusing to connect to a non-public address)."));
  }
  return new Promise((resolve, reject) => {
    const req = https.get(url, { lookup: publicOnlyLookup, timeout: 5000, headers: { accept: "application/json", "user-agent": "Pramaan-MCP" } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new OAuthError("invalid_client", `Client metadata answered ${res.statusCode}.`));
      }
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_DOC_BYTES) {
          req.destroy();
          reject(new OAuthError("invalid_client", "Client metadata is too large."));
        } else chunks.push(c);
      });
      res.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new OAuthError("invalid_client", "Client metadata is not valid JSON."));
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (err) => reject(err instanceof OAuthError ? err : new OAuthError("invalid_client", `Could not fetch client metadata (${err.message}).`)));
  });
}

/** The client behind a client_id: cached metadata document, fresh fetch, or a registered client. */
export async function resolveClient(clientId: unknown): Promise<ClientInfo> {
  if (typeof clientId !== "string" || !clientId || clientId.length > 500) throw new OAuthError("invalid_client", "client_id is required.");
  const stored = await prisma.mcpClient.findUnique({ where: { id: clientId } });
  if (isMetadataUrl(clientId)) {
    if (stored && Date.now() - stored.fetchedAt.getTime() < CACHE_MS) return stored as ClientInfo;
    const info = validateClientMetadata(clientId, await fetchMetadata(clientId));
    const data = { kind: "cimd", name: info.name, uri: info.uri, redirectUris: info.redirectUris, fetchedAt: new Date() };
    await prisma.mcpClient.upsert({ where: { id: clientId }, create: { id: clientId, ...data }, update: data });
    return info;
  }
  if (stored?.kind === "dcr") return stored as ClientInfo;
  throw new OAuthError("invalid_client", "Unknown client.");
}

/** RFC 7591 registration of a public client. */
export async function registerClient(body: unknown) {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const redirects = b.redirect_uris;
  if (!Array.isArray(redirects) || !redirects.length || redirects.length > 20 || !redirects.every(validRedirectUri)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must list https URLs or http URLs on localhost.");
  }
  if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== "none") {
    throw new OAuthError("invalid_client_metadata", "Only public clients (token_endpoint_auth_method \"none\") are supported.");
  }
  const grantTypes = Array.isArray(b.grant_types) ? b.grant_types : ["authorization_code", "refresh_token"];
  if (!grantTypes.every((g) => g === "authorization_code" || g === "refresh_token")) {
    throw new OAuthError("invalid_client_metadata", "Supported grant_types: authorization_code, refresh_token.");
  }
  const name = typeof b.client_name === "string" && b.client_name.trim() ? b.client_name.trim().slice(0, 100) : "Unnamed assistant";
  const uri = typeof b.client_uri === "string" && /^https:\/\//.test(b.client_uri) ? b.client_uri.slice(0, 500) : null;
  const client = await prisma.mcpClient.create({
    data: { id: `pmn_client_${randomBytes(16).toString("base64url")}`, kind: "dcr", name, uri, redirectUris: redirects as string[] },
  });
  return {
    client_id: client.id,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.name,
    ...(client.uri ? { client_uri: client.uri } : {}),
    redirect_uris: client.redirectUris,
    grant_types: grantTypes,
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}
