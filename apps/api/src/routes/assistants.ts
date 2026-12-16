import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { can, ctx, spaceVisibleWhere, ForbiddenError, type Role } from "../lib/access.js";
import { bool, NotFoundError, ValidationError } from "../lib/validate.js";
import { rateLimit } from "../lib/rateLimit.js";
import { WRITE_SCOPE, createStaticGrant, revokeGrants } from "../mcp/tokens.js";
import { handle } from "./clients.js";

/*
 * AI assistants (MCP) for the Settings sheet: the firm's switch (admins), the user's connections
 * and the firm's (admins), disconnecting, tokens for clients that take a static header, and the
 * access log of what assistants have read. A firm starts with assistants off: passages an
 * assistant reads are sent to it and stay there, even if the document is deleted in Pramaan.
 */

export const assistantsRouter = Router();
assistantsRouter.use(requireAuth);

const isAdmin = (role: Role) => can(role, "team");

assistantsRouter.get(
  "/",
  handle(async (req, res) => {
    const c = ctx(req);
    const admin = isAdmin(c.role);
    const now = new Date();
    const [firm, grants, log] = await Promise.all([
      prisma.firm.findUniqueOrThrow({ where: { id: c.firmId }, select: { name: true, aiAssistants: true, aiActions: true } }),
      prisma.mcpGrant.findMany({
        where: { firmId: c.firmId, revokedAt: null, ...(admin ? {} : { userId: c.userId }), tokens: { some: { expiresAt: { gt: now } } } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          label: true,
          scope: true,
          clientId: true,
          createdAt: true,
          lastUsedAt: true,
          user: { select: { id: true, name: true, email: true } },
          client: { select: { uri: true, kind: true } },
          tokens: { select: { kind: true, expiresAt: true } },
        },
      }),
      prisma.mcpAccessLog.findMany({
        where: { firmId: c.firmId, ...(admin ? {} : { userId: c.userId }) },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { id: true, tool: true, spaceId: true, sources: true, createdAt: true, user: { select: { id: true, name: true, email: true } }, grant: { select: { label: true } } },
      }),
    ]);

    // Names for the log, only for matters this person can still see, and documents still there.
    const spaceIds = [...new Set(log.map((l) => l.spaceId).filter((x): x is string => !!x))];
    const sent = log.flatMap((l) => (l.sources as { documentId: string; page: number | null }[]) ?? []);
    const docIds = [...new Set(sent.map((s) => s.documentId))];
    const [spaces, docs] = await Promise.all([
      spaceIds.length ? prisma.space.findMany({ where: { id: { in: spaceIds }, ...spaceVisibleWhere(c) }, select: { id: true, name: true } }) : [],
      docIds.length ? prisma.document.findMany({ where: { id: { in: docIds }, space: spaceVisibleWhere(c) }, select: { id: true, name: true } }) : [],
    ]);
    const spaceName = new Map(spaces.map((s) => [s.id, s.name]));
    const docName = new Map(docs.map((d) => [d.id, d.name]));

    res.json({
      firm: { name: firm.name, enabled: firm.aiAssistants, actions: firm.aiActions },
      canManage: admin,
      connections: grants.map(({ tokens, client, clientId, scope, ...g }) => ({
        ...g,
        // Connected before drafts existed: read only until reconnected.
        canWrite: scope.split(" ").includes(WRITE_SCOPE),
        mine: g.user.id === c.userId,
        kind: clientId ? "oauth" : "token",
        clientHost: client?.kind === "cimd" && clientId ? new URL(clientId).hostname : client?.uri ? new URL(client.uri).hostname : null,
        // Tokens from Settings end; OAuth connections renew while in use.
        expiresAt: clientId ? null : (tokens.find((t) => t.kind === "access")?.expiresAt ?? null),
      })),
      activity: log.map((l) => {
        const sources = (l.sources as { documentId: string; page: number | null }[]) ?? [];
        // One line per document, with the pages sent.
        const byDoc = new Map<string, number[]>();
        for (const s of sources) byDoc.set(s.documentId, [...(byDoc.get(s.documentId) ?? []), ...(s.page ? [s.page] : [])]);
        return {
          id: l.id,
          at: l.createdAt,
          tool: l.tool,
          user: l.user,
          assistant: l.grant?.label ?? null,
          matter: l.spaceId ? { id: l.spaceId, name: spaceName.get(l.spaceId) ?? null } : null,
          documents: [...byDoc].map(([id, pages]) => ({ id, name: docName.get(id) ?? null, pages: [...new Set(pages)].sort((a, b) => a - b) })),
        };
      }),
    });
  })
);

/**
 * The firm's switches: `enabled` (assistants at all; turning it off disconnects every assistant in
 * the firm at once, and turns actions off) and `actions` (assistants may create clients, matters
 * and draft invoices; needs `enabled`).
 */
assistantsRouter.put(
  "/settings",
  handle(async (req, res) => {
    const c = ctx(req);
    if (!isAdmin(c.role)) throw new ForbiddenError("Only an admin can change this.");
    const b = req.body ?? {};
    const enabled = bool(b, "enabled");
    const actions = bool(b, "actions");
    if (enabled === undefined && actions === undefined) throw new ValidationError("enabled or actions is required");
    const firm = await prisma.firm.findUniqueOrThrow({ where: { id: c.firmId }, select: { aiAssistants: true, aiActions: true } });
    const on = enabled ?? firm.aiAssistants;
    if (actions && !on) throw new ValidationError("Turn on AI assistants first.");
    const data = { aiAssistants: on, aiActions: on ? (actions ?? firm.aiActions) : false };
    await prisma.firm.update({ where: { id: c.firmId }, data });
    const disconnected = enabled === false ? await revokeGrants({ firmId: c.firmId }) : 0;
    res.json({ enabled: data.aiAssistants, actions: data.aiActions, disconnected });
  })
);

/** A token for clients that take a static Authorization header (Claude Code). Shown once. */
assistantsRouter.post(
  "/tokens",
  rateLimit("assistant-token", { limit: 10, windowSeconds: 3600 }, (req) => req.ctx?.userId ?? null),
  handle(async (req, res) => {
    const c = ctx(req);
    const firm = await prisma.firm.findUniqueOrThrow({ where: { id: c.firmId }, select: { aiAssistants: true } });
    if (!firm.aiAssistants) throw new ForbiddenError("Your firm hasn't turned on AI assistants.");
    res.json(await createStaticGrant(c.userId, c.firmId));
  })
);

/** Disconnect one: your own, or (admins) anyone's in the firm. Others' are "not found". */
assistantsRouter.delete(
  "/connections/:id",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const where = { id: req.params.id, firmId: c.firmId, ...(isAdmin(c.role) ? {} : { userId: c.userId }) };
    const n = await revokeGrants(where);
    if (!n) throw new NotFoundError("Connection not found");
    res.json({ disconnected: n });
  })
);

/** Disconnect all of mine; admins can pass { everyone: true } for the whole firm. */
assistantsRouter.post(
  "/connections/disconnect-all",
  handle(async (req, res) => {
    const c = ctx(req);
    const everyone = bool(req.body ?? {}, "everyone") === true;
    if (everyone && !isAdmin(c.role)) throw new ForbiddenError("Only an admin can disconnect everyone's assistants.");
    const n = await revokeGrants(everyone ? { firmId: c.firmId } : { firmId: c.firmId, userId: c.userId });
    res.json({ disconnected: n });
  })
);
