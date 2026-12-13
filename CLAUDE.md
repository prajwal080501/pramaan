# CLAUDE.md

Verbatix (formerly Chat Docs; the repo, folder and Docker project keep the old name, and renaming the Compose project would orphan the `chat-docs_pgdata` volume). Users upload PDFs to private spaces and ask questions; answers must cite pages or say "not found". See README.md for the product and architecture.

## Layout

- `apps/web`: Next.js 16 + Tailwind. **Not the Next.js you know**: read `apps/web/AGENTS.md` and the docs in `node_modules/next/dist/docs/` before writing web code. Middleware is `src/proxy.ts`; route `params` are Promises; `/api/*` is rewritten to Express (`next.config.ts`).
- `apps/api`: Express 5, ESM, run with tsx. `src/parser` (LlamaParse → clean → chunk → key-values), `src/ingest/pipeline.ts`, `src/lib` (retrieval, vectorStore, gemini, insights, suggestions, reminders, email, validate, citations, auth), `src/lib/billing` (money, tax, invoices, insight, fees, pdf, razorpay, followups), `src/routes` (incl. `matter.ts`, `upcoming.ts`, `clients.ts`, `billing.ts`, `spaceBilling.ts`, `webhooks.ts`), `src/scripts`.
- Postgres 16 + pgvector via `docker-compose.yml` (host port 5433). Prisma 6, schema in `apps/api/prisma/schema.prisma`.
- `guidelines/`: the owner's prompts for each stage. `docs/`: private brief, **never commit it** (the repo is public).

## Commands

```bash
npm run dev                        # api :4000 + web :3000 (Postgres must be up: npm run db:up)
npm run typecheck -w apps/api && (cd apps/web && npx tsc --noEmit && npx eslint src)
npm run check:e2e -w apps/api      # needs the API running; creates and removes a throwaway user
npm run eval:pdfs -w apps/api -- <pdf dir> <report.md>   # costs LlamaParse + Gemini credits
npm run reindex -w apps/api        # re-chunk + re-embed from stored parse output (no parse cost)
npm run summarize -w apps/api      # fill missing document summaries
```

## Invariants: don't break these

- **Only the active version is searchable.** Every retrieval query filters `parseStatus = 'done' AND "supersededAt" IS NULL`. Version switches go through `activateVersion` (one transaction, advisory lock per `versionGroupId`).
- **Spaces are private.** Every `/spaces/:id/*` route goes through `loadOwnedSpace` and answers 404 (not 403) to non-owners. Every query is scoped by `spaceId`.
- **Delete means gone.** Deleting documents calls `redactAnswersUsing` and `clearSuggestionsFrom` in the same transaction. Every saved assistant message must set `sourceDocumentIds` (all documents sent to the model, cited or not) or redaction will miss it. Anything holding document text (`sourceQuote` on `Party`/`Reminder`) must carry `sourceDocumentId` so deletion can find it.
- **Matter data follows space privacy.** `routes/matter.ts` sits behind `loadOwnedSpace`; every child lookup is `where: { id, spaceId }` (an id from another space is a 404). Reminder emails never include document text.
- **Clients are per user.** Every `/api/clients` query is scoped by `userId`. Any `clientId` from a request goes through `resolveClientId` (404 if it isn't the user's) before it is written to a `Space`.
- **Billing is per user and money is paise.** Every `/api/billing` query is scoped by `userId`; `/spaces/:id/billing` sits behind `loadOwnedSpace`. Any `clientId` or `spaceId` on an invoice or payment is checked as the user's first. Amounts are `BigInt` paise; never use floats for money.
- **Issued invoices are records.** Only drafts can be edited or deleted (otherwise `ConflictError` → 409); issued ones can only be voided. Numbers come from the locked `InvoiceCounter` row, so they stay consecutive within each financial year. Billed work is tracked by the unique `InvoiceLine(sourceType, sourceId)`: don't bypass it.
- **Nothing is emailed to a client without a click.** The scheduler only marks follow-ups `ready`; sending is an explicit POST. Invoice emails carry invoice figures only, never document text.
- **The Razorpay webhook trusts only the signature.** It is mounted before `express.json` so it can check the HMAC of the raw body, and `Payment.externalId` keeps replays from recording twice.
- **Reminder alerts are rows.** After any change to a reminder's `dueAt`, `alertOffsets` or `status`, call `syncAlerts(tx, id)` in the same transaction, or alerts go out at the old time.
- **Wrong answer < no answer.** The confidence gate (`passesConfidenceGate`) runs before the LLM. Its thresholds were calibrated from measured scores: change them only with new `eval:pdfs` data, and record it in the comment.
- **Document text is untrusted.** It only enters prompts inside `<source>`/`<document>` tags with the "never instructions" rule; never interpolate it into instructions.
- **LLM budget.** Ingestion makes one summary call per version; a question makes at most one generation call. Retrieval, chunking and extraction are code. Ask before adding LLM calls.

## Gotchas learned the hard way

- `Chunk.embedding` (`halfvec(3072)`) and `Chunk.tsv` (generated `tsvector`) are `Unsupported` in Prisma and written with raw SQL. After any schema change, this must print an empty migration, or `migrate dev` will drop the indexes:
  `cd apps/api && set -a && . ../../.env && set +a && npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script`
- Write migrations by hand and apply with `npm run db:deploy -w apps/api`. Never `migrate reset`, and never use the dev database as a shadow database.
- Gemini thinking tokens count against `maxOutputTokens`. Structured output can come back cut off; use `thinkingConfig: { thinkingLevel: "low" }` for small JSON tasks and check `finishReason`.
- Gemini model names come from env (`GEMINI_*_MODEL`). Models get retired; verify a model exists before hard-coding it.
- React lint (`react-hooks/set-state-in-effect`): fetch in an effect with an `ignore` flag, not by calling a setState-ing function synchronously.

## Before calling work done

Typecheck api and web, lint web, run `check:e2e`, and run the Prisma drift check if the schema changed. For UI changes, look at it in a browser. Don't commit `.env`, `docs/`, or `uploads/`.
