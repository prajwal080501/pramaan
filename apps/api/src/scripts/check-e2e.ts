/**
 * End-to-end check of versioning, deletion and access control against the local database
 * and the running API.
 * Creates a throwaway user + space, exercises versioning, then deletes everything it created.
 * Costs a handful of embedding calls and summary calls; never calls LlamaParse or the chat LLM.
 * Reminder emails go to the console provider, whatever EMAIL_PROVIDER says.
 *
 *   npm run dev                                  # API must be running on :4000
 *   npm run check:e2e -w apps/api
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { signGmailTicket, signToken, verifyGmailTicket } from "../lib/auth.js";
import { indexDocument } from "../ingest/pipeline.js";
import { hybridSearch, reciprocalRankFusion, selectContext } from "../lib/retrieval.js";
import { answerCacheKey } from "../lib/answerCache.js";
import { CHAT_MODEL } from "../lib/gemini.js";
import { REDACTED_ANSWER } from "../lib/citations.js";
import { chunkMarkdown } from "../parser/index.js";
import { runDueAlerts } from "../lib/reminders.js";
import { storeSuggestions } from "../lib/suggestions.js";
import { createHmac } from "node:crypto";
import { amountInWords } from "../lib/billing/words.js";
import { computeTotals } from "../lib/billing/tax.js";
import { findFeesAndReceipts, storeFeeSuggestions } from "../lib/billing/fees.js";
import { financialYear } from "../lib/billing/fy.js";
import { receivablesSummary } from "../lib/billing/insight.js";
import { markReadyFollowUps } from "../lib/billing/followups.js";
import { createFirmFor, todayIn } from "../lib/access.js";
import { decryptSecret, encryptSecret } from "../lib/billing/secrets.js";
import PDFDocument from "pdfkit";
import { PDFDocument as PDFLib } from "pdf-lib";
import { parsePdfWithReport } from "../parser/index.js";
import { parseCapture, addDays } from "../lib/diary/parse.js";
import { runMorningBriefs } from "../lib/diary/brief.js";
import { retryPendingDocuments } from "../ingest/pipeline.js";
import { deleteFiles, deleteSpaceFiles, newKey, putFile, readFile as readStored } from "../lib/storage.js";
import app from "../app.js";
import { zonedTime } from "../lib/reminders.js";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { signInWithGoogle, verifyGoogleIdToken } from "../lib/google.js";

const API = process.env.API_URL ?? "http://localhost:4000";
const p = new PrismaClient();
let failures = 0;
const check = (cond: boolean, label: string) => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
};

const NAME = "Employment Contract.pdf";
const contract = (salary: string) =>
  `<!-- page: 1 -->\n\n# Employment Contract\n\n## Compensation\n\n` +
  `The employee's annual salary is INR ${salary}, paid monthly.\n\n` +
  `| Component | Annual Value (INR) |\n| --- | --- |\n| Base Salary | ${salary} |\n\n` +
  `<!-- page: 2 -->\n\n## Notice Period\n\nEither party may terminate with 60 days written notice.`;

/** A throwaway user with a firm of their own (as admin), like a fresh signup. */
async function newUser(prefix: string) {
  return p.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { email: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.invalid`, passwordHash: "unused" } });
    const firm = await createFirmFor(tx, u.id, `${prefix} firm`);
    return { ...u, firmId: firm.id };
  });
}
/** Delete a user and every firm where they are the only member. */
async function dropUser(id: string) {
  const firms = await p.membership.findMany({ where: { userId: id }, select: { firmId: true } });
  for (const { firmId } of firms) {
    if ((await p.membership.count({ where: { firmId } })) === 1) await p.firm.delete({ where: { id: firmId } });
  }
  await p.user.deleteMany({ where: { id } });
}

const user = await newUser("versioning-check");

try {
  const space = await p.space.create({ data: { name: "versioning-check", userId: user.id, firmId: user.firmId } });
  const cookie = `token=${await signToken({ userId: user.id, email: user.email })}`;
  const api = (path: string, init: RequestInit = {}) =>
    fetch(`${API}/api/spaces/${space.id}${path}`, { ...init, headers: { ...(init.headers ?? {}), cookie } });

  const createVersion = (version: number, groupId?: string, contentHash?: string) =>
    p.document.create({
      data: {
        name: NAME,
        filePath: "uploads/versioning-check/none.pdf",
        textContent: "",
        spaceId: space.id,
        parseStatus: "pending",
        version,
        contentHash: contentHash ?? `hash-${version}`,
        ...(groupId ? { versionGroupId: groupId } : {}),
      },
    });

  const salariesFound = async () => {
    const r = await hybridSearch(space.id, "What is the annual salary?");
    const found = [...r.semantic, ...r.keyword].map((h) => h.content.match(/INR (\d[\d,]*\d)/)?.[1]);
    return [...new Set(found.filter(Boolean))].sort().join(",");
  };

  // 1. First version becomes active.
  const v1 = await createVersion(1);
  await indexDocument(v1.id, NAME, contract("10,00,000"));
  check((await salariesFound()) === "10,00,000", "v1 indexed: answers come from v1");
  // Lazy summary: none at indexing; the first open writes it once (a second, simultaneous open
  // doesn't pay again) and it is saved on the version.
  const [unsummarized] = await (await api("/documents")).json();
  const [open1, open2] = await Promise.all([
    api(`/documents/${v1.id}/summary`).then((r) => r.json()),
    new Promise((r) => setTimeout(r, 50)).then(() => api(`/documents/${v1.id}/summary`).then((r) => r.json())),
  ]);
  const [listed] = await (await api("/documents")).json();
  const reopened = await (await api(`/documents/${v1.id}/summary`)).json();
  check(
    unsummarized.summary === null &&
      [open1.status, open2.status].sort().join(",") === "generating,ready" &&
      typeof listed.summary === "string" && listed.summary.length > 20 && listed.suggestedQuestions.length > 0 &&
      reopened.status === "ready" && reopened.summary === listed.summary,
    `no summary until opened; the first open writes it once and it is saved (${listed.suggestedQuestions.length} suggested question(s))`
  );
  console.log(`      summary: ${listed.summary}\n      questions: ${JSON.stringify(listed.suggestedQuestions)}`);

  // An answer that cites v1, as the chat route would store it.
  const v1Chunk = await p.chunk.findFirstOrThrow({ where: { documentId: v1.id }, select: { id: true } });
  await p.chatMessage.create({
    data: {
      userId: user.id, spaceId: space.id,
      role: "assistant",
      content: "The salary is INR 10,00,000 [S1].",
      citations: JSON.stringify([
        { sourceId: "S1", chunkId: v1Chunk.id, documentId: v1.id, docName: NAME, page: 1, snippet: "salary" },
      ]),
    },
  });
  const citationState = async () => {
    const [msg] = await (await api("/chat")).json();
    const c = msg.citations[0];
    return `${c.status} v${c.version}->v${c.currentVersion} changed=${msg.sourcesChanged}`;
  };
  check((await citationState()) === "current v1->vnull changed=false", "answer citing active v1 is current");

  // 2. A new version is uploaded but not indexed yet: v1 keeps answering.
  const v2 = await createVersion(2, v1.versionGroupId);
  let list = await (await api("/documents")).json();
  check(
    list.length === 1 && list[0].version === 1 && list[0].pending?.version === 2,
    "while v2 processes: one document listed, v1 active, v2 pending"
  );
  check((await salariesFound()) === "10,00,000", "while v2 processes: answers still come from v1");

  // 3. v2 finishes: atomic switch, v1 superseded and its chunks removed.
  await indexDocument(v2.id, NAME, contract("12,00,000"));
  check((await salariesFound()) === "12,00,000", "v2 indexed: answers come only from v2");
  const v1After = await p.document.findUniqueOrThrow({
    where: { id: v1.id },
    select: { supersededAt: true, _count: { select: { chunks: true } } },
  });
  check(v1After.supersededAt !== null && v1After._count.chunks === 0, "v1 superseded, chunks deleted");
  const afterV2 = await citationState();
  check(afterV2 === "outdated v1->v2 changed=true", `old answer's citation marked outdated (${afterV2})`);

  // 4. Out of order: v3 and v4 uploaded, v4 finishes first; v3 must not take over afterwards.
  const v3 = await createVersion(3, v1.versionGroupId);
  const v4 = await createVersion(4, v1.versionGroupId);
  await indexDocument(v4.id, NAME, contract("15,00,000"));
  await indexDocument(v3.id, NAME, contract("13,00,000"));
  check((await salariesFound()) === "15,00,000", "v3 finishing after v4 does not replace v4");
  const v3After = await p.document.findUniqueOrThrow({
    where: { id: v3.id },
    select: { supersededAt: true, _count: { select: { chunks: true } } },
  });
  check(v3After.supersededAt !== null && v3After._count.chunks === 0, "late v3 superseded with no chunks");

  list = await (await api("/documents")).json();
  check(
    list.length === 1 && list[0].version === 4 && list[0].versionCount === 4 && !list[0].pending,
    "list: one document, v4 active, 4 versions, nothing pending"
  );
  const history = await (await api(`/documents/${v1.id}/versions`)).json();
  const historyText = history.map((v: { version: number; active: boolean }) => `${v.version}${v.active ? "*" : ""}`).join(",");
  check(historyText === "4*,3,2,1", `history newest first, v4 active (${historyText})`);

  // 5. Identical re-upload (same name, case-insensitive; same bytes) is skipped without parsing.
  const bytes = Buffer.from("%PDF-1.4 versioning-check\n");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const other = await createVersion(1, undefined, sha);
  await p.document.update({ where: { id: other.id }, data: { name: "Policy.pdf", parseStatus: "done" } });
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "application/pdf" }), "policy.PDF");
  const dupRes = await api("/documents", { method: "POST", body: form });
  const dup = await dupRes.json();
  check(dupRes.status === 200 && dup.unchanged === true && dup.id === other.id, "identical re-upload skipped, no parse");

  // 6. Deleting a document removes every version and chunk.
  const del = await (await api(`/documents/${v2.id}`, { method: "DELETE" })).json();
  const left = await p.document.count({ where: { versionGroupId: v1.versionGroupId } });
  check(del.deletedVersions === 4 && left === 0, "delete removes all 4 versions");
  const [oldAnswer] = await (await api("/chat")).json();
  check(
    oldAnswer.redacted === true && oldAnswer.content === REDACTED_ANSWER && oldAnswer.citations.length === 0,
    "old answer from the deleted document is redacted"
  );

  // 7. Another user cannot see this space's documents.
  const outsider = await newUser("outsider");
  const outsiderCookie = `token=${await signToken({ userId: outsider.id, email: outsider.email })}`;
  const denied = await fetch(`${API}/api/spaces/${space.id}/documents`, { headers: { cookie: outsiderCookie } });
  check(denied.status === 404, `another user gets 404 (got ${denied.status})`);

  const fake = new FormData();
  fake.append("file", new Blob(["just text, not a PDF"], { type: "application/pdf" }), "renamed.pdf");
  const rejected = await api("/documents", { method: "POST", body: fake });
  check(rejected.status === 400, `a non-PDF named .pdf is rejected (got ${rejected.status})`);
  await dropUser(outsider.id);

  // 8. Deleting a document redacts every answer generated from it, cited or not.
  const docA = await createVersion(1);
  await p.document.update({ where: { id: docA.id }, data: { name: "Contract A.pdf" } });
  await indexDocument(docA.id, "Contract A.pdf", contract("20,00,000"));
  const docB = await createVersion(1);
  await p.document.update({ where: { id: docB.id }, data: { name: "Contract B.pdf" } });
  await indexDocument(docB.id, "Contract B.pdf", contract("30,00,000"));
  const cite = (docId: string) =>
    JSON.stringify([{ sourceId: "S1", chunkId: "x", documentId: docId, docName: "x", page: 1, snippet: "secret" }]);
  const usedNotCited = await p.chatMessage.create({
    data: { userId: user.id, spaceId: space.id, role: "assistant", content: "Salary is 20,00,000.", citations: "[]", sourceDocumentIds: [docA.id] },
  });
  const citedOldStyle = await p.chatMessage.create({
    data: { userId: user.id, spaceId: space.id, role: "assistant", content: "Salary is 20,00,000 [S1].", citations: cite(docA.id) },
  });
  const otherDoc = await p.chatMessage.create({
    data: { userId: user.id, spaceId: space.id, role: "assistant", content: "Salary is 30,00,000 [S1].", citations: cite(docB.id), sourceDocumentIds: [docB.id] },
  });
  const delA = await (await api(`/documents/${docA.id}`, { method: "DELETE" })).json();
  check(delA.redactedAnswers === 2, `deleting a document reports 2 redacted answers (got ${delA.redactedAnswers})`);
  const byId = new Map(
    ((await (await api("/chat")).json()) as { id: string; content: string; redacted: boolean; citations: unknown[] }[]).map((m) => [m.id, m])
  );
  check(
    byId.get(usedNotCited.id)?.content === REDACTED_ANSWER && byId.get(usedNotCited.id)?.redacted === true,
    "answer that used the document without citing it is redacted"
  );
  check(
    byId.get(citedOldStyle.id)?.content === REDACTED_ANSWER && byId.get(citedOldStyle.id)?.citations.length === 0,
    "answer citing the document is redacted, citation snippets cleared"
  );
  check(byId.get(otherDoc.id)?.content === "Salary is 30,00,000 [S1].", "answer from another document is untouched");
  const leftovers = await p.chatMessage.count({ where: { spaceId: space.id, content: { contains: "20,00,000" } } });
  check(leftovers === 0, "no stored message still contains the deleted document's figures");

  // 8b. Answer cache: the same standalone question over the same passages reuses the saved
  // answer (no LLM call); deleting its document redacts it and clears the key.
  const question = "What is the annual salary?";
  const hits = await hybridSearch(space.id, question);
  const chunkIds = selectContext(reciprocalRankFusion(hits.semantic, hits.keyword)).map((h) => h.id);
  const planted = await p.chatMessage.create({
    data: {
      userId: user.id, spaceId: space.id, role: "assistant",
      content: "CACHED: the salary is INR 30,00,000 [S1].",
      citations: cite(docB.id), sourceDocumentIds: [docB.id],
      cacheKey: answerCacheKey(space.id, question, chunkIds, CHAT_MODEL),
    },
  });
  const ask = async (message: string) => {
    const r = await api("/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message }) });
    const body = await r.text();
    const done = body.split("event: done\ndata: ")[1]?.split("\n")[0];
    const text = [...body.matchAll(/event: token\ndata: (.*)/g)].map((m) => JSON.parse(m[1]).text).join("");
    return { text, done: done ? (JSON.parse(done) as { cached?: boolean }) : null };
  };
  const repeated = await ask("  what is the ANNUAL salary ");
  check(repeated.done?.cached === true && repeated.text === "CACHED: the salary is INR 30,00,000 [S1].", "a repeated question (any case or spacing) is answered from the cache, with no LLM call");
  await api(`/documents/${docB.id}`, { method: "DELETE" });
  const cachedLeft = await p.chatMessage.findMany({ where: { spaceId: space.id, content: { startsWith: "CACHED" } }, select: { id: true } });
  const plantedNow = await p.chatMessage.findUniqueOrThrow({ where: { id: planted.id }, select: { cacheKey: true, content: true } });
  check(cachedLeft.length === 0 && plantedNow.cacheKey === null && plantedNow.content === REDACTED_ANSWER, "deleting the document redacts cached answers and clears their keys");

  // 9. Deleting a space removes its uploaded files from disk.
  const dir = path.resolve(process.cwd(), "uploads", space.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "probe.pdf"), "x");
  const delSpace = await fetch(`${API}/api/spaces/${space.id}`, { method: "DELETE", headers: { cookie } });
  check(delSpace.ok && !existsSync(dir), "deleting a space removes its upload folder");

  // 10. A table too big for one chunk keeps its caption (title, units) on every piece.
  const rows = Array.from({ length: 60 }, (_, i) => `| Row ${i} total assets | ${i}.5 | ${i}.9 |`).join("\n");
  const pieces = chunkMarkdown(
    `<!-- page: 1 -->\n\n## Release\n\n**Table 1. Bank assets**\n\nPercent change, annual rate\n\n` +
      `| Account | 2023 | 2024 |\n| --- | --- | --- |\n${rows}`
  ).filter((c) => c.content.includes("| Row "));
  check(
    pieces.length > 1 && pieces.every((c) => c.content.includes("Percent change, annual rate") && c.content.includes("| Account |")),
    `split table: all ${pieces.length} pieces carry the caption and header row`
  );

  // 11. Clients, then matter details, parties, reminders and tasks (a fresh space: the first one was deleted above).
  const cApi = (path: string, method = "GET", body?: unknown, as = cookie) =>
    fetch(`${API}/api/clients${path}`, {
      method,
      headers: { cookie: as, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const sharma = await (await cApi("", "POST", { name: "R. Sharma", type: "individual", phone: "+91 98200 00000" })).json();
  const acme = await (await cApi("", "POST", { name: "Acme Traders Pvt Ltd", type: "organisation", contactPerson: "Neha Kapoor" })).json();
  const badClient = await cApi("", "POST", { name: "X", type: "robot" });
  const renamed = await (await cApi(`/${acme.id}`, "PATCH", { email: "legal@acme.example" })).json();
  check(
    !!sharma.id && badClient.status === 400 && renamed.email === "legal@acme.example" && renamed.contactPerson === "Neha Kapoor",
    "clients: create, validate type, update"
  );
  const found = await (await cApi("?q=neha")).json();
  check(
    found.clients.length === 1 && found.clients[0].id === acme.id,
    `clients: search matches the contact person (got ${found.clients.length})`
  );

  const created = await fetch(`${API}/api/spaces`, {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Sharma v. Mehta", matterNumber: "2026/CIV/014", clientId: sharma.id }),
  }).then((r) => r.json());
  const mApi = (path: string, method = "GET", body?: unknown, as = cookie, spaceId = created.id) =>
    fetch(`${API}/api/spaces/${spaceId}${path}`, {
      method,
      headers: { cookie: as, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  const matter = await (await mApi("/matter", "PATCH", { court: "Bombay High Court", caseNumber: "CS 123/2026", status: "on_hold" })).json();
  check(
    matter.matterNumber === "2026/CIV/014" && matter.client?.id === sharma.id &&
      matter.court === "Bombay High Court" && matter.status === "on_hold",
    "matter details: create with number/client, then update court and status"
  );
  check((await mApi("/matter", "PATCH", { status: "archived" })).status === 400, "matter: unknown status is rejected (400)");

  const party = await (await mApi("/parties", "POST", { name: "Anil Mehta", role: "opposing_party", email: "anil@example.com" })).json();
  const badParty = await mApi("/parties", "POST", { name: "X", role: "client", email: "not-an-email" });
  const edited = await (await mApi(`/parties/${party.id}`, "PATCH", { phone: "+91 98765 43210" })).json();
  check(badParty.status === 400 && edited.phone === "+91 98765 43210" && edited.email === "anil@example.com", "parties: create, validate, update");

  // Access control: other users get 404, including for ids guessed under their own space.
  const intruder = await newUser("intruder");
  const intruderCookie = `token=${await signToken({ userId: intruder.id, email: intruder.email })}`;
  const intruderSpace = await p.space.create({ data: { name: "intruder", userId: intruder.id, firmId: intruder.firmId } });
  const statuses = [
    (await mApi("/parties", "GET", undefined, intruderCookie)).status,
    (await mApi("/matter", "GET", undefined, intruderCookie)).status,
    (await mApi(`/parties/${party.id}`, "PATCH", { name: "Hacked" }, intruderCookie, intruderSpace.id)).status,
    (await mApi(`/parties/${party.id}`, "DELETE", undefined, intruderCookie, intruderSpace.id)).status,
  ];
  check(statuses.every((s) => s === 404), `matter data of another user is 404 (got ${statuses.join(",")})`);

  // Clients are private too, and another user's client can't be attached to your own matter.
  const clientStatuses = [
    (await cApi(`/${sharma.id}`, "GET", undefined, intruderCookie)).status,
    (await cApi(`/${sharma.id}`, "PATCH", { name: "Hacked" }, intruderCookie)).status,
    (await cApi(`/${sharma.id}`, "DELETE", undefined, intruderCookie)).status,
  ];
  const intruderList = await (await cApi("", "GET", undefined, intruderCookie)).json();
  check(
    clientStatuses.every((s) => s === 404) && intruderList.clients.length === 0,
    `another user's client is 404 and not listed (got ${clientStatuses.join(",")})`
  );
  const stealCreate = await fetch(`${API}/api/spaces`, {
    method: "POST",
    headers: { cookie: intruderCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Stolen", clientId: sharma.id }),
  });
  const stealPatch = await mApi("/matter", "PATCH", { clientId: sharma.id }, intruderCookie, intruderSpace.id);
  const intruderSpaceAfter = await p.space.findUnique({ where: { id: intruderSpace.id } });
  check(
    stealCreate.status === 404 && stealPatch.status === 404 && intruderSpaceAfter?.clientId === null &&
      (await p.space.count({ where: { clientId: sharma.id } })) === 1,
    `another user's client can't be attached at create or edit (got ${stealCreate.status}, ${stealPatch.status})`
  );

  // Reminders: alert rows, the scheduler sends once, completing stops alerts.
  const dueSoon = new Date(Date.now() + 2 * 60_000);
  const reminder = await (await mApi("/reminders", "POST", { title: "File reply", dueAt: dueSoon.toISOString(), alertOffsets: [0, 1440] })).json();
  const alerts = await p.reminderAlert.findMany({ where: { reminderId: reminder.id } });
  check(alerts.length === 1, `only future alerts are created (1 of 2 offsets; got ${alerts.length})`);
  const guessed = await mApi(`/reminders/${reminder.id}/complete`, "POST", undefined, intruderCookie, intruderSpace.id);
  check(guessed.status === 404, "another user cannot complete this reminder (404)");

  const provider = process.env.EMAIL_PROVIDER;
  process.env.EMAIL_PROVIDER = "console";
  await runDueAlerts(new Date(Date.now() + 3 * 60_000));
  const sentOnce = await p.reminderAlert.findMany({ where: { reminderId: reminder.id } });
  await runDueAlerts(new Date(Date.now() + 4 * 60_000));
  const sentTwice = await p.reminderAlert.findMany({ where: { reminderId: reminder.id } });
  if (provider === undefined) delete process.env.EMAIL_PROVIDER;
  else process.env.EMAIL_PROVIDER = provider;
  check(
    sentOnce.length === 1 && sentOnce[0].sentAt !== null && sentOnce[0].lastError === null &&
      sentTwice[0].sentAt?.getTime() === sentOnce[0].sentAt?.getTime(),
    "due alert is emailed once; a second scheduler run does not resend it"
  );

  const later = await (await mApi("/reminders", "POST", { title: "Hearing", kind: "hearing", dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString() })).json();
  const before = await p.reminderAlert.count({ where: { reminderId: later.id, sentAt: null } });
  await mApi(`/reminders/${later.id}/complete`, "POST");
  const afterDone = await p.reminderAlert.count({ where: { reminderId: later.id, sentAt: null } });
  await mApi(`/reminders/${later.id}/reopen`, "POST");
  const afterReopen = await p.reminderAlert.count({ where: { reminderId: later.id, sentAt: null } });
  check(before === 2 && afterDone === 0 && afterReopen === 2, `complete removes pending alerts, reopen restores them (${before}/${afterDone}/${afterReopen})`);

  const allDay = await (await mApi("/reminders", "POST", { title: "Rent due", allDay: true, date: "2027-03-15" })).json();
  check(allDay.dueAt === "2027-03-15T03:30:00.000Z", `all-day reminder is due 09:00 in the user's zone (got ${allDay.dueAt})`);

  const upcoming = await (await fetch(`${API}/api/reminders/upcoming`, { headers: { cookie } })).json();
  const intruderUpcoming = await (await fetch(`${API}/api/reminders/upcoming`, { headers: { cookie: intruderCookie } })).json();
  check(
    upcoming.reminders.some((r: { id: string }) => r.id === later.id) && intruderUpcoming.reminders.length === 0,
    "upcoming list shows own reminders only"
  );

  const t1 = await (await mApi("/tasks", "POST", { title: "Collect originals" })).json();
  const t2 = await (await mApi("/tasks", "POST", { title: "Brief counsel" })).json();
  await mApi("/tasks/reorder", "POST", { ids: [t2.id, t1.id] });
  await mApi(`/tasks/${t1.id}`, "PATCH", { done: true });
  const tasks = await (await mApi("/tasks")).json();
  check(tasks[0].id === t2.id && tasks[1].done === true, "tasks: add, reorder, complete");

  // Suggestions: only items whose quote is really in the document; deleting the document clears them.
  const lease =
    `<!-- page: 1 -->\n\n# Leave and Licence Agreement\n\nThis agreement is between Priya Nair (Licensor) and ` +
    `Kabir Shah (Licensee). The licence expires on 31 March 2031.\n\n<!-- page: 2 -->\n\n## Rent\n\nRent of INR 45,000 is payable monthly.`;
  const leaseDoc = await p.document.create({
    data: { name: "Lease.pdf", filePath: "uploads/x/none.pdf", spaceId: created.id, parseStatus: "done", contentHash: "lease-1" },
  });
  const stored = await storeSuggestions(leaseDoc.id, chunkMarkdown(lease), {
    parties: [
      { name: "Priya Nair", role: "client", organisation: "", page: 1, quote: "Priya Nair (Licensor)" },
      { name: "Kabir Shah", role: "witness", organisation: "", page: 1, quote: "Kabir Shah (Licensee)" },
      { name: "Invented Person", role: "other", organisation: "", page: 1, quote: "Invented Person signed" },
      { name: "Anil Mehta", role: "other", organisation: "", page: 1, quote: "Priya Nair (Licensor)" },
    ],
    dates: [
      { title: "Licence expires", date: "2031-03-31", kind: "deadline", page: 1, quote: "The licence expires on 31 March 2031" },
      { title: "Made-up date", date: "2031-05-01", kind: "deadline", page: 1, quote: "due on 1 May 2031" },
      { title: "Past date", date: "2020-01-01", kind: "deadline", page: 1, quote: "Rent of INR 45,000" },
      { title: "Not a date", date: "2031-02-30", kind: "deadline", page: 1, quote: "Rent of INR 45,000" },
    ],
  });
  check(
    stored.parties === 2 && stored.dates === 1,
    `suggestions keep quoted items only; drop invented, duplicate, past and invalid (got ${stored.parties} parties, ${stored.dates} dates)`
  );
  const sParties = (await (await mApi("/parties")).json()) as { id: string; name: string; status: string; sourceQuote: string | null; sourcePage: number | null }[];
  const priya = sParties.find((x) => x.name === "Priya Nair")!;
  const kabir = sParties.find((x) => x.name === "Kabir Shah")!;
  check(priya?.status === "suggested" && priya.sourcePage === 1 && !!priya.sourceQuote, "suggested party carries page and quote");
  const sReminders = (await (await mApi("/reminders")).json()) as { id: string; status: string; allDay: boolean }[];
  const expiry = sReminders.find((r) => r.status === "suggested")!;
  check(
    expiry?.allDay === true && (await p.reminderAlert.count({ where: { reminderId: expiry.id } })) === 0,
    "suggested date is all-day and sends no alerts until confirmed"
  );
  await mApi(`/parties/${priya.id}/confirm`, "POST", { role: "client" });
  await mApi(`/reminders/${expiry.id}/confirm`, "POST", { title: "Licence expires", allDay: true, date: "2031-03-31" });
  check((await p.reminderAlert.count({ where: { reminderId: expiry.id } })) === 2, "confirming a date schedules its alerts");

  const delLease = await mApi(`/documents/${leaseDoc.id}`, "DELETE");
  const priyaAfter = await p.party.findUnique({ where: { id: priya.id } });
  const kabirAfter = await p.party.findUnique({ where: { id: kabir.id } });
  const expiryAfter = await p.reminder.findUnique({ where: { id: expiry.id } });
  check(
    delLease.ok && kabirAfter === null && priyaAfter?.status === "active" && priyaAfter.sourceQuote === null &&
      priyaAfter.sourceDocumentId === null && expiryAfter?.sourceQuote === null,
    "deleting the document removes its suggestions and clears quotes on confirmed items"
  );

  // A new version replaces the old version's open suggestions.
  const v1Lease = await p.document.create({
    data: { name: "Lease2.pdf", filePath: "uploads/x/none.pdf", spaceId: created.id, parseStatus: "pending", summary: "kept", contentHash: "l2-1" },
  });
  await indexDocument(v1Lease.id, "Lease2.pdf", lease.replace("Kabir Shah", "Meera Rao"));
  await storeSuggestions(v1Lease.id, chunkMarkdown(lease.replace("Kabir Shah", "Meera Rao")), {
    parties: [{ name: "Meera Rao", role: "other", organisation: "", page: 1, quote: "Meera Rao (Licensee)" }],
    dates: [],
  });
  const meera = await p.party.findFirstOrThrow({ where: { spaceId: created.id, name: "Meera Rao" } });
  const v2Lease = await p.document.create({
    data: {
      name: "Lease2.pdf", filePath: "uploads/x/none.pdf", spaceId: created.id, parseStatus: "pending", summary: "kept",
      versionGroupId: v1Lease.versionGroupId, version: 2, contentHash: "l2-2",
    },
  });
  await indexDocument(v2Lease.id, "Lease2.pdf", lease);
  check((await p.party.findUnique({ where: { id: meera.id } })) === null, "activating a new version drops the old version's suggestions");

  // Client profile lists its matters and open reminders; deleting the client keeps the matter.
  const profile = await (await cApi(`/${sharma.id}`)).json();
  check(
    profile.matters.length === 1 && profile.matters[0].id === created.id &&
      profile.reminders.some((r: { id: string }) => r.id === later.id),
    "client profile lists its matter and that matter's reminders"
  );
  const sharmaRow = await (await cApi("?q=sharma")).json();
  check(sharmaRow.clients[0]?.matters === 1, `client list counts matters (got ${sharmaRow.clients[0]?.matters})`);
  const delClient = await (await cApi(`/${sharma.id}`, "DELETE")).json();
  const orphan = await p.space.findUnique({ where: { id: created.id } });
  check(
    delClient.unlinkedMatters === 1 && orphan !== null && orphan.clientId === null,
    "deleting a client unlinks its matter and keeps it"
  );

  // 12. Billing: fee terms from documents, unbilled work, invoices, GST, numbering, payments.
  const bApi = (path: string, method = "GET", body?: unknown, as = cookie, headers: Record<string, string> = {}) =>
    fetch(`${API}/api/billing${path}`, {
      method,
      headers: { cookie: as, ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r: Response | Promise<Response>) => (await r).json();

  check(
    amountInWords(1_234_567_800n) === "Rupees One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight Only" &&
      amountInWords(150_050n) === "Rupees One Thousand Five Hundred and Fifty Paise Only",
    "amount in words uses lakh and crore"
  );
  const tl = [{ amount: 1_000_000n, taxable: true }, { amount: 250_000n, taxable: false }];
  const intra = computeTotals(tl, "forward", "27", "27");
  const inter = computeTotals(tl, "forward", "27", "07");
  const rcm = computeTotals(tl, "reverse_charge", "27", "27");
  check(
    intra.cgst === 90_000n && intra.sgst === 90_000n && intra.igst === 0n && inter.igst === 180_000n && inter.cgst === 0n &&
      rcm.total === 1_250_000n && intra.total === 1_430_000n,
    "GST: CGST+SGST within state, IGST across states, none under reverse charge, disbursements untaxed"
  );

  const letter =
    `<!-- page: 1 -->\n\n# Engagement Letter\n\nOur professional fee for drafting the plaint shall be Rs. 50,000/-. ` +
    `An appearance fee of ₹15,000 per effective hearing will be charged. A retainer of INR 1.5 lakh is payable in advance. ` +
    `The claim is for damages of Rs. 25,00,000.\n\n<!-- page: 2 -->\n\n## Receipts\n\nCourt fee of Rs. 2,500 was paid on filing.`;
  const extracted = findFeesAndReceipts(chunkMarkdown(letter));
  const kinds = Object.fromEntries(extracted.fees.map((f) => [f.kind, f]));
  check(
    kinds.fixed?.amount === 5_000_000n && kinds.fixed.label === "Professional fee: drafting" &&
      kinds.per_appearance?.amount === 1_500_000n && kinds.retainer?.amount === 15_000_000n && extracted.fees.length === 3 &&
      extracted.expenses.length === 1 && extracted.expenses[0].amount === 250_000n && extracted.expenses[0].page === 2,
    `fee terms and receipts are read from text without a model (got ${extracted.fees.length} fees, ${extracted.expenses.length} receipts)`
  );

  await bApi("/profile", "PUT", { firmName: "Check & Co.", stateCode: "27", gstRegistered: true, invoicePrefix: "tst", paymentTermsDays: 15, followUpDays: [-3, 0, 7] });
  const badProfile = await bApi("/profile", "PUT", { gstin: "NOT-A-GSTIN" });
  check(badProfile.status === 400, "billing profile: a malformed GSTIN is rejected");
  const firmClient = await json(cApi("", "POST", { name: "Mehta Exports Pvt Ltd", type: "organisation", gstin: "27aapcm1234a1z5", email: "accounts@mehta.example" }));
  check(firmClient.stateCode === "27" && firmClient.gstin === "27AAPCM1234A1Z5", "client GSTIN is normalised and gives the state");
  await mApi("/matter", "PATCH", { clientId: firmClient.id });

  const letterDoc = await p.document.create({
    data: { name: "Engagement Letter.pdf", filePath: "uploads/x/none.pdf", spaceId: created.id, parseStatus: "done", contentHash: "eng-1" },
  });
  await storeFeeSuggestions(letterDoc.id, chunkMarkdown(letter));
  type Fee = { id: string; kind: string; status: string; amount: number; sourcePage: number | null; sourceDocumentName: string | null };
  let sb = await json(mApi("/billing"));
  const sFees = sb.fees as Fee[];
  check(
    sFees.length === 3 && sFees.every((f) => f.status === "suggested" && f.sourceDocumentName === "Engagement Letter.pdf") &&
      sb.unbilled.length === 0,
    "fee suggestions wait for the user and bill nothing yet"
  );
  const perHearing = sFees.find((f) => f.kind === "per_appearance")!;
  const fixedFee = sFees.find((f) => f.kind === "fixed")!;
  const retainerFee = sFees.find((f) => f.kind === "retainer")!;
  await mApi(`/billing/fees/${perHearing.id}/confirm`, "POST", {});
  await mApi(`/billing/fees/${fixedFee.id}/confirm`, "POST", {});
  const court = (sb.expenses as { id: string }[])[0];
  await mApi(`/billing/expenses/${court.id}/confirm`, "POST", {});

  const hearing = await json(mApi("/reminders", "POST", { title: "Hearing", kind: "hearing", dueAt: new Date(Date.now() - 86_400_000).toISOString() }));
  await mApi(`/reminders/${hearing.id}/complete`, "POST");
  const timeEntry = await json(mApi("/billing/time", "POST", { minutes: 90, description: "Reviewed the reply", rate: 4000 }));
  sb = await json(mApi("/billing"));
  const amounts = (sb.unbilled as { sourceType: string; amount: number }[]).map((u) => `${u.sourceType}:${u.amount}`).sort();
  check(
    amounts.join(",") === "expense:250000,fee:5000000,reminder:1500000,time:600000",
    `unbilled work: fixed fee, completed hearing at the per-hearing fee, time, receipt (got ${amounts.join(",")})`
  );

  const draft = await json(bApi("/invoices", "POST", { spaceId: created.id, sources: "all" }));
  check(
    draft.status === "draft" && draft.lines.length === 4 && draft.taxMode === "reverse_charge" && draft.total === 7_350_000 &&
      draft.client?.id === firmClient.id,
    `draft from unbilled work: 4 lines, reverse charge for a business client, total ₹73,500 (got ${draft.total}, ${draft.taxMode})`
  );
  const again = await bApi("/invoices", "POST", { spaceId: created.id, sources: [{ type: "time", id: timeEntry.id }] });
  const editBilled = await mApi(`/billing/time/${timeEntry.id}`, "PATCH", { minutes: 30 });
  check(again.status === 409 && editBilled.status === 409, `billed work can't go on a second invoice or be edited (got ${again.status}, ${editBilled.status})`);

  const fwd = await json(bApi(`/invoices/${draft.id}`, "PATCH", { taxMode: "forward" }));
  const fwdInter = await json(bApi(`/invoices/${draft.id}`, "PATCH", { placeOfSupply: "07" }));
  check(
    fwd.cgst === 639_000 && fwd.sgst === 639_000 && fwd.total === 8_628_000 && fwdInter.igst === 1_278_000 && fwdInter.cgst === 0,
    "forward GST on the draft: 9% + 9% in state, 18% IGST out of state, receipt not taxed"
  );
  await bApi(`/invoices/${draft.id}`, "PATCH", { placeOfSupply: "27" });

  const fy = financialYear(new Date(), user.timezone ?? "Asia/Kolkata");
  const issued = await json(bApi(`/invoices/${draft.id}/issue`, "POST"));
  const patchIssued = await bApi(`/invoices/${draft.id}`, "PATCH", { notes: "x" });
  const delIssued = await bApi(`/invoices/${draft.id}`, "DELETE");
  check(
    issued.number === `TST/${fy}/001` && issued.status === "issued" && issued.snapshot.client.name === "Mehta Exports Pvt Ltd" &&
      patchIssued.status === 409 && delIssued.status === 409,
    `issue numbers the invoice (${issued.number}) and freezes it: edit and delete are 409`
  );

  const drafts = await Promise.all(
    Array.from({ length: 5 }, () => json(bApi("/invoices", "POST", { clientId: firmClient.id })))
  );
  await Promise.all(drafts.map((d) => bApi(`/invoices/${d.id}`, "PATCH", { lines: [{ description: "Consultation", rate: 5000 }] })));
  const issuedAll = await Promise.all(drafts.map((d) => json(bApi(`/invoices/${d.id}/issue`, "POST"))));
  const numbers = issuedAll.map((d) => d.number).sort();
  check(
    numbers.join(",") === [2, 3, 4, 5, 6].map((n) => `TST/${fy}/00${n}`).join(","),
    `5 invoices issued at once get consecutive numbers (${numbers.join(", ")})`
  );
  const nextFy = await json(bApi("/invoices", "POST", { clientId: firmClient.id }));
  await bApi(`/invoices/${nextFy.id}`, "PATCH", { issueDate: "2031-04-02", dueDate: "2031-04-20", lines: [{ description: "Opinion", rate: 1000 }] });
  const nextIssued = await json(bApi(`/invoices/${nextFy.id}/issue`, "POST"));
  check(nextIssued.number === "TST/2031-32/001", `each financial year has its own sequence (got ${nextIssued.number})`);

  const voided = await json(bApi(`/invoices/${drafts[0].id}/void`, "POST", { reason: "Raised in error" }));
  check(voided.status === "void" && voided.number === issuedAll[0].number && voided.balance === 0, "voiding keeps the number and clears the balance");

  // Payments: a retainer, a partial payment, then the retainer settles the rest.
  const retainerPay = await bApi("/payments", "POST", { clientId: firmClient.id, amount: 100000, date: "2026-12-01", method: "bank" }, cookie, { "Idempotency-Key": "ret-1" });
  const retainerAgain = await bApi("/payments", "POST", { clientId: firmClient.id, amount: 100000, date: "2026-12-01", method: "bank" }, cookie, { "Idempotency-Key": "ret-1" });
  const rp1 = await retainerPay.json();
  const rp2 = await retainerAgain.json();
  check(
    rp1.payment.id === rp2.payment.id && (await p.payment.count({ where: { firmId: user.firmId } })) === 1,
    "a retried payment with the same Idempotency-Key is recorded once"
  );
  const partial = await json(bApi("/payments", "POST", { invoiceId: draft.id, amount: 30000, date: "2026-12-10", method: "upi" }));
  check(partial.invoice.status === "partially_paid" && partial.invoice.amountPaid === 3_000_000, "a partial payment leaves the invoice partly paid");
  const settled = await json(bApi(`/invoices/${draft.id}/apply-retainer`, "POST", {}));
  check(
    settled.status === "paid" && settled.balance === 0 && settled.retainerAvailable === 10_000_000 - 5_628_000,
    `the retainer settles the balance and the rest stays as retainer (left ${settled.retainerAvailable})`
  );

  // Follow-ups: the scheduler only marks them ready; nothing is emailed without the lawyer.
  const unpaid = drafts[1];
  await markReadyFollowUps(new Date(Date.now() + 40 * 86_400_000));
  const fus = await p.invoiceFollowUp.findMany({ where: { invoiceId: unpaid.id } });
  const paidFus = await p.invoiceFollowUp.findMany({ where: { invoiceId: draft.id } });
  check(
    fus.length > 0 && fus.every((f) => f.status === "ready" && f.sentAt === null) && paidFus.every((f) => f.status === "skipped"),
    "due follow-ups wait as ready (none sent); a paid invoice's follow-ups are skipped"
  );
  const preview = await json(bApi(`/follow-ups/${fus[0].id}/send?dryRun=1`, "POST"));
  const stillReady = await p.invoiceFollowUp.findUnique({ where: { id: fus[0].id } });
  check(
    preview.sent === false && preview.email.to.join() === "accounts@mehta.example" && preview.email.subject.includes("TST/") &&
      stillReady?.status === "ready",
    "follow-up preview shows the email and sends nothing"
  );

  const summary = await receivablesSummary(user.firmId, "Asia/Kolkata", { firmId: user.firmId }, new Date(Date.now() + 40 * 86_400_000));
  check(
    summary.aging["1-30"] === 2_000_000n && summary.aging.current === 100_000n && summary.outstanding === 2_100_000n &&
      summary.attention.length === 4,
    `aging puts the 4 unpaid ₹5,000 invoices past due (outstanding ${summary.outstanding})`
  );

  const pdf = await bApi(`/invoices/${draft.id}/pdf`);
  const pdfBytes = Buffer.from(await pdf.arrayBuffer());
  check(pdf.headers.get("content-type") === "application/pdf" && pdfBytes.subarray(0, 4).toString() === "%PDF", "invoice PDF renders");

  // Another user sees none of it, and can't bill someone else's matter or client.
  const outsiderStatuses = [
    (await bApi(`/invoices/${draft.id}`, "GET", undefined, intruderCookie)).status,
    (await bApi(`/invoices/${unpaid.id}`, "PATCH", { notes: "x" }, intruderCookie)).status,
    (await bApi(`/invoices/${draft.id}/pdf`, "GET", undefined, intruderCookie)).status,
    (await bApi(`/invoices/${unpaid.id}/void`, "POST", {}, intruderCookie)).status,
    (await bApi("/payments", "POST", { invoiceId: unpaid.id, amount: 1, date: "2026-12-10" }, intruderCookie)).status,
    (await bApi("/invoices", "POST", { spaceId: created.id, sources: "all" }, intruderCookie)).status,
    (await bApi("/invoices", "POST", { clientId: firmClient.id }, intruderCookie)).status,
    (await bApi(`/follow-ups/${fus[0].id}/send`, "POST", undefined, intruderCookie)).status,
    (await bApi(`/clients/${firmClient.id}`, "GET", undefined, intruderCookie)).status,
    (await mApi("/billing", "GET", undefined, intruderCookie)).status,
  ];
  const intruderProfile = await json(bApi("/profile", "GET", undefined, intruderCookie));
  const intruderInvoices = await json(bApi("/invoices", "GET", undefined, intruderCookie));
  check(
    outsiderStatuses.every((s) => s === 404) && intruderProfile.firmName === null && intruderInvoices.invoices.length === 0,
    `billing of another user is 404 and never listed (got ${outsiderStatuses.join(",")})`
  );

  // Razorpay webhook: signature required; a replay records nothing new.
  const hookSecret = "whsec_check";
  await bApi("/profile", "PUT", { razorpayKeyId: "rzp_test_check", razorpayKeySecret: "secret", razorpayWebhookSecret: hookSecret });
  const event = JSON.stringify({
    event: "payment_link.paid",
    payload: { payment_link: { entity: { reference_id: unpaid.id } }, payment: { entity: { id: "pay_check_1", amount: 500_000, created_at: 1_765_000_000 } } },
  });
  const hook = (sig: string) =>
    fetch(`${API}/api/webhooks/razorpay/${user.firmId}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Razorpay-Signature": sig }, body: event });
  const goodSig = createHmac("sha256", hookSecret).update(event).digest("hex");
  const bad = await hook("0".repeat(64));
  const ok1 = await json(hook(goodSig));
  const ok2 = await json(hook(goodSig));
  const paidByHook = await p.invoice.findUnique({ where: { id: unpaid.id } });
  check(
    bad.status === 400 && ok1.recorded === true && ok2.duplicate === true &&
      (await p.payment.count({ where: { externalId: "pay_check_1" } })) === 1 && paidByHook?.status === "paid",
    "Razorpay webhook: bad signature 400, payment recorded once, invoice paid"
  );

  // Deleting the document drops open fee suggestions and unlinks confirmed ones.
  await mApi(`/documents/${letterDoc.id}`, "DELETE");
  const retAfter = await p.feeItem.findUnique({ where: { id: retainerFee.id } });
  const hearingFee = await p.feeItem.findUnique({ where: { id: perHearing.id } });
  const courtAfter = await p.expense.findUnique({ where: { id: court.id } });
  check(
    retAfter === null && hearingFee?.status === "active" && hearingFee.sourceQuote === null && courtAfter?.sourceQuote === null,
    "deleting the document removes its fee suggestions and clears quotes on confirmed ones"
  );

  // Issued invoices are records: deleting the client keeps them with their details.
  await cApi(`/${firmClient.id}`, "DELETE");
  const kept = await p.invoice.findUnique({ where: { id: draft.id } });
  check(
    kept !== null && kept.clientId === null && (kept.snapshot as { client: { name: string } }).client.name === "Mehta Exports Pvt Ltd",
    "deleting a client keeps its issued invoices and their frozen details"
  );

  // 13. Teams: invitations, roles, restricted matters, removing people.
  const tApi = (path: string, method = "GET", body?: unknown, as = cookie) =>
    fetch(`${API}/api${path}`, {
      method,
      headers: { ...(as ? { cookie: as } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const teamUsers: string[] = [];
  /** Invite someone to the admin's firm with `role` and accept as a new account; returns their cookie and id. */
  const join = async (role: string) => {
    const email = `${role}-${Date.now()}@test.invalid`;
    const inv = await json(tApi("/team/invitations", "POST", { email, role }));
    const token = String(inv.inviteUrl).split("/invite/")[1];
    const accepted = await tApi(`/invitations/${token}/accept`, "POST", { name: `The ${role}`, password: "correct horse battery" }, "");
    const set = accepted.headers.get("set-cookie") ?? "";
    const who = await p.user.findUniqueOrThrow({ where: { email } });
    teamUsers.push(who.id);
    return { token, status: accepted.status, cookie: set.split(";")[0], id: who.id };
  };

  const info = await json(tApi(`/invitations/${(await json(tApi("/team/invitations", "POST", { email: `peek-${Date.now()}@test.invalid`, role: "lawyer" }))).inviteUrl.split("/invite/")[1]}`, "GET", undefined, ""));
  const lawyer = await join("lawyer");
  const lawyerSpaces = await json(tApi("/spaces", "GET", undefined, lawyer.cookie));
  const lawyerClients = await json(tApi("/clients", "GET", undefined, lawyer.cookie));
  const adminClients = await json(tApi("/clients"));
  check(
    info.firm.id === user.firmId && info.role === "lawyer" && lawyer.status === 201 && !!lawyer.cookie &&
      lawyerSpaces.some((x: { id: string }) => x.id === created.id) && lawyerClients.clients.length > 0 &&
      JSON.stringify(lawyerClients.clients.map((x: { id: string }) => x.id)) === JSON.stringify(adminClients.clients.map((x: { id: string }) => x.id)),
    "an invited lawyer joins the firm and sees its matters and clients"
  );
  const reused = await tApi(`/invitations/${lawyer.token}/accept`, "POST", { password: "another password" }, "");
  const expiring = await json(tApi("/team/invitations", "POST", { email: `late-${Date.now()}@test.invalid`, role: "staff" }));
  await p.invitation.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const revoking = await json(tApi("/team/invitations", "POST", { email: `gone-${Date.now()}@test.invalid`, role: "staff" }));
  await tApi(`/team/invitations/${revoking.id}`, "DELETE");
  const lawyerInvites = await tApi("/team/invitations", "POST", { email: "x@test.invalid", role: "admin" }, lawyer.cookie);
  check(
    reused.status === 404 &&
      (await tApi(`/invitations/${expiring.inviteUrl.split("/invite/")[1]}`, "GET", undefined, "")).status === 404 &&
      (await tApi(`/invitations/${revoking.inviteUrl.split("/invite/")[1]}`, "GET", undefined, "")).status === 404 &&
      lawyerInvites.status === 403,
    "invitations work once, expire, can be withdrawn, and only admins send them"
  );

  const staff = await join("staff");
  const accounts = await join("accounts");
  const staffTime = await mApi("/billing/time", "POST", { minutes: 30, description: "Filed vakalatnama", rate: 0 }, staff.cookie);
  const staffBilling = await json(mApi("/billing", "GET", undefined, staff.cookie));
  check(
    (await tApi("/billing/invoices", "GET", undefined, staff.cookie)).status === 403 &&
      (await mApi("/billing/fees", "POST", { label: "x", kind: "fixed", amount: 1 }, staff.cookie)).status === 403 &&
      staffTime.status === 201 && staffBilling.limited === true && staffBilling.time.length === 1 && staffBilling.invoices.length === 0,
    "staff can log their own time but see no fees or invoices (403 on billing)"
  );
  check(
    (await mApi("/chat", "GET", undefined, accounts.cookie)).status === 403 &&
      (await mApi("/documents", "GET", undefined, accounts.cookie)).status === 403 &&
      (await tApi("/spaces", "POST", { name: "x" }, accounts.cookie)).status === 403 &&
      (await mApi("/matter", "GET", undefined, accounts.cookie)).status === 200 &&
      (await tApi("/billing/invoices", "GET", undefined, accounts.cookie)).status === 200,
    "accounts sees matters and billing, not documents or chat, and can't open matters"
  );

  await p.chatMessage.create({ data: { role: "user", content: "admin's private question", spaceId: created.id, userId: user.id } });
  const lawyerChat = await json(mApi("/chat", "GET", undefined, lawyer.cookie));
  check(Array.isArray(lawyerChat) && lawyerChat.length === 0, "each person has their own chat thread in a matter");

  const restrictedBy = await mApi("/access", "PUT", { restricted: true, memberIds: [staff.id] }, staff.cookie);
  const restricted = await json(mApi("/access", "PUT", { restricted: true, memberIds: [staff.id] }));
  const lawyerAfter = await json(tApi("/spaces", "GET", undefined, lawyer.cookie));
  check(
    restrictedBy.status === 403 && restricted.restricted === true &&
      (await mApi("/matter", "GET", undefined, lawyer.cookie)).status === 404 &&
      !lawyerAfter.some((x: { id: string }) => x.id === created.id) &&
      (await mApi("/matter", "GET", undefined, staff.cookie)).status === 200 &&
      (await mApi("/matter")).status === 200 &&
      (await tApi("/billing/invoices", "POST", { spaceId: created.id }, lawyer.cookie)).status === 404,
    "a restricted matter is 404 to a lawyer not on it, visible to its member and to admins"
  );
  await mApi("/access", "PUT", { restricted: false, memberIds: [] });

  const strangerAssign = await mApi("/reminders", "POST", { title: "x", dueAt: new Date(Date.now() + 86_400_000).toISOString(), assigneeId: intruder.id });
  const forLawyer = await json(mApi("/reminders", "POST", { title: "Draft reply", kind: "deadline", dueAt: new Date(Date.now() + 86_400_000).toISOString(), assigneeId: lawyer.id }));
  const removed = await tApi(`/team/members/${lawyer.id}`, "DELETE");
  const reassigned = await p.reminder.findUnique({ where: { id: forLawyer.id } });
  const afterRemoval = await tApi("/spaces", "GET", undefined, lawyer.cookie);
  check(
    strangerAssign.status === 404 && forLawyer.assigneeId === lawyer.id && removed.status === 200 &&
      reassigned?.assigneeId === user.id && afterRemoval.status === 403 &&
      (await p.space.findUnique({ where: { id: created.id } })) !== null,
    "removing a member keeps the work, reassigns their reminders, and locks them out at once"
  );
  const demoteSelf = await tApi(`/team/members/${user.id}`, "PATCH", { role: "lawyer" });
  const leaveSelf = await tApi(`/team/members/${user.id}`, "DELETE");
  const promote = await tApi(`/team/members/${accounts.id}`, "PATCH", { role: "admin" });
  const teamNow = await json(tApi("/team"));
  check(
    demoteSelf.status === 409 && leaveSelf.status === 409 && promote.status === 200 &&
      teamNow.members.find((m: { id: string }) => m.id === accounts.id)?.role === "admin",
    "the last admin can't step down or leave; admins can promote"
  );
  check(
    (await p.invoiceCounter.count({ where: { firmId: user.firmId } })) >= 1 &&
      (await p.invoiceCounter.count({ where: { firmId: intruder.firmId } })) === 0,
    "invoice numbering is per firm"
  );
  for (const id of teamUsers) await p.user.delete({ where: { id } });

  // 14. Sign in with Google: token verification with a local key, and account linking.
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const localKeys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] });
  const savedClientId = process.env.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_ID = "check-client.apps.googleusercontent.com";
  const idToken = (claims: Record<string, unknown>, aud = process.env.GOOGLE_CLIENT_ID!, iss = "https://accounts.google.com") =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(iss).setAudience(aud).setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const good = await verifyGoogleIdToken(await idToken({ sub: "g-1", email: "Someone@Example.test", email_verified: true }), localKeys);
  const rejects = async (t: Promise<string>) => verifyGoogleIdToken(await t, localKeys).then(() => false, () => true);
  check(
    good.sub === "g-1" && good.email === "someone@example.test" && good.email_verified &&
      (await rejects(idToken({ sub: "g-1", email: "a@b.test" }, "someone-else"))) &&
      (await rejects(idToken({ sub: "g-1", email: "a@b.test" }, undefined, "https://evil.test"))),
    "Google ID tokens: signature, audience and issuer are checked"
  );
  process.env.GOOGLE_CLIENT_ID = savedClientId;

  const gSub = `g-${Date.now()}-a`;
  const linked = await signInWithGoogle({ sub: gSub, email: user.email, email_verified: true });
  const relinked = await signInWithGoogle({ sub: gSub, email: "changed@example.test", email_verified: true });
  const unverified = await signInWithGoogle({ sub: `g-${Date.now()}-b`, email: user.email, email_verified: false }).then(() => false, () => true);
  const freshEmail = `google-new-${Date.now()}@test.invalid`;
  const fresh = await signInWithGoogle({ sub: `g-${Date.now()}-c`, email: freshEmail, email_verified: true, name: "New Advocate" });
  const freshUser = await p.user.findUniqueOrThrow({ where: { id: fresh.id }, include: { memberships: true } });
  check(
    linked.id === user.id && !linked.created && relinked.id === user.id && unverified &&
      fresh.created && freshUser.passwordHash === null && freshUser.memberships.length === 1 && freshUser.memberships[0].role === "admin",
    "Google: a verified email links to the existing account, the link holds by Google id, unverified is refused, a new email gets its own firm"
  );
  const gInviteEmail = `google-invited-${Date.now()}@test.invalid`;
  const gInvite = await json(tApi("/team/invitations", "POST", { email: gInviteEmail, role: "staff" }));
  const gToken = gInvite.inviteUrl.split("/invite/")[1];
  const wrongAccount = await signInWithGoogle({ sub: `g-${Date.now()}-d`, email: "other@test.invalid", email_verified: true }, gToken).then(() => false, () => true);
  const invited = await signInWithGoogle({ sub: `g-${Date.now()}-e`, email: gInviteEmail, email_verified: true }, gToken);
  const invitedM = await p.membership.findMany({ where: { userId: invited.id } });
  const forged = await tApi("/auth/google/token", "POST", { idToken: await idToken({ sub: "x", email: "x@test.invalid", email_verified: true }) }, "");
  const pwOnGoogle = await tApi("/auth/login", "POST", { email: freshEmail, password: "anything" }, "");
  check(
    wrongAccount && invitedM.length === 1 && invitedM[0].firmId === user.firmId && invitedM[0].role === "staff" &&
      forged.status === 401 && pwOnGoogle.status === 401,
    "Google: an invitation joins that firm (right account only); a forged token is 401; password login on a Google-only account is refused"
  );
  await p.authIdentity.deleteMany({ where: { userId: user.id } });
  await dropUser(fresh.id);
  await p.user.delete({ where: { id: invited.id } });

  // 15. Daily diary: quick-capture parsing, one-tap outcomes, notes, Mine/Firm, PDF, brief.
  const M = [
    { id: "a", name: "Mehta v. Rao", matterNumber: "VBX-12", caseNumber: "CS 123/2025", clientName: "Anil Mehta", parties: ["Suresh Rao"] },
    { id: "b", name: "Sharma Builders arbitration", matterNumber: null, caseNumber: "ARB 4/2026", clientName: "Sharma Builders Pvt Ltd", parties: [] },
  ];
  const pc = (t: string) => parseCapture(t, "2026-12-13", M); // a Sunday
  const c1 = pc("Mehta adjourned to 15 Jan for arguments");
  const c2 = pc("Mehtaa next date 15/01/27 at 10.30");
  const c3 = pc("CS 123/2025 stood over to 3rd February");
  const c4 = pc("sharma not reached, next date in 2 weeks");
  const c5 = pc("remind me to file reply next Monday at 4 pm");
  const c6 = pc("Bought stationery");
  const c7 = pc("Rao listed on Jan 20th, 2027 at 11");
  check(
    c1.intent === "adjournment" && c1.date === "2027-01-15" && c1.purpose === "arguments" && c1.matches[0]?.id === "a" &&
      c2.date === "2027-01-15" && c2.time === "10:30" && c2.matches[0]?.id === "a" &&
      c3.date === "2027-02-03" && c3.matches[0]?.id === "a" && c3.matches[0].score === 1 &&
      c4.outcome === "not_reached" && c4.date === "2026-12-27" && c4.matches[0]?.id === "b" &&
      c5.intent === "reminder" && c5.date === "2026-12-14" && c5.time === "16:00" &&
      c6.intent === "note" && c6.matches.length === 0 &&
      c7.date === "2027-01-20" && c7.time === "11:00" && pc("Kulkarni disposed").intent === "outcome",
    "quick capture: Indian dates, relative dates, court-hours times, typos, case numbers, intents"
  );

  const tz = "Asia/Kolkata";
  const today = todayIn(tz);
  const next = addDays(today, 14);
  const dSpace = await p.space.create({
    data: { name: "Zephyrine v. Quorax", firmId: user.firmId, userId: user.id, caseNumber: "CS 77/2026", court: "Bombay High Court" },
  });
  const dApi = (path: string, method = "GET", body?: unknown, as = cookie) => tApi(`/diary${path}`, method, body, as);
  const todays = await json(mApi("/reminders", "POST", { title: "Hearing", kind: "hearing", dueAt: zonedTime(today, 11, 0, tz).toISOString(), alertOffsets: [60] }, cookie, dSpace.id));
  const dPreview = await json(dApi("/parse", "POST", { text: "Zephyrin adjourned to 15 Jan for arguments" }));
  const board = await json(dApi(`?date=${today}`));
  check(
    dPreview.intent === "adjournment" && dPreview.matches[0]?.id === dSpace.id && dPreview.matches[0]?.hearing?.id === todays.id &&
      board.courts.some((g: { court: string; hearings: { id: string }[] }) => g.court === "Bombay High Court" && g.hearings.some((x) => x.id === todays.id)),
    "the diary shows today's hearing under its court, and a typed line finds the matter and that hearing"
  );

  const colleague = await join("lawyer");
  const adjourned = await dApi(`/hearings/${todays.id}/outcome`, "POST", { outcome: "adjourned", nextDate: next, note: "for arguments" });
  const adjournedBody = await adjourned.json();
  const dAgain = await dApi(`/hearings/${todays.id}/outcome`, "POST", { outcome: "adjourned", nextDate: next });
  const nextHearing = await p.reminder.findUniqueOrThrow({ where: { id: adjournedBody.next.id }, include: { alerts: true } });
  const sbDiary = await json(mApi("/billing", "GET", undefined, cookie, dSpace.id));
  const nextBoard = await json(dApi(`?date=${next}`));
  const nextCard = nextBoard.courts[0]?.hearings[0];
  check(
    adjourned.status === 201 && adjournedBody.hearing.status === "done" && adjournedBody.hearing.outcome === "adjourned" &&
      dAgain.status === 409 && nextHearing.kind === "hearing" && nextHearing.status === "open" &&
      nextHearing.alertOffsets.join() === "60" && nextHearing.alerts.length === 1 && nextHearing.assigneeId === user.id &&
      new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(nextHearing.dueAt) === "11:00" &&
      (sbDiary.unbilled as { sourceId: string }[]).some((u) => u.sourceId === todays.id) &&
      nextCard?.id === nextHearing.id && /Adjourned/.test(nextCard?.lastTime?.text ?? ""),
    "adjourned in one tap: hearing done (ready to bill), next hearing at the same time with the same alerts, 'last time' on the next date"
  );

  const mine = await json(dApi(`?date=${next}&scope=mine`, "GET", undefined, colleague.cookie));
  const firmWide = await json(dApi(`?date=${next}&scope=firm`, "GET", undefined, colleague.cookie));
  check(mine.hearingCount === 0 && firmWide.hearingCount === 1, "Mine shows only hearings assigned to me; Firm shows everyone's");

  const privateNote = await json(dApi("/notes", "POST", { date: today, text: "Call Anil about the fee" }));
  const matterNote = await json(dApi("/notes", "POST", { date: today, text: "Bring original agreement", spaceId: dSpace.id }));
  const theirNote = await json(dApi("/notes", "POST", { date: today, text: "Typed by the colleague", spaceId: dSpace.id }, colleague.cookie));
  const colleagueDay = await json(dApi(`?date=${today}`, "GET", undefined, colleague.cookie));
  const ids = (colleagueDay.notes as { id: string }[]).map((n) => n.id);
  const editOthers = await dApi(`/notes/${matterNote.id}`, "PATCH", { text: "x" }, colleague.cookie);
  const readPrivate = await dApi(`/notes/${privateNote.id}`, "PATCH", { text: "x" }, colleague.cookie);
  const adminDeletes = await dApi(`/notes/${theirNote.id}`, "DELETE");
  check(
    !ids.includes(privateNote.id) && ids.includes(matterNote.id) && editOthers.status === 403 && readPrivate.status === 404 &&
      adminDeletes.status === 204,
    "notes without a matter are private; only the author edits; an admin can delete"
  );

  const captured = await json(dApi("/capture", "POST", { text: "File rejoinder", intent: "reminder", date: next, spaceId: dSpace.id }));
  const recapture = await json(dApi("/capture", "POST", { text: "Zephyrine adjourned", intent: "adjournment", date: next, spaceId: dSpace.id }));
  check(
    recapture.next?.id === nextHearing.id &&
      (await p.reminder.count({ where: { spaceId: dSpace.id, kind: "hearing", status: "open" } })) === 1,
    "an adjournment to a date that already has a hearing keeps one hearing"
  );
  const dPdf = await dApi(`/${today}/pdf`);
  const pdfHead = Buffer.from(await dPdf.arrayBuffer()).subarray(0, 4).toString();
  check(
    captured.reminder?.kind === "deadline" && captured.reminder.allDay === true &&
      dPdf.status === 200 && dPdf.headers.get("content-type") === "application/pdf" && pdfHead === "%PDF",
    "a confirmed capture becomes a reminder; the day prints as a PDF"
  );

  const strangerDay = await json(dApi(`?date=${next}`, "GET", undefined, intruderCookie));
  const strangerParse = await json(dApi("/parse", "POST", { text: "Zephyrine adjourned to tomorrow" }, intruderCookie));
  const strangerStatuses = [
    (await dApi(`/hearings/${nextHearing.id}/outcome`, "POST", { outcome: "heard" }, intruderCookie)).status,
    (await dApi("/notes", "POST", { text: "x", spaceId: dSpace.id }, intruderCookie)).status,
    (await dApi(`/notes/${matterNote.id}`, "DELETE", undefined, intruderCookie)).status,
    (await dApi("/capture", "POST", { text: "x", intent: "note", spaceId: dSpace.id }, intruderCookie)).status,
  ];
  check(
    strangerDay.hearingCount === 0 && strangerParse.matches.length === 0 && strangerStatuses.every((x) => x === 404),
    `another firm sees none of the diary and gets 404 on it (got ${strangerStatuses.join(",")})`
  );

  const calFrom = addDays(today, -1);
  const calTo = addDays(next, 1);
  const cal = await json(dApi(`/calendar?from=${calFrom}&to=${calTo}`));
  const strangerCal = await json(dApi(`/calendar?from=${calFrom}&to=${calTo}`, "GET", undefined, intruderCookie));
  const tooLong = await dApi(`/calendar?from=${today}&to=${addDays(today, 70)}`);
  const backwards = await dApi(`/calendar?from=${next}&to=${today}`);
  type CalDay = { hearings: { id: string; space: { court: string | null } }[]; due: number };
  const calDays = cal.days as Record<string, CalDay>;
  check(
    calDays[today]?.hearings.some((x) => x.id === todays.id) &&
      calDays[next]?.hearings.some((x) => x.id === nextHearing.id && x.space.court === "Bombay High Court") &&
      calDays[next].due >= 1 &&
      Object.keys(strangerCal.days).length === 0 && tooLong.status === 400 && backwards.status === 400,
    "the diary calendar shows each day's hearings with their court; another firm sees an empty calendar; bad ranges are 400"
  );

  const savedProvider = process.env.EMAIL_PROVIDER;
  process.env.EMAIL_PROVIDER = "console";
  await p.reminder.create({ data: { spaceId: dSpace.id, title: "Hearing", kind: "hearing", dueAt: zonedTime(today, 15, 0, tz), assigneeId: user.id } });
  await p.user.update({ where: { id: user.id }, data: { morningBrief: true, lastBriefOn: null } });
  const at730 = zonedTime(today, 7, 30, tz);
  const at630 = zonedTime(today, 6, 30, tz);
  const early = await runMorningBriefs(at630, [user.id]);
  const first = await runMorningBriefs(at730, [user.id]);
  const second = await runMorningBriefs(at730, [user.id]);
  process.env.EMAIL_PROVIDER = savedProvider;
  check(early === 0 && first === 1 && second === 0, "the morning brief goes once, at 7:00 in the user's zone");
  await p.user.deleteMany({ where: { id: { in: teamUsers.splice(0) } } });

  // 16. Serverless readiness: scheduled work over HTTP, bounded document retries, storage.
  const savedSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "check-cron-secret";
  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const tick = (auth?: string) => fetch(`http://localhost:${port}/api/cron/tick`, { headers: auth ? { authorization: auth } : {} });
  const noAuth = await tick();
  const wrongAuth = await tick("Bearer nope");
  const goodTick = await tick("Bearer check-cron-secret");
  const tickBody = await goodTick.json();
  delete process.env.CRON_SECRET;
  const noSecret = await tick("Bearer check-cron-secret");
  server.close();
  process.env.CRON_SECRET = savedSecret;
  check(
    noAuth.status === 401 && wrongAuth.status === 401 && goodTick.status === 200 && "alerts" in tickBody && noSecret.status === 404,
    "/api/cron/tick runs the scheduled work only with the secret, and doesn't exist without one"
  );

  // A run cut off 12 minutes ago is retried once; one older than an hour is given up.
  // (attemptedAt is 9 minutes ago against a clock 3 minutes ahead, so the running API's own
  // scheduler doesn't take it first. No stored file, so the retry fails fast without paid calls.)
  const ahead = new Date(Date.now() + 3 * 60_000);
  const stuck = await p.document.create({
    data: { name: "Stuck.pdf", filePath: "spaces/none/stuck.pdf", spaceId: created.id, parseStatus: "parsing", contentHash: "stuck-1",
      createdAt: new Date(Date.now() - 15 * 60_000), attemptedAt: new Date(Date.now() - 9 * 60_000) },
  });
  const ancient = await p.document.create({
    data: { name: "Ancient.pdf", filePath: "spaces/none/ancient.pdf", spaceId: created.id, parseStatus: "pending", contentHash: "ancient-1",
      createdAt: new Date(Date.now() - 2 * 3600_000) },
  });
  const claimed = await retryPendingDocuments({ now: ahead });
  const again2 = await retryPendingDocuments({ now: ahead });
  let stuckAfter = await p.document.findUniqueOrThrow({ where: { id: stuck.id } });
  for (let i = 0; i < 20 && stuckAfter.parseStatus !== "failed"; i++) {
    await new Promise((r) => setTimeout(r, 100));
    stuckAfter = await p.document.findUniqueOrThrow({ where: { id: stuck.id } });
  }
  const ancientAfter = await p.document.findUniqueOrThrow({ where: { id: ancient.id } });
  check(
    claimed >= 1 && again2 === 0 && stuckAfter.parseStatus === "failed" && /not found/.test(stuckAfter.parseError ?? "") &&
      ancientAfter.parseStatus === "failed" && /timed out/.test(ancientAfter.parseError ?? ""),
    "documents cut off mid-processing are retried once per stale run, and given up after an hour"
  );
  await p.document.deleteMany({ where: { id: { in: [stuck.id, ancient.id] } } });

  const key = newKey(created.id, "Round trip.pdf");
  await putFile(key, Buffer.from("%PDF-1.4 round trip"));
  const roundTrip = (await readStored(key))?.toString();
  await deleteFiles([key]);
  const afterDelete = await readStored(key);
  await putFile(newKey(created.id, "b.pdf"), Buffer.from("%PDF-1.4"));
  await deleteSpaceFiles(created.id);
  check(
    key.startsWith(`spaces/${created.id}/`) && roundTrip === "%PDF-1.4 round trip" && afterDelete === null &&
      !existsSync(path.resolve(process.cwd(), "uploads", "spaces", created.id)),
    "stored files round-trip, and deleting a document or a matter removes them"
  );
  const foreignBlob = await mApi("/documents", "POST", { blobPath: `spaces/${intruderSpace.id}/x.pdf`, name: "x.pdf" });
  const tokenDirect = await mApi("/documents/upload-token", "POST", { type: "blob.generate-client-token", payload: { pathname: `spaces/${created.id}/x.pdf` } });
  check(
    foreignBlob.status === 404 && tokenDirect.status === 400,
    "a registered upload must come from this matter's own folder; client upload tokens only exist in Blob mode"
  );

  // Hybrid parsing: digital pages come from the PDF's text layer (no LlamaParse); an image-only
  // page needs OCR, and with OCR off a scan-only PDF fails with a clear message.
  const makePdf = (build: (d: InstanceType<typeof PDFDocument>) => void) =>
    new Promise<Buffer>((resolve) => {
      const d = new PDFDocument({ size: "A4" });
      const parts: Buffer[] = [];
      d.on("data", (b: Buffer) => parts.push(b));
      d.on("end", () => resolve(Buffer.concat(parts)));
      build(d);
      d.end();
    });
  const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
  const digital = await makePdf((d) => {
    d.text("The rent is Rs. 25,000 per month, payable before the 5th.");
    d.addPage();
    d.text("The licence period is eleven months from 1 January 2027.");
  });
  const scanned = await makePdf((d) => d.image(dot, 0, 0, { width: 595, height: 842 }));
  const parsedDigital = await parsePdfWithReport(digital, "digital.pdf", "local");
  let scanError = "";
  try {
    await parsePdfWithReport(scanned, "scan.pdf", "local");
  } catch (e) {
    scanError = e instanceof Error ? e.message : String(e);
  }
  check(
    parsedDigital.report.textPages === 2 &&
      parsedDigital.report.ocrPages.length === 0 &&
      /<!-- page: 2 -->[\s\S]*eleven months/.test(parsedDigital.markdown) &&
      parsedDigital.markdown.includes("Rs. 25,000") &&
      scanError.includes("scanned"),
    "digital PDFs are read from their text layer with page markers; a scan-only PDF needs OCR and says so when it's off"
  );

  // WhatsApp client update: drafted from matter details and the recorded outcome (never document
  // text), with the client's number in wa.me form; another firm gets 404.
  const waClient = await p.client.create({ data: { firmId: user.firmId, name: "Zephyrine Ltd", phone: "098200 12345" } });
  await p.space.update({ where: { id: dSpace.id }, data: { clientId: waClient.id } });
  const wa = await json(mApi(`/matter/hearings/${todays.id}/client-update`, "GET", undefined, cookie, dSpace.id));
  const waOpen = await json(mApi(`/matter/hearings/${nextHearing.id}/client-update`, "GET", undefined, cookie, dSpace.id));
  const waStranger = await mApi(`/matter/hearings/${todays.id}/client-update`, "GET", undefined, intruderCookie, dSpace.id);
  const waForeign = await mApi(`/matter/hearings/${todays.id}/client-update`, "GET", undefined, cookie, created.id);
  check(
    wa.phone === "919820012345" && wa.clientName === "Zephyrine Ltd" && /Dear Zephyrine Ltd/.test(wa.text) &&
      /CS 77\/2026/.test(wa.text) && /Adjourned/.test(wa.text) && /Next date:/.test(wa.text) &&
      /is listed on/.test(waOpen.text) && waStranger.status === 404 && waForeign.status === 404,
    "the client update names the matter, the outcome and the next date, with a wa.me number; other matters and firms get 404"
  );

  // List of Dates: hearings (with outcome) and dated matter notes in order, and a PDF.
  const filed = await json(dApi("/notes", "POST", { date: addDays(today, -30), text: "Plaint filed", spaceId: dSpace.id }));
  const lod = await json(mApi("/matter/list-of-dates", "GET", undefined, cookie, dSpace.id));
  const lodRows = lod.rows as { id: string; date: string; event: string; kind: string }[];
  const lodPdf = await mApi("/matter/list-of-dates.pdf", "GET", undefined, cookie, dSpace.id);
  const lodHead = Buffer.from(await lodPdf.arrayBuffer()).subarray(0, 4).toString();
  check(
    lodRows[0]?.id === filed.id && lodRows.some((r) => r.id === todays.id && /Adjourned/.test(r.event)) &&
      lodRows.some((r) => r.id === nextHearing.id) && lodRows.every((r, i) => i === 0 || lodRows[i - 1]!.date <= r.date) &&
      lodPdf.status === 200 && lodPdf.headers.get("content-type") === "application/pdf" && lodHead === "%PDF" &&
      (await mApi("/matter/list-of-dates", "GET", undefined, intruderCookie, dSpace.id)).status === 404,
    "the list of dates runs oldest first with hearing outcomes and added events, prints as a PDF, and is private"
  );

  // Paper book: index page(s), then every page of the chosen documents in order, numbered from `start`.
  const pageCount = async (b: Buffer | Uint8Array) => (await PDFLib.load(b)).getPageCount();
  const bookDocs = [];
  for (const [n, pages] of [["Petition.pdf", 2], ["Agreement.pdf", 3]] as const) {
    const bytes = await makePdf((d) => {
      for (let i = 0; i < pages; i++) (i ? d.addPage() : d).text(`${n} page ${i + 1}`);
    });
    const key = newKey(dSpace.id, n);
    await putFile(key, bytes);
    bookDocs.push(await p.document.create({ data: { name: n, filePath: key, textContent: "", spaceId: dSpace.id, parseStatus: "done", contentHash: `book-${n}-${Date.now()}` } }));
  }
  const bookUrl = (items: unknown, extra = "") => `/documents/paper-book.pdf?items=${encodeURIComponent(JSON.stringify(items))}${extra}`;
  const book = await mApi(bookUrl([{ id: bookDocs[0]!.id, label: "" }, { id: bookDocs[1]!.id, label: "Annexure P-1" }], "&start=5&title=Appeal"), "GET", undefined, cookie, dSpace.id);
  const bookBytes = Buffer.from(await book.arrayBuffer());
  const bookParsed = book.status === 200 ? await parsePdfWithReport(bookBytes, "book.pdf", "local") : null;
  const bookPages = book.status === 200 ? await pageCount(bookBytes) : 0;
  const badItems = await mApi(bookUrl([]), "GET", undefined, cookie, dSpace.id);
  const foreignDoc = await mApi(bookUrl([{ id: bookDocs[0]!.id }]), "GET", undefined, cookie, created.id);
  const strangerBook = await mApi(bookUrl([{ id: bookDocs[0]!.id }]), "GET", undefined, intruderCookie, dSpace.id);
  const md = bookParsed?.markdown ?? "";
  check(
    book.status === 200 && book.headers.get("content-type") === "application/pdf" && bookPages === 6 &&
      /APPEAL/i.test(md) && /Annexure P-1/.test(md) && /Petition\.pdf page 1/.test(md) && /Agreement\.pdf page 3/.test(md) &&
      md.indexOf("Petition.pdf page 1") < md.indexOf("Agreement.pdf page 1") &&
      /\b9\b/.test(md.slice(md.lastIndexOf("Agreement.pdf page 3"))) &&
      badItems.status === 400 && foreignDoc.status === 404 && strangerBook.status === 404,
    `the paper book has an index, then the documents in order, numbered from the start page (got ${bookPages} pages); bad lists get 400, others' documents 404`
  );
  await deleteFiles(bookDocs.map((d) => d.filePath));

  // Mobile: signup hands back a Bearer token; uploads ask for a target (multipart here, no Blob).
  const mobileEmail = `mobile-${Date.now()}@test.invalid`;
  const mobileSignup = await fetch(`${API}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: mobileEmail, password: "correct-horse-battery", name: "Mobile", client: "mobile" }),
  });
  const mobileUser = (await mobileSignup.json()) as { id: string; token?: string };
  const mobileMe = mobileUser.token
    ? await fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${mobileUser.token}` } }).then((r) => r.json())
    : null;
  const uploadTarget = await (await mApi("/documents/upload-url", "POST", { name: "brief.pdf" })).json();
  check(
    mobileSignup.status === 200 && mobileMe?.email === mobileEmail && uploadTarget.mode === "direct",
    "mobile signup returns a Bearer token that works, and upload targets fall back to multipart without Blob"
  );

  // Gmail sending: tokens are stored encrypted (tamper-evident), connecting needs a session, and
  // disconnecting deletes the stored token.
  const sealed = encryptSecret("1//refresh-token");
  const raw = Buffer.from(sealed, "base64");
  raw[raw.length - 1] ^= 1;
  const tampered = raw.toString("base64");
  let tamperRejected = false;
  try {
    decryptSecret(tampered);
  } catch {
    tamperRejected = true;
  }
  const bearer = { Authorization: `Bearer ${mobileUser.token}` };
  const startAnon = await fetch(`${API}/api/auth/google/gmail/start`, { redirect: "manual" });
  const startSigned = await fetch(`${API}/api/auth/google/gmail/start?next=/dashboard`, { headers: bearer, redirect: "manual" });
  const where = startSigned.headers.get("location") ?? "";
  if (mobileUser.id) await p.gmailSender.create({ data: { userId: mobileUser.id, email: mobileEmail, refreshTokenEnc: sealed } });
  const meWithGmail = await fetch(`${API}/api/auth/me`, { headers: bearer }).then((r) => r.json());
  const disconnect = await fetch(`${API}/api/auth/google/gmail`, { method: "DELETE", headers: bearer });
  const leftover = mobileUser.id ? await p.gmailSender.count({ where: { userId: mobileUser.id } }) : 1;
  check(
    decryptSecret(sealed) === "1//refresh-token" &&
      !sealed.includes("refresh-token") &&
      tamperRejected &&
      mobileMe?.gmailSender === null &&
      startAnon.status === 401 &&
      startSigned.status === 302 &&
      ((where.startsWith("https://accounts.google.com/") && where.includes("gmail.send") && where.includes("access_type=offline")) || where.includes("gmail_error=")) &&
      meWithGmail.gmailSender === mobileEmail &&
      disconnect.status === 200 &&
      leftover === 0,
    "Gmail tokens are encrypted and tamper-evident; connecting needs a session and asks for gmail.send offline; disconnect deletes the token"
  );
  // The mobile Gmail-connect ticket is never a session, and a session is never a ticket.
  const ticket = await signGmailTicket(mobileUser.id);
  const ticketAsSession = await fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${ticket}` } });
  const badTicket = await fetch(`${API}/api/auth/google/gmail/app-start?ticket=${encodeURIComponent(mobileUser.token ?? "")}`, { redirect: "manual" });
  check(
    ticketAsSession.status === 401 &&
      (await verifyGmailTicket(ticket)) === mobileUser.id &&
      (await verifyGmailTicket(mobileUser.token ?? "")) === null &&
      badTicket.status === 302 &&
      (badTicket.headers.get("location") ?? "").startsWith("pramaan://gmail?status=error"),
    "a Gmail-connect ticket can't be used as a session, and a session token isn't accepted as a ticket"
  );
  if (mobileUser.id) await dropUser(mobileUser.id);

  await dropUser(intruder.id);
} finally {
  await dropUser(user.id); // the firm cascades to spaces, documents, chunks, messages, billing
  await p.$disconnect();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
