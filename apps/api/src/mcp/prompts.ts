import * as z from "zod";
import type { McpServer } from "@modelcontextprotocol/server";

/*
 * Guided steps for the assistant. MCP prompts appear in the assistant as forms with input fields
 * (Claude Desktop and claude.ai: the "+" menu; Claude Code: /mcp__pramaan__<name>). Whatever the
 * user fills in becomes the start of a conversation that walks them through the rest, one
 * question at a time, and ends with a tool call they confirmed. They contain no data: the tools
 * fetch it, as the user.
 */

const opt = (description: string) => z.string().max(500).optional().describe(description);
const given = (fields: Record<string, string | undefined>) => {
  const known = Object.entries(fields).filter(([, v]) => v?.trim());
  return known.length ? `What I've given so far:\n${known.map(([k, v]) => `- ${k}: ${v!.trim()}`).join("\n")}` : "I haven't given any details yet.";
};
const say = (t: string) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text: t } }] });

const STEPS = `Work through it with me step by step: ask for anything that's missing one short question at a time (suggest choices when you can), never invent details, then show me a short summary and wait for my "yes" before you save anything in Pramaan.`;

export function registerPrompts(server: McpServer) {
  server.registerPrompt(
    "new_client",
    {
      title: "Add a client",
      description: "Guided: add a client to Pramaan.",
      argsSchema: z.object({
        name: opt("Client's name"),
        type: opt("individual or organisation"),
        email: opt("Email"),
        phone: opt("Phone"),
      }),
    },
    (a) =>
      say(`I want to add a client to Pramaan.
${given({ Name: a.name, Type: a.type, Email: a.email, Phone: a.phone })}

First check with list_clients that they aren't already there. I need the name and type (individual or organisation); email, phone, contact person, address and GSTIN are optional, so ask once whether I have them. ${STEPS} Then call add_client and give me the link.`)
  );

  server.registerPrompt(
    "new_matter",
    {
      title: "Open a matter",
      description: "Guided: open a new matter (case) for a client.",
      argsSchema: z.object({
        name: opt('Matter name, e.g. "Sharma v. Union of India"'),
        client: opt("Client's name"),
        court: opt("Court"),
        caseNumber: opt("Case number"),
      }),
    },
    (a) =>
      say(`I want to open a new matter in Pramaan.
${given({ "Matter name": a.name, Client: a.client, Court: a.court, "Case number": a.caseNumber })}

Find the client with list_clients; if they don't exist, offer to add them first (add_client). Then ask for anything missing: the matter name is required; the firm's matter number, court, case number, judge and practice area are optional. ${STEPS} Then call create_matter and give me the link.`)
  );

  server.registerPrompt(
    "new_invoice",
    {
      title: "Draft an invoice",
      description: "Guided: draft an invoice for a client or matter (you issue it in Pramaan).",
      argsSchema: z.object({
        client: opt("Client's name"),
        matter: opt("Matter name"),
        work: opt('What to bill, e.g. "appearance on 12 Dec, ₹25,000"'),
      }),
    },
    (a) =>
      say(`I want to draft an invoice in Pramaan.
${given({ Client: a.client, Matter: a.matter, "What to bill": a.work })}

Find the matter (list_matters) or the client (list_clients). If it's for a matter, ask whether to include its unbilled work (hearings, time, expenses). Ask for each extra line's description and amount in rupees, and whether it is a fee or an expense; ask for a due date if I want one. ${STEPS} Then call create_invoice. It stays a draft: remind me to review, issue and send it in Pramaan, and give me the link.`)
  );

  server.registerPrompt(
    "draft_email",
    {
      title: "Draft an email",
      description: "Guided: write an email about a matter, saved to Pramaan's Drafts for you to send.",
      argsSchema: z.object({
        matter: opt("Matter name"),
        to: opt("Who it's to (client, opposing counsel, an address)"),
        purpose: opt('What it should say, e.g. "update the client on the last hearing"'),
      }),
    },
    (a) =>
      say(`Help me write an email.
${given({ Matter: a.matter, To: a.to, Purpose: a.purpose })}

Find the matter with list_matters and read what you need (get_matter, list_of_dates, search_documents); ask me about anything you can't find. Ask who it's to and what it should achieve if I haven't said. Write it in a clear, professional tone, show it to me, and revise until I'm happy. Then save it with create_draft (kind "email", the matter's id, and attach any documents I ask for). Remind me it is not sent: I send it from Pramaan → Drafts. Give me the link.`)
  );

  server.registerPrompt(
    "draft_letter",
    {
      title: "Draft a letter or notice",
      description: "Guided: write a letter, notice or reply for a matter, saved to Pramaan's Drafts.",
      argsSchema: z.object({
        matter: opt("Matter name"),
        kind: opt('e.g. "legal notice", "reply to notice", "letter to client"'),
        points: opt("Key points to cover"),
      }),
    },
    (a) =>
      say(`Help me draft a letter.
${given({ Matter: a.matter, Kind: a.kind, "Key points": a.points })}

Find the matter and gather the facts from its documents (search_documents, read_page), citing the document and page for each fact you rely on; ask me for anything the documents don't cover. Agree the outline with me first, then write it in full. When I approve, save it with create_draft (kind "letter", the matter's id). Give me the link.`)
  );
}
