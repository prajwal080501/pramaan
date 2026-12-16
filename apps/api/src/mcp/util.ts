import * as z from "zod";
import { prisma } from "../lib/prisma.js";
import { spaceVisibleWhere, type Action, type Ctx } from "../lib/access.js";

/** Shared by the MCP tools (server.ts reads, write.ts writes). */

export const id = z.string().min(1).max(64);
export const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
export const text = (t: string): ToolResult => ({ content: [{ type: "text", text: t }] });
export const json = (v: unknown) => text(JSON.stringify(v, null, 2));
export const fail = (t: string): ToolResult => ({ content: [{ type: "text", text: t }], isError: true });

export class ToolError extends Error {}

/** The matter, if this user can see it; otherwise "not found" (same as the API's 404). */
export async function visibleMatter(c: Ctx, matterId: string) {
  const space = await prisma.space.findFirst({ where: { id: matterId, ...spaceVisibleWhere(c) }, select: { id: true, name: true } });
  if (!space) throw new ToolError("Matter not found. Use list_matters to find its id.");
  return space;
}

/** Who is calling: the user's context in the grant's firm, the grant (connection), its scopes and name. */
export type McpSession = { ctx: Ctx; grantId: string; scopes: string[]; label: string };
export type Sent = { documentId: string; page: number | null };
/** What a tool sent, for the access log. */
export type Note = (spaceId: string | null, sources?: Sent[]) => void;

/** The tool registrar (server.ts) that write.ts registers its tools with. */
export type RegisterTool = <S extends z.ZodObject>(
  name: string,
  action: Action,
  config: { title: string; description: string; inputSchema: S; writes?: "draft" | "action" },
  run: (args: z.infer<S>, note: Note) => Promise<ToolResult>
) => void;
