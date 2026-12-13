import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { prisma } from "./prisma.js";
import { createFirmFor } from "./access.js";
import { ValidationError } from "./validate.js";
import { acceptInvitation, findInvitation } from "../routes/team.js";

/**
 * Sign in with Google (OpenID Connect). No SDK: Google's ID token is a JWT, verified with jose
 * against Google's published keys.
 *
 * - Web: authorization-code flow with PKCE (routes/auth.ts /google/start and /google/callback).
 * - Mobile: the app gets an ID token from the platform's Google sign-in and posts it to
 *   /api/auth/google/token. Its client IDs go in GOOGLE_MOBILE_CLIENT_IDS (comma-separated).
 *
 * Account linking: a Google account is linked by its stable subject id. The first time, a verified
 * email that matches an existing user links to that user; otherwise a new user is created.
 */

export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Web sign-in needs a client ID and secret; the mobile token route needs only client IDs. */
export function googleConfigured(): boolean {
  return !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
}

function audiences(): string[] {
  return [process.env.GOOGLE_CLIENT_ID, ...(process.env.GOOGLE_MOBILE_CLIENT_IDS ?? "").split(",")]
    .map((s) => s?.trim())
    .filter((s): s is string => !!s);
}

let jwks: JWTVerifyGetKey | null = null;
const googleKeys = () => (jwks ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")));

export interface GoogleClaims {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
}

/** Verify a Google ID token: signature, issuer, audience (our client IDs) and expiry. */
export async function verifyGoogleIdToken(idToken: string, keys: JWTVerifyGetKey = googleKeys()): Promise<GoogleClaims> {
  const aud = audiences();
  if (!aud.length) throw new ValidationError("Google sign-in isn't set up on this server.");
  const { payload } = await jwtVerify(idToken, keys, { issuer: GOOGLE_ISSUERS, audience: aud });
  if (typeof payload.sub !== "string" || typeof payload.email !== "string") throw new ValidationError("Google didn't share an email address.");
  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    email_verified: payload.email_verified === true || payload.email_verified === "true",
    name: typeof payload.name === "string" ? payload.name : undefined,
  };
}

/**
 * Find or create the user for a verified Google account. With an invitation token, the user joins
 * that firm (the invitation's email must be the Google email). Returns the user to sign in.
 */
export async function signInWithGoogle(claims: GoogleClaims, inviteToken?: string | null) {
  if (!claims.email_verified) throw new ValidationError("Your Google email isn't verified, so it can't be used to sign in.");
  const invite = inviteToken ? await findInvitation(inviteToken) : null;
  if (invite && invite.email.toLowerCase() !== claims.email) {
    throw new ValidationError(`This invitation is for ${invite.email}. Choose that Google account.`);
  }

  return prisma.$transaction(async (tx) => {
    const identity = await tx.authIdentity.findUnique({
      where: { provider_subject: { provider: "google", subject: claims.sub } },
      include: { user: true },
    });
    let user = identity?.user ?? null;
    let created = false;

    if (!user) {
      user = await tx.user.findFirst({ where: { email: { equals: claims.email, mode: "insensitive" } } });
      if (!user) {
        user = await tx.user.create({ data: { email: claims.email, name: claims.name ?? null, passwordHash: null } });
        created = true;
      }
      await tx.authIdentity.create({ data: { userId: user.id, provider: "google", subject: claims.sub, email: claims.email } });
    }

    if (invite) await acceptInvitation(tx, invite.id, user.id);
    else if (created) await createFirmFor(tx, user.id, claims.name || claims.email);
    return { id: user.id, email: user.email, created };
  });
}

/* ---------- Web authorization-code flow with PKCE ---------- */

export const redirectUri = () => `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/api/auth/google/callback`;

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/**
 * Plain sign-in asks only for openid/email/profile. Connecting Gmail (`gmail: true`) asks for
 * gmail.send as well, offline, with consent, so Google returns a refresh token.
 */
export function startGoogleAuth(opts: { gmail?: boolean; loginHint?: string } = {}) {
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: opts.gmail ? `openid email ${GMAIL_SEND_SCOPE}` : "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(opts.gmail
      ? { access_type: "offline", prompt: "consent", include_granted_scopes: "true", ...(opts.loginHint ? { login_hint: opts.loginHint } : {}) }
      : { prompt: "select_account" }),
  }).toString();
  return { url: url.toString(), state, verifier };
}

export interface GoogleTokens {
  id_token: string;
  refresh_token?: string;
  scope?: string;
}

/** Exchange the authorization code for Google's tokens (the ID token always; a refresh token when offline). */
export async function exchangeCode(code: string, verifier: string): Promise<GoogleTokens> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<GoogleTokens> & { error_description?: string };
  if (!res.ok || !data.id_token) throw new ValidationError(data.error_description ?? "Google sign-in failed.");
  return { id_token: data.id_token, refresh_token: data.refresh_token, scope: data.scope };
}

/** A same-site path to land on after signing in; anything else becomes the dashboard. */
export function safeNext(raw: unknown): string {
  return typeof raw === "string" && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : "/dashboard";
}
