import type { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "./prisma.js";
import { NotFoundError } from "./validate.js";

/**
 * Who is asking, and what they may do. Matters, clients and billing belong to a firm; a user
 * works in one firm at a time (User.lastFirmId) and their role there is read from Membership on
 * every request, never from the token, so removing someone takes effect immediately.
 */

export const ROLES = ["admin", "lawyer", "staff", "accounts"] as const;
export type Role = (typeof ROLES)[number];

export type Ctx = { userId: string; email: string; firmId: string; role: Role; timeZone: string };

/**
 * - matters.view: list and read matters, their details, parties, reminders and tasks.
 * - matters: create and change them (and the diary).
 * - documents / chat: upload, read and ask questions.
 * - billing: invoices, payments, fee terms, expenses, receivables.
 * - billing.time: log time on a matter.
 * - billing.settings / team / matters.delete: admin only.
 */
export type Action =
  | "matters.view"
  | "matters"
  | "matters.delete"
  | "documents"
  | "chat"
  | "clients"
  | "billing"
  | "billing.time"
  | "billing.settings"
  | "team";

const CAN: Record<Role, readonly Action[]> = {
  admin: ["matters.view", "matters", "matters.delete", "documents", "chat", "clients", "billing", "billing.time", "billing.settings", "team"],
  lawyer: ["matters.view", "matters", "documents", "chat", "clients", "billing", "billing.time"],
  staff: ["matters.view", "matters", "documents", "chat", "clients", "billing.time"],
  accounts: ["matters.view", "clients", "billing"],
};

export function can(role: Role, action: Action): boolean {
  return CAN[role].includes(action);
}

/** Every permission of a role, for the client to hide what it can't use. */
export function permissions(role: Role): readonly Action[] {
  return CAN[role];
}

/** The role lacks a permission: 403. (Records the user can't see are 404 instead.) */
export class ForbiddenError extends Error {
  constructor(message = "Your role in this firm can't do this.") {
    super(message);
  }
}

/** Today's date (YYYY-MM-DD) in the user's zone. */
export const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

export function ctx(req: Request): Ctx {
  if (!req.ctx) throw new Error("ctx() used on a route without requireAuth");
  return req.ctx;
}

/** Route guard: 403 unless the user's role has `action`. */
export function requirePermission(action: Action) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.ctx || !can(req.ctx.role, action)) {
      res.status(403).json({ error: new ForbiddenError().message });
      return;
    }
    next();
  };
}

/** Read methods need `read`, everything else `write`. */
export function requireByMethod(read: Action, write: Action) {
  return (req: Request, res: Response, next: NextFunction) => {
    const action = req.method === "GET" || req.method === "HEAD" ? read : write;
    return requirePermission(action)(req, res, next);
  };
}

/**
 * The matters this user can see: in their firm, and either not restricted, or they created it,
 * are on it, or are an admin.
 */
export function spaceVisibleWhere(c: Ctx): Prisma.SpaceWhereInput {
  if (c.role === "admin") return { firmId: c.firmId };
  return {
    firmId: c.firmId,
    OR: [{ restricted: false }, { userId: c.userId }, { members: { some: { userId: c.userId } } }],
  };
}

/** The user's working firm and role, or null if they belong to no firm. */
export async function resolveCtx(userId: string, email: string): Promise<Ctx | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { lastFirmId: true, timezone: true, memberships: { select: { firmId: true, role: true }, orderBy: { createdAt: "asc" } } },
  });
  if (!user || !user.memberships.length) return null;
  const m = user.memberships.find((x) => x.firmId === user.lastFirmId) ?? user.memberships[0];
  return { userId, email, firmId: m.firmId, role: m.role as Role, timeZone: user.timezone };
}

/** The user's context in one given firm (an AI assistant's grant is tied to a firm), or null if they left it. */
export async function resolveCtxInFirm(userId: string, firmId: string): Promise<Ctx | null> {
  const m = await prisma.membership.findUnique({
    where: { firmId_userId: { firmId, userId } },
    select: { role: true, user: { select: { email: true, timezone: true } } },
  });
  if (!m) return null;
  return { userId, email: m.user.email, firmId, role: m.role as Role, timeZone: m.user.timezone };
}

/** A user, a new firm, and their admin membership, in one transaction. */
export async function createFirmFor(tx: Prisma.TransactionClient, userId: string, name: string) {
  const firm = await tx.firm.create({ data: { name } });
  await tx.membership.create({ data: { firmId: firm.id, userId, role: "admin" } });
  await tx.user.update({ where: { id: userId }, data: { lastFirmId: firm.id } });
  return firm;
}

/**
 * A user id from a request body (an assignee, a matter member): undefined (leave unchanged),
 * null (clear), or a member of this firm. Anyone else is a 404.
 */
export async function resolveMemberId(firmId: string, raw: unknown): Promise<string | null | undefined> {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new NotFoundError("Member not found");
  const m = await prisma.membership.findUnique({ where: { firmId_userId: { firmId, userId: raw } }, select: { userId: true } });
  if (!m) throw new NotFoundError("Member not found");
  return m.userId;
}
