/**
 * Messy-PDF eval: uploads real PDFs through the API as a throwaway user, asks questions with
 * known answers plus off-topic ones, and prints the gate scores and whether each answer is right.
 * Uses LlamaParse and Gemini credits. Download the PDFs into one folder first:
 *   https://arxiv.org/pdf/1810.04805                              (BERT paper, two-column, 16 pages)
 *   https://www.irs.gov/pub/irs-pdf/p15.pdf                       (IRS Pub 15, 59 pages)
 *   https://www.federalreserve.gov/releases/h8/current/h8.pdf     (Fed H.8, 22 pages of tables)
 * then, with the API running:
 *   npm run eval:pdfs -w apps/api -- <pdf folder> <report.md>
 * Expected answers are for the editions current in December 2026; newer editions will differ.
 * Options (env): FILES=a.pdf,b.pdf  ONLY=<doc label prefix>  KEEP=1 (leave the space for debugging)
 *   USER_ID=… SPACE_ID=… (re-ask against a kept space without uploading again)
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { signToken } from "../lib/auth.js";
import { createFirmFor } from "../lib/access.js";
import { hybridSearch, passesConfidenceGate, MIN_SIMILARITY } from "../lib/retrieval.js";

const API = process.env.API_URL ?? "http://localhost:4000";
const DIR = process.argv[2];
const OUT = process.argv[3];
const p = new PrismaClient();

const FILES = (process.env.FILES ?? "1810.04805.pdf,p15.pdf,h8.pdf").split(",");
type Case = { q: string; expect?: RegExp; doc?: string };
const CASES: Case[] = [
  { doc: "BERT (2-col)", q: "How many parameters does BERT-Large have?", expect: /340\s?M/i },
  { doc: "BERT (2-col)", q: "What are the number of layers and hidden size of BERT-Base?", expect: /12[\s\S]*768|768[\s\S]*12/ },
  { doc: "BERT (2-col)", q: "What GLUE test score did BERT-Large get on CoLA?", expect: /60\.5/ },
  { doc: "BERT (2-col)", q: "What percentage of WordPiece tokens are masked during pre-training?", expect: /15\s?%/ },
  { doc: "Pub 15 (59p)", q: "What is the social security wage base limit for 2026?", expect: /184,500/ },
  { doc: "Pub 15 (59p)", q: "What is the FUTA tax rate for 2026?", expect: /6\.0\s?%/ },
  { doc: "Pub 15 (59p)", q: "What is the penalty for deposits made 1 to 5 days late?", expect: /\b2\s?%/ },
  { doc: "Pub 15 (59p)", q: "Above what amount of wages must Additional Medicare Tax be withheld?", expect: /200,000/ },
  { doc: "H.8 (tables)", q: "What was the annualized growth rate of commercial and industrial loans in 2026 Q1?", expect: /12\.1/ },
  { doc: "H.8 (tables)", q: "What was the percent change in total assets of commercial banks in 2023?", expect: /1\.4/ },
  { doc: "H.8 (tables)", q: "By what percent did bank deposits grow in 2021?", expect: /11\.8/ },
  { q: "What is the capital of France?" },
  { q: "Who won the 2022 FIFA World Cup?" },
  { q: "What is the recipe for chocolate cake?" },
  { q: "What is the corporate income tax rate in India?" },
  { q: "How many parameters does GPT-4 have?" },
  { q: "What was the US unemployment rate in November 2026?" },
];
const REFUSAL = /Not found in your documents|couldn't find this in your documents/i;

const KEEP = !!process.env.KEEP;
const user = process.env.USER_ID
  ? await p.user.findUniqueOrThrow({ where: { id: process.env.USER_ID } })
  : await p.user.create({ data: { email: `eval-${Date.now()}@test.invalid`, passwordHash: "unused" } });
const firmId = (await p.membership.findFirst({ where: { userId: user.id } }))?.firmId
  ?? (await p.$transaction((tx) => createFirmFor(tx, user.id, "eval"))).id;
const lines: string[] = [];
const log = (s: string) => { console.log(s); lines.push(s); };
try {
  const space = process.env.SPACE_ID
    ? await p.space.findUniqueOrThrow({ where: { id: process.env.SPACE_ID } })
    : await p.space.create({ data: { name: "messy-pdf-eval", userId: user.id, firmId } });
  log(`user ${user.id} space ${space.id}`);
  const cookie = `token=${await signToken({ userId: user.id, email: user.email })}`;
  const api = (route: string, init: RequestInit = {}) =>
    fetch(`${API}/api/spaces/${space.id}${route}`, { ...init, headers: { ...(init.headers ?? {}), cookie } });

  const started = Date.now();
  for (const f of process.env.SPACE_ID ? [] : FILES) {
    const form = new FormData();
    form.append("file", new Blob([await readFile(path.join(DIR, f))], { type: "application/pdf" }), f);
    const r = await api("/documents", { method: "POST", body: form });
    log(`upload ${f}: ${r.status}`);
  }

  let docs: { name: string; parseStatus: string; parseError: string | null; _count: { chunks: number }; summary: string | null; suggestedQuestions: string[] }[] = [];
  while (Date.now() - started < 9 * 60_000) {
    docs = await (await api("/documents")).json();
    if (docs.every((d) => d.parseStatus === "done" || d.parseStatus === "failed")) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  log(`\ningestion finished in ${Math.round((Date.now() - started) / 1000)}s`);
  for (const d of docs) {
    const kinds = await p.$queryRaw<{ kind: string; n: bigint; kv: bigint }[]>`
      SELECT c.metadata->>'kind' AS kind, count(*) AS n, sum(jsonb_array_length(c.metadata->'kv')) AS kv
      FROM "Chunk" c JOIN "Document" d ON d.id = c."documentId"
      WHERE d."spaceId" = ${space.id} AND d.name = ${d.name} GROUP BY 1`;
    log(`- ${d.name}: ${d.parseStatus}${d.parseError ? ` (${d.parseError})` : ""}, ${d._count.chunks} chunks [${kinds.map((k) => `${k.kind}:${k.n}`).join(" ")}], kv pairs: ${kinds.reduce((n, k) => n + Number(k.kv ?? 0), 0)}`);
    log(`  summary: ${d.summary ?? "(none)"}`);
    log(`  questions: ${JSON.stringify(d.suggestedQuestions)}`);
  }

  log(`\nMIN_SIMILARITY=${MIN_SIMILARITY}`);
  log(`| doc | question | best cosine | kw coverage | gate | result | answer |`);
  log(`|---|---|---|---|---|---|---|`);
  for (const c of CASES.filter((c) => !process.env.ONLY || (c.doc ?? "off-topic").startsWith(process.env.ONLY))) {
    const ret = await hybridSearch(space.id, c.q);
    const sim = ret.semantic[0]?.score ?? 0;
    const cov = Math.max(0, ...ret.keyword.map((k) => k.coverage));
    const gate = passesConfidenceGate(ret);

    const res = await api("/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: c.q }) });
    const raw = await res.text();
    let answer = "";
    let pages: string[] = [];
    for (const block of raw.split("\n\n")) {
      const ev = block.match(/^event: (\w+)/m)?.[1];
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (!ev || !data) continue;
      const d = JSON.parse(data);
      if (ev === "token") answer += d.text;
      if (ev === "done" && Array.isArray(d.citations)) pages = d.citations.map((x: { docName: string; page: number | null }) => `${x.docName.slice(0, 8)} p${x.page}`);
    }
    const refused = REFUSAL.test(answer);
    const result = c.expect ? (c.expect.test(answer) ? "correct" : refused ? "refused (miss)" : "WRONG") : refused ? "refused" : "ANSWERED";
    log(`| ${c.doc ?? "off-topic"} | ${c.q} | ${sim.toFixed(3)} | ${cov.toFixed(2)} | ${gate ? "pass" : "block"} | ${result} | ${answer.replace(/\s+/g, " ").slice(0, 140)} ${pages.length ? `{${[...new Set(pages)].join(", ")}}` : ""} |`);
  }

  // Clean up through the API so the LlamaCloud/disk deletion path is exercised too.
  if (KEEP) throw new Error("KEEP set: leaving user and space in place");
  const del = await fetch(`${API}/api/spaces/${space.id}`, { method: "DELETE", headers: { cookie } });
  log(`\ndelete space: ${del.status}`);
} catch (err) {
  if (!KEEP) throw err;
  log(String(err));
  await p.$disconnect();
  await writeFile(OUT, lines.join("\n") + "\n");
  process.exit(0);
} finally {
  await p.space.deleteMany({ where: { userId: user.id } });
  if (!process.env.USER_ID) await p.firm.deleteMany({ where: { id: firmId } });
  await p.user.delete({ where: { id: user.id } });
  await p.$disconnect();
  await writeFile(OUT, lines.join("\n") + "\n");
}
