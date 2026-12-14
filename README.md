# Pramaan

*Formerly "Chat Docs". The repo and Docker project keep the old name.*

Sign up, create a space, upload PDFs, and ask questions in plain language. Every answer cites the page it came from, and the app says "not found" rather than guess.

TypeScript throughout: Next.js 16 + Tailwind (`apps/web`), Express 5 (`apps/api`), Postgres 16 with pgvector. The RAG pipeline is built from scratch: no LangChain, LlamaIndex query engine or chat-with-docs template. External services are LlamaParse (OCR for scanned pages only) and Gemini (embeddings and answers).

## Run it

You need Docker, a [Gemini API key](https://aistudio.google.com/apikey) and a [LlamaCloud API key](https://cloud.llamaindex.ai).

```bash
cp .env.example .env      # fill in GEMINI_API_KEY, LLAMA_CLOUD_API_KEY, JWT_SECRET
docker compose up --build # or: npm start
```

Open http://localhost:3000. This starts Postgres, the API (which applies migrations on start) and the web app.

For development with hot reload (Node 22+):

```bash
npm run setup   # install, start Postgres in Docker, apply migrations
npm run dev     # API on :4000, web on :3000
```

**Sign in with Google** (optional): create an OAuth client ID (type *Web application*) in Google Cloud Console → APIs & Services → Credentials, add `${APP_URL}/api/auth/google/callback` as an authorised redirect URI, and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `APP_URL` in `.env`. The login page shows "Continue with Google" only when these are set. A mobile app signs in by posting the ID token from the platform's Google sign-in to `POST /api/auth/google/token` (its client IDs go in `GOOGLE_MOBILE_CLIENT_IDS`), and sends the returned `token` as `Authorization: Bearer`.

Checks:

```bash
npm run check:e2e -w apps/api   # 85 checks against the running API: versions, deletion, access, uploads, matters, billing
npm run eval:pdfs -w apps/api -- <pdf folder> <report.md>   # accuracy on real PDFs (see "Testing")
```

## Deploy on Vercel

Two Vercel projects from this repo: the API (`apps/api`, one Express function) and the web app (`apps/web`), which forwards `/api/*` to the API, so the login cookie stays on one domain. Docker and `npm run dev` keep working as they are.

1. **Database.** In Vercel → Storage, add **Neon** (region Singapore; the API runs in `sin1` next to it). Copy its pooled URL (with `?sslmode=require&pgbouncer=true&connect_timeout=15`) and its direct URL. Create the tables once from your machine with the direct URL: `DATABASE_URL="<direct url>" npm run db:deploy -w apps/api` (the first migration enables pgvector).
2. **File storage.** In Vercel → Storage, create a **Blob** store with **private** access. Its `BLOB_READ_WRITE_TOKEN` goes to the API project.
3. **API project.** New project from the repo, root directory `apps/api`; framework is detected as Express (`src/app.ts`). Environment: `DATABASE_URL` (pooled), `GEMINI_API_KEY`, `LLAMA_CLOUD_API_KEY`, `JWT_SECRET`, `BLOB_READ_WRITE_TOKEN`, `CRON_SECRET` (`openssl rand -hex 32`), `APP_URL` (the web app's URL), and any optional ones you use (email, `APP_ENCRYPTION_KEY`, Google).
4. **Web project.** New project, root directory `apps/web`. Environment: `API_URL` (the API project's URL, e.g. `https://verbatix-api.vercel.app`) and the same `JWT_SECRET`. Redeploy the web app whenever `API_URL` changes (it is read at build time).
5. **Every-minute schedule.** Reminder alerts, morning briefs and follow-ups need a tick every minute; Vercel Hobby's cron runs once a day (`vercel.json` keeps one daily run as a backup). On [cron-job.org](https://cron-job.org) (free), create a job: URL `https://<api-project>/api/cron/tick`, every minute, header `Authorization: Bearer <CRON_SECRET>`. On Vercel Pro, change the cron in `apps/api/vercel.json` to `* * * * *` instead.
6. **Integrations.** Google sign-in redirect URI: `<APP_URL>/api/auth/google/callback`. Razorpay webhook: `<APP_URL>/api/webhooks/razorpay/<firmId>`.
7. **Smoke test.** Sign up; upload a PDF larger than 5 MB (proves uploads go straight to Blob) and wait for it to be ready; ask a question; open an invoice PDF and the diary's Print (proves the fonts are bundled); `curl -H "Authorization: Bearer $CRON_SECRET" https://<api-project>/api/cron/tick`.

What changes on Vercel, and why:
- Files live in private Blob storage (`src/lib/storage.ts`); every read needs the server's token. The browser uploads with a token that only allows one PDF, up to 50 MB, inside that matter's folder, then registers it; the API checks the folder and the `%PDF` header again.
- Ingestion continues after the response with `waitUntil` (`src/lib/background.ts`), up to the function limit (300 s on Hobby). A document cut off by the limit is retried by the next tick after 10 minutes, claimed so it runs once, and given up after an hour so retries can't run up parsing costs.
- Hobby is for personal, non-commercial use: move to Pro before paying firms rely on it. Data is stored in Singapore (Neon has no Mumbai region); a Mumbai database (e.g. Supabase) is the option if firms require data in India.

## Android app

`apps/mobile` is an Expo (SDK 58) app with the same features as the web app: today's court board with one-tap hearing outcomes and the day-sheet PDF, Quick Capture, matters (create, details, reminders, tasks, parties), asking questions with page citations, adding PDFs from the phone, clients, billing (timer, time, expenses, fees, invoices, payments, invoice PDFs), and team invitations. Screens follow the user's role, as on the web.

```bash
cd apps/mobile && npm install
npx expo start                     # scan with Expo Go 58; uses the production API
echo "EXPO_PUBLIC_API_URL=http://10.0.2.2:3000" > .env.local   # or point at local Docker from the emulator
npm run build:apk                  # installable APK via EAS (needs an Expo account)
npm run update:preview -- -m "Fix X"   # ship JS/asset changes over the air to installed preview APKs
```

**Over-the-air updates (EAS Update).** JavaScript, styles and images ship without a new APK: `npm run update:preview -- -m "…"` (or `update:production` for Play Store builds). Installed apps check on launch and when they return to the foreground, download in the background, and show a "new version is ready · Restart" banner; Me → Check for updates does it by hand. The runtime version is the native fingerprint, so an update only reaches builds with the same native code: after adding a native module or changing native config in `app.json`, build a new APK first. `EXPO_PUBLIC_API_URL` for builds and updates comes from EAS environment variables (`eas env:list --environment preview`), not from local `.env` files.

The release build is kept small: ARM only (64- and 32-bit, for budget phones running a 32-bit Android), R8 minification and resource shrinking (`expo-build-properties` in `app.json`). The app signs in with a Bearer token kept in the Android keystore (`expo-secure-store`); PDFs go from the phone to private Blob storage through a URL the API presigns for that matter's folder.

## What users asked for, and what the app does

| Users said | What the app does |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | A confidence gate refuses before calling the LLM when nothing in the documents is close enough. The prompt allows only the sources it is given and requires "Not found in your documents." otherwise. Every sentence carries a citation like `[S1]`, and citations that don't match a source that was sent are removed. Clicking a citation opens the PDF at that page. |
| "My documents are private." | Every space belongs to one user. Every `/spaces/:id/*` route checks ownership and returns 404 to anyone else. Search always runs inside one space. Login uses bcrypt and an httpOnly JWT cookie. LlamaCloud's copy of the file and the parse job are deleted as soon as parsing finishes. |
| "I can't have answers coming from the old version." | Uploading a file with the same name, or clicking "New version", creates version N+1. The old version keeps answering until the new one is fully indexed. The switch happens in one transaction, after which the old version's chunks are gone and it can never be searched. Older answers that cited the old version show "v1 replaced by v2". An identical re-upload is detected by hash and skipped. |
| "My files are long PDFs full of tables." | LlamaParse turns PDFs into Markdown, keeping tables. The cleaner converts HTML tables to Markdown and strips repeated headers and footers. The chunker never splits a table mid-row. When a table is too large for one chunk, every piece repeats the header row and the table's caption. Table rows are also embedded as `key: value` facts. Page markers give each chunk an exact page number. |
| "Half my documents were written by other people." | After upload, each document gets a 2–3 sentence summary and up to 4 questions it can answer. Clicking a question asks it. Document text is fenced as untrusted data in every prompt. The summary prompt is told to point out instructions aimed at an AI. |
| "I run matters, not folders, and I can't miss a date." | Each space is a matter. It holds the matter number, its client, practice area, status, and court details: court, case number, judge and next hearing. It also lists parties and contacts by role, plus reminders and a task checklist. Reminders send email alerts at the times chosen: when due, 1 hour, 1 day or 1 week before. All-day reminders fall at 9:00 AM in the user's time zone. The dashboard shows what is overdue or due in the next 7 days, and a bell in the toolbar does the same. The same summary call that runs at ingestion also suggests parties and dated deadlines found in the document. A suggestion is kept only if its quote really appears on that page. Nothing is added until the user confirms it. |
| "My day is the cause list, and I write the next date on paper." | The **Diary** (first in the switcher, and a Today card on the dashboard) shows a strip of days with dots for hearings and deadlines, then the day's hearings grouped by court with "last time" from the previous date. One tap records the outcome: Adjourned (+1 week, +2 weeks, +1 month or a date), Not reached, Heard, Reserved, Disposed. Adjourning marks the hearing done, so it is ready to bill, and creates the next hearing at the same time with the same alerts and assignee. **Quick Capture** (⌘/Ctrl+J, or the toolbar mic) takes one typed or dictated line such as "Mehta adjourned to 15 Jan for arguments" and shows what it will do before saving. Notes can be private or on a matter; the day prints as a PDF; an opt-in morning brief email arrives at 7:00. |
| "After every hearing I type the same WhatsApp to the client, and before filing I staple and number the paper book by hand." | **Update client** (on a done hearing in the diary, the matter's next hearing, the List of Dates, and offered right after recording an outcome on Android) drafts the WhatsApp message from the matter details and the recorded outcome and next date, never document text, and opens `wa.me` with the client's number; the lawyer reviews it and presses send in WhatsApp. Each matter has a **List of Dates** (hearings with outcomes, deadlines and dated events the user adds, oldest first, printable as a PDF table with sources). **Paper book** (Documents panel) merges chosen documents in filing order into one PDF: an index with S.No, particulars, annexure and page range, page numbers running through from a chosen start, and the annexure label stamped on each document's first page. |
| "Chasing fees takes longer than the work." | Each matter has a Billing tab. Fee terms are read from documents such as an engagement letter ("₹15,000 per effective hearing"), and court-fee receipts become suggested disbursements. Completed hearings, logged time and disbursements collect as unbilled work, and one click turns them into a draft invoice with GST worked out. Issued invoices get consecutive numbers per financial year, a PDF, and optionally a Razorpay payment link. The billing home shows outstanding and overdue amounts, aging, and which clients to chase first, ranked by amount and days overdue and flagged when a client is later than usual. Payment follow-ups are drafted on a schedule, and nothing is emailed until the lawyer reviews it and clicks Send. Billing makes no LLM calls. |
| "When I delete something, I expect it to be gone." | Deleting a document removes every version: rows, chunks, embeddings and files on disk. It also redacts every past answer that used the document, whether it cited it or not. The text is replaced and the citation snippets are cleared. Deleting a space removes its upload folder too. |

## How it works

```
Upload ─► text layer (LlamaParse for scanned pages) ─► clean ─► chunk ─► embed ─────────────► Postgres (pgvector + full-text)
 (PDF)    (Markdown,    (tables,  (sections,  (gemini-embedding-001,
           pages)        headers)  ≤2000 chars, 3072 dims)
                                   key-values)  └─► summary + questions (1 small Gemini call)

Question ─► embed ─► vector search ─┐
                 └─► keyword search ─┴─► fuse (RRF) ─► confidence gate ─► answer cache ─► Gemini answer ─► validate citations
                                                        │                  (streamed)
                                                        └─ below threshold: "couldn't find this", no LLM call
```

**Ingestion** (`apps/api/src/parser`, `src/ingest/pipeline.ts`) runs in the background after upload, and the UI polls its status. The only paid calls are the parse (once per file), the embeddings, and one summary call. Chunking and key-value extraction are plain code. `npm run reindex` re-chunks and re-embeds from the stored parse output without parsing again.

**Retrieval** (`src/lib/retrieval.ts`, `src/lib/vectorStore.ts`) runs entirely in Postgres:
- an HNSW index on `halfvec(3072)` for cosine similarity;
- a generated `tsvector` column with a GIN index for keyword matches. This catches exact terms that embeddings blur, such as amounts, form numbers and names.

The two lists are merged with Reciprocal Rank Fusion, and up to 6 chunks (12k chars) go to the model. Both searches only see versions that are fully indexed and not superseded.

**The gate** passes if the best chunk has cosine similarity ≥ 0.6, or if one chunk contains ≥ 60% of the question's terms. Otherwise the user gets "I couldn't find this in your documents" without any LLM call.

**Answering** (`src/lib/gemini.ts`) is one streamed call to `gemini-3.8-flash` at temperature 0.1, given numbered `<source>` blocks and the last few turns. Short follow-ups ("and the bonus?") are detected with a heuristic and searched together with the previous question.

**Data model**: `User → Client`, `User → Space (→ Client) → Document (one row per version) → Chunk`, plus `ChatMessage`. Billing adds `BillingProfile`, `FeeItem`, `TimeEntry`, `Expense`, `Invoice → InvoiceLine`, `Payment → PaymentAllocation` and `InvoiceFollowUp`, all owned by a user. Each answer stores its citations and the IDs of every document it was built from, which is what makes deletion redaction exact.

**Matters and reminders** (`src/routes/matter.ts`, `src/lib/reminders.ts`, `src/lib/suggestions.ts`):
- A space also holds the matter fields, plus `Party`, `Reminder` and `Task` rows.
- Each reminder's email alerts are stored as `ReminderAlert` rows, rebuilt whenever the reminder changes.
- A scheduler in the API checks every minute. It claims due alerts with `FOR UPDATE SKIP LOCKED`, so each alert is sent once even with several API instances, and sends them through `src/lib/email.ts`.
- Emails contain the reminder title, the matter and the due time, never document text.
- To send real email, set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` and `APP_URL`. The default, `console`, prints emails to the API log.
- Suggested parties and dates come from the per-document summary call, so they add no extra LLM call. `npm run summarize -w apps/api -- --extract` adds them for documents uploaded before this feature, at one call per document.
- Deleting a document deletes its open suggestions and clears the quote and source link on anything the user confirmed.

**Firms and teams** (`src/lib/access.ts`, `src/routes/team.ts`, Settings → Team):
- Matters, clients and billing belong to a firm. Every signup starts a firm with its creator as admin; others join by an emailed invitation (single use, 7 days; the admin can also copy the link to share it another way).
- Roles: **Admin** (everything, including the team and billing settings), **Lawyer** (matters, documents, chat, billing), **Staff** (matters, documents, reminders and their own time; no fees or invoices), **Accounts** (billing and clients; matter details but no documents or chat).
- A matter is visible to the whole firm unless it is **Restricted**: then only the people chosen, its creator and admins see it. Everyone else gets 404, in every list too.
- Each person has their own chat thread in a matter. Reminders have an assignee, and alerts go to them.
- The role is read from the database on every request, so removing someone locks them out at once; their work stays with the firm.
- **Google sign-in** (`src/lib/google.ts`) needs no SDK: the web uses the authorization-code flow with PKCE, and Google's ID token is verified with `jose` against Google's keys (issuer, audience, expiry). A Google account is linked by its stable id; the first time, a *verified* email that matches an existing user links to it, and a new email gets a new account and firm (or joins the firm it was invited to). Password login keeps working. Sessions also work as `Authorization: Bearer` for mobile.

**Daily diary** (`src/routes/diary.ts`, `src/lib/diary/*`, web `/diary`):
- One query (`lib/diary/day.ts`) builds the day for the page, the printed sheet and the morning brief, so they always agree. Everything goes through `spaceVisibleWhere`; notes without a matter are private to their author.
- Quick Capture is rules, not AI (`lib/diary/parse.ts`): day-first Indian dates ("15/01/27", "15th January", "day after", "next Monday", "in 2 weeks"), court-hours times ("at 2" is 2 PM), intent keywords ("adjourned", "stood over", "not reached", "disposed", "file by") and a fuzzy match on matter names, case numbers, clients and parties that allows a typo. `POST /api/diary/parse` only previews; `POST /api/diary/capture` saves what the user confirmed.
- Recording an outcome is one transaction and accepts `Idempotency-Key`; a second attempt is 409, and a next date that already has a hearing on that matter reuses it.
- Dictation uses the browser's Web Speech API: on-device (`processLocally`) where the browser can, otherwise its cloud service only after the user agrees once. The server only ever receives text. Self-hosted Whisper or IndicConformer would fit behind the same capture endpoint later.
- The morning brief runs in the minute scheduler, once per user per day at 7:00 in their zone, claimed with a conditional update; it lists matter names and times, never document text.

**Client updates, List of Dates and paper books** (`lib/clientUpdate.ts`, `lib/chronology.ts`, `lib/paperBook.ts`, behind `loadSpace`):
- The WhatsApp text is built from matter fields and what the user recorded; the server returns text and a `wa.me` number (10-digit Indian numbers get 91) and never sends anything.
- The List of Dates is reminders (open and done) plus the matter's diary notes; events added there are matter notes, so the diary shows them too. Rows from documents carry the document name and page, never its text.
- The paper book is built with pdf-lib from the stored files (no AI, no OCR); `/:docId` and the paper book stream through `lib/pdfStream.ts`, since Vercel caps unstreamed responses at 4.5 MB.

**Clients** (`src/routes/clients.ts`, web `/clients`):
- A `Client` belongs to one user: an individual or an organisation, with contact person, email, phone, address, PAN/GSTIN and notes. A matter links to one client through `Space.clientId`. Deleting a client unlinks its matters (`ON DELETE SET NULL`); it never deletes them.
- `GET /api/clients?q=&cursor=` searches name, contact person, email and phone, A–Z, paged by cursor. `GET /api/clients/:id` returns the profile with its matters and their open reminders.
- Any `clientId` sent to `POST /api/spaces` or `PATCH /spaces/:id/matter` goes through `resolveClientId`, which answers 404 unless the client belongs to the session user, so nobody can attach someone else's client to their matter.
- In the UI, the client field is a searchable picker. Its last row, "New client "…"", creates the client in place. The toolbar ＋ menu and the shortcuts ⌘/Ctrl+Shift+N (new space) and ⌘/Ctrl+Shift+C (new client) work on every page.

**Billing** (`src/lib/billing/`, `src/routes/billing.ts`, `src/routes/spaceBilling.ts`, `src/routes/webhooks.ts`, web `/billing`):
- Money is stored as `BigInt` paise and sent as a number of paise. Requests send rupees.
- GST is set per firm: unregistered (no tax), forward charge (CGST+SGST within the state, IGST across states) or reverse charge (no tax, with the RCM note). Disbursements are never taxed. The defaults are a starting point to confirm with a CA.
- Issuing an invoice locks the `InvoiceCounter` row for that financial year, so numbers are consecutive (`INV/2026-27/001`). It also freezes the firm's and client's details into `snapshot`. Issued invoices can't be edited or deleted, only voided, and voiding keeps the number. Deleting a client or matter keeps its invoices.
- Each `InvoiceLine` that bills tracked work carries a unique `(sourceType, sourceId)`, so a hearing, time entry, fee or disbursement can't be billed twice. Voiding releases it.
- A payment's unallocated part is the client's retainer, and it can be applied to any later invoice.
- Fee terms and receipts are found at ingestion by rules over each chunk's sentences and key-value facts (`src/lib/billing/fees.ts`). Labels come from templates, never document text. Deleting the document removes them.
- Insight is statistics: aging buckets, DSO (shown once there are 3 invoices in 90 days), each client's usual days to pay, and a chase priority of balance × days overdue.
- The minute scheduler moves follow-ups from `pending` to `ready`. Only `POST /billing/follow-ups/:id/send` emails one, and `?dryRun=1` shows the exact email first. Invoice emails attach the PDF and contain invoice figures only.
- Razorpay is optional, with each firm's own keys. Secrets are encrypted with AES-256-GCM using `APP_ENCRYPTION_KEY`. The webhook `/api/webhooks/razorpay/:firmId` checks the HMAC signature on the raw body, and `Payment.externalId` is unique, so a replayed event records nothing.
- `Idempotency-Key` is honoured on creating and issuing invoices and on recording payments, so a mobile client can retry safely.
- The invoice PDF is drawn with pdfkit and bundled Noto Sans (`apps/api/assets/fonts`, OFL), which has the ₹ glyph.

## Decisions and trade-offs

- **The LLM only writes the answer.** Parsing, chunking, key-value extraction, search, fusion and the gate are code and SQL. Each question costs one embedding and at most one generation. Every step can be inspected: "View parsed content" shows exactly what was indexed. The cost is that I skipped LLM query rewriting and reranking (below).
- **Refusing is a feature.** The gate runs before the LLM, so a question about something not in the documents costs nothing and can't produce a confident guess. Thresholds were set from measured scores, not picked (see Testing). Questions that are related but unanswerable ("How many parameters does GPT-4 have?" against the BERT paper) score like real questions. No threshold can separate them, so the prompt's "Not found" rule is the second line of defence.
- **Hybrid search, not vectors alone.** Embeddings are weak on exact values like "INR 1,20,00,000" or "Form 941". Full-text search catches them, and RRF merges the two without having to normalize scores.
- **Versions are rows, not overwrites.** Keeping each upload as a row lets the old version keep answering while the new one processes. It also allows history, and lets old answers say "this came from v1". Superseded versions keep their file and parse output for history but have no chunks, so they can't be retrieved. An advisory lock per document handles two versions finishing out of order (v3 finishing after v4 does not replace v4).
- **Citation status is computed when history is read, not stored.** "Current / replaced / deleted" stays correct no matter what happens after the answer was given.
- **Deletion redacts answers instead of deleting conversations.** The question stays, so the thread still makes sense. The answer is replaced with "removed because a document it was based on has been deleted". Answers built on other documents are untouched.
- **Summaries are written when someone first opens a document.** Opening a PDF shows an "About this document" tooltip with a short summary. The first open of each version makes the one summary call; the result is saved on that version and every later open (and the document list) reads it from the database. Documents nobody opens cost nothing. Party and date suggestions come from the same call, so they appear after the first open; `INSIGHTS_MODE=eager` restores writing everything at upload.
- **Repeated questions are answered from the cache.** Teams ask the same things ("what is the next date?", "what's the claim amount?"). A standalone question whose retrieval selects exactly the same passages as an earlier one reuses that answer instead of calling Gemini. The key includes the chunk ids, so any upload, replacement or deletion that changes what retrieval finds produces a fresh answer, and deleting a document redacts the cached copies like any other answer. Follow-ups depend on the conversation and are never cached.
- **Text layer first, LlamaParse only for scans.** Most legal PDFs (e-filed pleadings, typed orders, agreements) carry their own text, which `unpdf` reads for free on the server: on the sample set it matched 99.6% of LlamaParse's words. Pages with no text, garbled text (fonts without a Unicode map) or a scan under a stamp line go to LlamaParse, and only those pages are billed (`target_pages`). The trade-off: tables in digital PDFs come out as spaced text rather than Markdown tables. `PARSER_MODE=llamaparse` restores full LlamaParse; `PARSER_MODE=local` never calls it. Parse output is stored and reused for reindexing. `npm run compare:parse -w apps/api` compares the two on your own documents for free.
- **pgvector over a separate vector DB.** One database means version switches and deletions are transactional across documents, chunks and embeddings. That makes the version-switch and deletion guarantees much easier to keep.
- **Next.js proxies `/api/*` to Express**, so the auth cookie stays same-origin and the browser never talks to the API directly.

## Testing

- `npm run check:e2e -w apps/api` uses a throwaway user against the running API. Its 85 checks cover:
  - answers never come from a version that is processing or replaced, and out-of-order finishes are handled;
  - identical re-uploads are skipped and history is ordered;
  - deletion removes all versions and redacts exactly the right answers, with no stored message still containing the deleted figures;
  - another user gets 404;
  - fake PDFs are rejected;
  - summaries are generated;
  - split tables keep their caption;
  - matter details, parties, reminder alerts (sent once, removed on complete), tasks and suggestions;
  - clients: create, search and update; another user's client is 404 and can't be attached to their matter; deleting a client keeps its matters;
  - teams: an invited lawyer sees the firm's matters and clients; invitations work once, expire and can be withdrawn; staff and accounts get 403 where their role ends; restricted matters are 404 to people not on them; removing a member locks them out and reassigns their reminders; the last admin can't step down;
  - Google sign-in: token signature, audience and issuer; linking by verified email; unverified refused; invitations join the right firm; forged tokens are 401;
  - diary: Indian date and intent parsing with typos and case numbers; a typed line finds the matter and its hearing; one-tap adjournment (done and billable, next hearing at the same time with the same alerts, "last time" on the next date, no duplicate hearing); Mine/Firm; private notes; the PDF; another firm gets 404; the morning brief goes once at 7:00;
  - client tools: the WhatsApp update names the matter, outcome and next date with a wa.me number; the List of Dates is ordered and prints; the paper book has the index, every page in order and numbers from the start page; other matters and firms get 404;
  - billing: amount in words and every GST case; fee and receipt extraction; nothing billed twice; issued invoices locked; 5 concurrent issues getting consecutive numbers and a separate counter per financial year; partial payments and retainers; aging; follow-ups never sent without approval; the PDF; another user getting 404 on every billing route; the Razorpay webhook rejecting a bad signature and ignoring a replay.
- `npm run eval:pdfs -w apps/api` uploads real PDFs and asks questions with known answers plus off-topic ones. It logs the gate scores for each question. Results on three deliberately messy public PDFs:

| Document | Why it's hard | Questions | Result |
|---|---|---|---|
| BERT paper (arXiv 1810.04805, 16 pages) | two-column layout, results tables | 4 | 4 correct |
| IRS Publication 15 (59 pages) | long, two-column, rate tables | 4 | 4 correct |
| Federal Reserve H.8 (22 pages) | almost entirely wide numeric tables | 3 | 3 correct |
| Off-topic and near-miss questions | e.g. "capital of France", "GPT-4 parameters", "US unemployment rate" | 6 | 6 refused (3 at the gate, 3 by the model) |

Answerable questions scored 0.70–0.81 cosine. Unrelated ones scored 0.53–0.55, and related-but-unanswerable ones 0.58–0.67. The first run found a real bug: H.8 "total assets, 2023" was refused because the piece of a split table holding that row had lost its title ("percent change, annual rate") and lost out to the same row in ten other tables. Repeating captions on split tables fixed it.

## What I chose not to build, and why

- **Formats other than PDF** (DOCX, HTML, images). Users described PDFs, and doing one format well beat doing several badly.
- **LLM query rewriting and reranking.** Both were planned (`guidelines/querying.md`). Each would add an LLM call per question. Measured retrieval was already right on every eval question, so a heuristic handles follow-ups instead. Reranking is the first thing I'd add if retrieval misses show up.
- **A job queue.** Ingestion runs in the API process, and anything left mid-pipeline is resumed on restart. That's fine for one instance; a real deployment needs a queue with concurrency limits.
- **Sharing spaces, teams, roles.** Privacy was the clearer requirement, and sharing makes "nobody else can see it" much harder to guarantee.
- **Password reset, email verification, OAuth.** Standard work with no bearing on the RAG problem.
- **Full Markdown rendering in answers.** Answers get light formatting (bold, bullet lists, clickable citation markers) rendered as plain React text. Tables, links and headings in answers show as written. A full Markdown renderer would also need HTML sanitising, because answers quote untrusted documents.
- **Deployment.** One Docker command runs everything locally.

## Biggest risks

1. **Plausible answers to related-but-unanswerable questions.** The gate stops unrelated questions. For related ones, the app relies on the model obeying "only use the sources". The eval refused all of them, but six questions don't prove it. Thresholds are calibrated on a handful of documents and only hold for this embedding model.
2. **Third parties see document content.** LlamaCloud receives the file, and Google receives chunks for embedding and answering. The LlamaCloud copy is deleted after parsing, but retention on Google's side depends on the Gemini API terms for the key's tier. For sensitive documents that is a contract question, not a code one.
3. **Prompt injection is reduced, not solved.** Documents are fenced and labelled as data, and the summary flags AI-directed instructions. A well-crafted document can still steer an answer, even though the answer cannot leave the user's own space.
4. **Answers are only as good as the parse.** Scanned pages, charts and unusual layouts can produce wrong Markdown, and nothing measures parse quality. "View parsed content" lets a user check, but most won't.
5. **"Delete" doesn't reach backups and logs.** Database backups and provider-side logs keep data for their own retention periods.
6. **Cost and abuse.** There are no rate limits or quotas. Uploads can be 50 MB, and parsing is billed per page.

## AI setup

Built with Claude Code.
- [`CLAUDE.md`](CLAUDE.md) holds the project rules the assistant worked under.
- [`guidelines/`](guidelines/) holds the main prompts I wrote for each stage: app setup, parser, chunking, querying.
- [`apps/web/AGENTS.md`](apps/web/AGENTS.md) is the Next.js-provided rule to read the bundled docs for this Next.js version.

### Where the AI was wrong, and how I caught it

**The confidence gate let everything through.** The first generated gate compared the fused RRF score against a threshold of 0.01. It looked reasonable: a function named `passesConfidenceGate` with a minimum score. But an RRF score is `1/(60 + rank)`, so the top result always scores at least 1/61 ≈ 0.016. The gate could never refuse anything, and the "wrong answer is worse than none" guarantee existed only in name. It was caught in review, by asking what range of values the gate actually sees, not by a failing test. A happy-path demo would never have shown it, because good questions pass either way. The fix was to gate on raw cosine similarity and keyword coverage, which mean something on their own. I then calibrated the thresholds by logging scores for real and off-topic questions (see Testing). Since then, every claim of "this protects the user" gets a test that tries to break it.

Other mistakes caught along the way:
- **Prisma would have dropped the vector index.** `prisma migrate dev` would have dropped the HNSW index and the generated full-text column, because Prisma didn't know about them. I caught it with a drift check that must print an empty migration.
- **Retired models.** The AI picked Gemini 2.0 models that had been retired. They failed with 404s at runtime.
- **Thinking tokens cut off output.** Thinking tokens count against `maxOutputTokens`, and that cut off 1 in 6 summary JSONs. It also cut off at least one stored chat answer, found from a dangling `*` in a screenshot.
- **A destructive command.** The AI tried to point a Prisma shadow database at the dev database, which would have reset it. Claude Code's permission check blocked it.
