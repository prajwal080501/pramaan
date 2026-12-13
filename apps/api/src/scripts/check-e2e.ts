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
import { signToken } from "../lib/auth.js";
import { indexDocument } from "../ingest/pipeline.js";
import { hybridSearch } from "../lib/retrieval.js";
import { REDACTED_ANSWER } from "../lib/citations.js";
import { chunkMarkdown } from "../parser/index.js";
import { runDueAlerts } from "../lib/reminders.js";
import { storeSuggestions } from "../lib/suggestions.js";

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

const user = await p.user.create({
  data: { email: `versioning-check-${Date.now()}@test.invalid`, passwordHash: "unused" },
});

try {
  const space = await p.space.create({ data: { name: "versioning-check", userId: user.id } });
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
  const [listed] = await (await api("/documents")).json();
  check(
    typeof listed.summary === "string" && listed.summary.length > 20 && listed.suggestedQuestions.length > 0,
    `v1 has a summary and ${listed.suggestedQuestions.length} suggested question(s)`
  );
  console.log(`      summary: ${listed.summary}\n      questions: ${JSON.stringify(listed.suggestedQuestions)}`);

  // An answer that cites v1, as the chat route would store it.
  const v1Chunk = await p.chunk.findFirstOrThrow({ where: { documentId: v1.id }, select: { id: true } });
  await p.chatMessage.create({
    data: {
      spaceId: space.id,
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
  const outsider = await p.user.create({ data: { email: `outsider-${Date.now()}@test.invalid`, passwordHash: "unused" } });
  const outsiderCookie = `token=${await signToken({ userId: outsider.id, email: outsider.email })}`;
  const denied = await fetch(`${API}/api/spaces/${space.id}/documents`, { headers: { cookie: outsiderCookie } });
  check(denied.status === 404, `another user gets 404 (got ${denied.status})`);

  const fake = new FormData();
  fake.append("file", new Blob(["just text, not a PDF"], { type: "application/pdf" }), "renamed.pdf");
  const rejected = await api("/documents", { method: "POST", body: fake });
  check(rejected.status === 400, `a non-PDF named .pdf is rejected (got ${rejected.status})`);
  await p.user.delete({ where: { id: outsider.id } });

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
    data: { spaceId: space.id, role: "assistant", content: "Salary is 20,00,000.", citations: "[]", sourceDocumentIds: [docA.id] },
  });
  const citedOldStyle = await p.chatMessage.create({
    data: { spaceId: space.id, role: "assistant", content: "Salary is 20,00,000 [S1].", citations: cite(docA.id) },
  });
  const otherDoc = await p.chatMessage.create({
    data: { spaceId: space.id, role: "assistant", content: "Salary is 30,00,000 [S1].", citations: cite(docB.id), sourceDocumentIds: [docB.id] },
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
  const intruder = await p.user.create({ data: { email: `intruder-${Date.now()}@test.invalid`, passwordHash: "unused" } });
  const intruderCookie = `token=${await signToken({ userId: intruder.id, email: intruder.email })}`;
  const intruderSpace = await p.space.create({ data: { name: "intruder", userId: intruder.id } });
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

  await p.user.delete({ where: { id: intruder.id } });
} finally {
  await p.user.delete({ where: { id: user.id } }); // cascades to space, documents, chunks, messages
  await p.$disconnect();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
