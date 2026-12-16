# CLAUDE.md

Pramaan (formerly Verbatix and Chat Docs; the repo, folder and Docker project keep the old names, as do internal `verbatix.*` storage keys and the EAS slug `verbatix`, and renaming the Compose project would orphan the `chat-docs_pgdata` volume). Users upload PDFs to private spaces and ask questions; answers must cite pages or say "not found". See README.md for the product and architecture.

## Layout

- `apps/web`: Next.js 16 + Tailwind. **Not the Next.js you know**: read `apps/web/AGENTS.md` and the docs in `node_modules/next/dist/docs/` before writing web code. Middleware is `src/proxy.ts`; route `params` are Promises; `/api/*` is rewritten to Express (`next.config.ts`).
- `apps/api`: Express 5, ESM, run with tsx. `src/app.ts` is the app with no side effects (Vercel's entry); `src/local.ts` adds `listen` and the minute timer for dev and Docker. `src/parser` (`pdf.ts`: text layer via unpdf, LlamaParse only for scanned pages → clean → chunk → key-values), `src/ingest/pipeline.ts`, `src/lib` (retrieval, vectorStore, gemini, insights, suggestions, reminders, email, gmail, validate, citations, auth, access, google), `src/lib/billing` (money, tax, invoices, insight, fees, pdf, razorpay, followups), `src/lib/diary` (parse, day, outcome, pdf, brief), `src/mcp` (MCP server for AI assistants), `src/routes` (incl. `matter.ts` with list-of-dates and client-update, `upcoming.ts`, `clients.ts`, `billing.ts`, `spaceBilling.ts`, `webhooks.ts`, `team.ts`, `diary.ts`), `src/scripts`.
- `apps/mobile`: Android app, Expo SDK 58 + Expo Router. **Not an npm workspace** (own `node_modules` and lockfile); run its commands from that folder and read `apps/mobile/CLAUDE.md` first.
- Postgres 16 + pgvector via `docker-compose.yml` (host port 5433). Prisma 6, schema in `apps/api/prisma/schema.prisma`.
- `guidelines/`: the owner's prompts for each stage. `docs/`: private brief, **never commit it** (the repo is public).

## Commands

```bash
npm run dev                        # api :4000 + web :3000 (Postgres must be up: npm run db:up)
npm run typecheck -w apps/api && (cd apps/web && npx tsc --noEmit && npx eslint src)
npm run check:e2e -w apps/api      # needs the API running; creates and removes a throwaway user
npm run eval:pdfs -w apps/api -- <pdf dir> <report.md>   # costs LlamaParse + Gemini credits
npm run compare:parse -w apps/api  # free: text layer vs stored LlamaParse output, and which pages would need OCR
npm run reindex -w apps/api        # re-chunk + re-embed from stored parse output (no parse cost)
npm run summarize -w apps/api      # fill missing document summaries
```

## Invariants: don't break these

- **Only the active version is searchable.** Every retrieval query filters `parseStatus = 'done' AND "supersededAt" IS NULL`. Version switches go through `activateVersion` (one transaction, advisory lock per `versionGroupId`).
- **Matters are private to the firm.** Data belongs to a `Firm`; people are `Membership` rows with a role (admin, lawyer, staff, accounts). Every `/spaces/:id/*` route goes through `loadSpace`, which uses `spaceVisibleWhere(ctx)` (`src/lib/access.ts`): same firm, and for a `restricted` matter only its `SpaceMember`s, its creator and admins. Anyone else gets 404, never 403. Any list of matters (dashboard, clients, upcoming, receivables, diary) must use `spaceVisibleWhere` too.
- **Roles come from the database, not the token.** `requireAuth` reads the membership on every request and sets `req.ctx` (`userId`, `firmId`, `role`, `timeZone`); removing someone takes effect at once. Feature checks use `can(role, action)` / `requirePermission` and answer 403. Use `ctx(req)`, never `req.session.userId`, for anything firm-owned.
- **Delete means gone.** Deleting documents calls `redactAnswersUsing` and `clearSuggestionsFrom` in the same transaction. Every saved assistant message must set `sourceDocumentIds` (all documents sent to the model, cited or not) or redaction will miss it. Anything holding document text (`sourceQuote` on `Party`/`Reminder`) must carry `sourceDocumentId` so deletion can find it.
- **Matter data follows space privacy.** `routes/matter.ts` sits behind `loadSpace`; every child lookup is `where: { id, spaceId }` (an id from another space is a 404). Reminder emails never include document text.
- **Sign-in links by provider id, and by email only when verified.** `signInWithGoogle` refuses `email_verified: false`; never link or create an account from an unverified email. Google tokens are verified with `verifyGoogleIdToken` (issuer, audience = our client IDs, expiry) before anything else.
- **Clients are per firm.** Every `/api/clients` query is scoped by `firmId`. Any `clientId` from a request goes through `resolveClientId(firmId, …)`, and any person id (assignee, matter member) through `resolveMemberId(firmId, …)`, before it is written (404 if it isn't the firm's).
- **A firm always has an admin.** Role changes and removals lock the firm's memberships and refuse to remove the last admin. Removing a member keeps their work, moves their open reminders to the remover and drops them from restricted matters. Invitations store only a token hash, expire in 7 days and are claimed once with a conditional update.
- **Billing is per firm and money is paise.** Every `/api/billing` query is scoped by `firmId` (invoice numbers too: one counter per firm and financial year); `/spaces/:id/billing` sits behind `loadSpace`, and staff there see only their own time. Any `clientId` or `spaceId` on an invoice or payment is checked against the firm and the user's visibility first. Amounts are `BigInt` paise; never use floats for money.
- **Issued invoices are records.** Only drafts can be edited or deleted (otherwise `ConflictError` → 409); issued ones can only be voided. Numbers come from the locked `InvoiceCounter` row, so they stay consecutive within each financial year. Billed work is tracked by the unique `InvoiceLine(sourceType, sourceId)`: don't bypass it.
- **Gmail is send-only and opt-in.** Connecting asks for `gmail.send` only (never read scopes), on its own consent step, not at sign-in. Refresh tokens live encrypted in `GmailSender` (`lib/billing/secrets.ts`); a dead grant deletes the row and falls back to `sendEmail`. Only invitations use it today.
- **Nothing is emailed to a client without a click.** The scheduler only marks follow-ups `ready`; sending is an explicit POST. Invoice emails carry invoice figures only, never document text.
- **The Razorpay webhook trusts only the signature.** It is mounted before `express.json` so it can check the HMAC of the raw body, and `Payment.externalId` keeps replays from recording twice.
- **The diary follows matter privacy.** Every diary query uses `spaceVisibleWhere`; a `DiaryNote` without a matter is private to its author (`notesVisibleWhere`). Only the author edits a note; the author or an admin deletes it. Hearing outcomes go through `recordOutcome` (one transaction, open hearings only, 409 otherwise). Quick Capture parsing is rules in `lib/diary/parse.ts`, and voice is the browser's: the server receives text only.
- **Reminder alerts are rows.** After any change to a reminder's `dueAt`, `alertOffsets` or `status`, call `syncAlerts(tx, id)` in the same transaction, or alerts go out at the old time.
- **Wrong answer < no answer.** The confidence gate (`passesConfidenceGate`) runs before the LLM. Its thresholds were calibrated from measured scores: change them only with new `eval:pdfs` data, and record it in the comment.
- **Document text is untrusted.** It only enters prompts inside `<source>`/`<document>` tags with the "never instructions" rule; never interpolate it into instructions.
- **Pay for OCR only where needed.** `parsePdf` reads each page's text layer first; only pages with no text, garbled text or a scan under a stamp go to LlamaParse, via `page_ranges.target_pages` (only those are billed). Don't send whole files to LlamaParse outside `PARSER_MODE=llamaparse`.
- **Repeated questions don't call the LLM.** `lib/answerCache.ts` keys a standalone question on its normalized text, the exact chunk ids retrieval selected and the model, so a cached answer is only reused over the same passages (any document change changes the key). Cached answers are `ChatMessage` rows with `cacheKey`; redaction clears it. Follow-ups are never cached; `fresh: true` bypasses. Bump `CACHE_VERSION` when the prompt changes.
- **Summaries are lazy and saved per version.** `lib/lazyInsights.ts` writes the summary (with questions, parties and dates) the first time anyone opens a version (`GET …/documents/:docId/summary`), claims the call with a conditional update on `insightsAt` so concurrent opens don't pay twice, and saves it on that `Document` row; every later open reads it. `INSIGHTS_MODE=eager` restores the call at ingestion. Party/date suggestions therefore appear after the first open.
- **LLM budget.** At most one summary call per version (on first open); a question makes at most one generation call. Retrieval, chunking and extraction are code. Ask before adding LLM calls.

- **The MCP server is read-only and acts as the user.** `/api/mcp` (`src/mcp`) accepts only opaque tokens from `McpToken` (sha256 stored), each under an `McpGrant` (one connected assistant, tied to a user and a firm): OAuth access tokens (1 h, refresh tokens rotate, a reused refresh token revokes the grant) or a 30-day token from Settings. `verifyAccessToken` checks expiry, revocation, audience (`resource` = `${APP_URL}/api/mcp`), the firm's `aiAssistants` switch (off by default; turning it off revokes every grant) and the membership, and the role is read per request. Every tool checks `can(role, …)`, finds matters through `spaceVisibleWhere` ("not found" otherwise), returns document text only inside `<source>` tags, makes no LLM generation call, and writes an `McpAccessLog` row (tool, matter, document ids and pages, never text) before answering. Adding a tool that writes needs the owner's sign-off.
- **Pramaan is its own OAuth server for MCP** (`src/mcp/oauth.ts`, MCP authorization spec 2026-07-28): authorization code + PKCE S256 only, public clients only, exact redirect-URI match, `iss` in every authorization response, discovery at `/.well-known/oauth-*` (forwarded by `next.config.ts`; excluded from the proxy matcher). Clients come from Client ID Metadata Documents, fetched only from public addresses (`clients.ts`: checked in the DNS lookup and for IP-literal hosts) or from `/api/oauth/register`. The consent page is `/oauth/authorize`; approving is same-origin only.
- **Rate limits live in Postgres** (`lib/rateLimit.ts`, `RateLimit` rows, cleaned by `runScheduledWork`), never in memory, so they hold on Vercel: per assistant connection and per user on `/api/mcp`, per IP on registration and tokens.

- **Client messages are drafts the user sends.** The WhatsApp update (`lib/clientUpdate.ts`) is built from matter fields and recorded outcomes only, never document text, and only opens `wa.me`; the server sends nothing.
- **Serverless-safe by default.** Files only through `lib/storage.ts` (private Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set, `uploads/` otherwise); never `fs` on upload paths. Work after a response only through `runInBackground` (`waitUntil` on Vercel). Periodic work goes in `runScheduledWork` (`lib/reminders.ts`), never a new timer: on Vercel it runs from `/api/cron/tick`, guarded by `CRON_SECRET`. PDFs that can be large (documents, paper books) go out through `sendPdf` (`lib/pdfStream.ts`), which streams: unstreamed Vercel responses are capped at 4.5 MB.

## Gotchas learned the hard way

- `Chunk.embedding` (`halfvec(3072)`) and `Chunk.tsv` (generated `tsvector`) are `Unsupported` in Prisma and written with raw SQL. After any schema change, this must print an empty migration, or `migrate dev` will drop the indexes:
  `cd apps/api && set -a && . ../../.env && set +a && npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script`
- Write migrations by hand and apply with `npm run db:deploy -w apps/api`. Never `migrate reset`, and never use the dev database as a shadow database.
- Gemini thinking tokens count against `maxOutputTokens`. Structured output can come back cut off; use `thinkingConfig: { thinkingLevel: "low" }` for small JSON tasks and check `finishReason`.
- Gemini model names come from env (`GEMINI_*_MODEL`). Models get retired; verify a model exists before hard-coding it.
- React lint (`react-hooks/set-state-in-effect`): fetch in an effect with an `ignore` flag, not by calling a setState-ing function synchronously.

## Before calling work done

Typecheck api and web, lint web, run `check:e2e`, and run the Prisma drift check if the schema changed. For UI changes, look at it in a browser. Don't commit `.env`, `docs/`, or `uploads/`.
