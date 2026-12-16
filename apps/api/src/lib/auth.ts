import bcrypt from "bcrypt";
import { SignJWT, jwtVerify } from "jose";
import type { CookieOptions } from "express";

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET is not set");
}
const SECRET = new TextEncoder().encode(process.env.JWT_SECRET);

export const AUTH_COOKIE = "token";
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export type Session = { userId: string; email: string };

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(payload: Session): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("7d")
    .setIssuedAt()
    .sign(SECRET);
}

export async function verifyToken(token: string): Promise<Session | null> {
  try {
    const { payload } = await jwtVerify(token, SECRET);
    // Only session tokens: anything with an audience (e.g. a Gmail-connect ticket) is not one.
    if (payload.aud !== undefined || typeof payload.userId !== "string" || typeof payload.email !== "string") return null;
    return { userId: payload.userId, email: payload.email };
  } catch {
    return null;
  }
}

const TICKET_AUDIENCE = "gmail-connect";

/**
 * A 5-minute ticket that lets the mobile app open the Gmail-connect flow in a browser, which has
 * no session cookie. It carries `uid`, not `userId`, and an audience, so it never works as a session.
 */
export function signGmailTicket(userId: string): Promise<string> {
  return new SignJWT({ uid: userId }).setProtectedHeader({ alg: "HS256" }).setAudience(TICKET_AUDIENCE).setExpirationTime("5m").setIssuedAt().sign(SECRET);
}

export async function verifyGmailTicket(ticket: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(ticket, SECRET, { audience: TICKET_AUDIENCE });
    return typeof payload.uid === "string" ? payload.uid : null;
  } catch {
    return null;
  }
}

const MCP_AUDIENCE = "mcp";
export const MCP_TOKEN_DAYS = 30;

/**
 * A token for an AI assistant (Claude Code, Claude Desktop) to call /api/mcp as this user. It has
 * an audience, so it never works as a session (and can't mint more tokens); it only says who the
 * user is: their firm, role and what they can see are read from the database on every call.
 */
export function signMcpToken(userId: string, email: string): Promise<string> {
  return new SignJWT({ userId, email })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(MCP_AUDIENCE)
    .setExpirationTime(`${MCP_TOKEN_DAYS}d`)
    .setIssuedAt()
    .sign(SECRET);
}

export async function verifyMcpToken(token: string): Promise<(Session & { expiresAt: number }) | null> {
  try {
    const { payload } = await jwtVerify(token, SECRET, { audience: MCP_AUDIENCE });
    if (typeof payload.userId !== "string" || typeof payload.email !== "string" || !payload.exp) return null;
    return { userId: payload.userId, email: payload.email, expiresAt: payload.exp };
  } catch {
    return null;
  }
}

export const authCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  maxAge: SEVEN_DAYS_MS,
  path: "/",
};
