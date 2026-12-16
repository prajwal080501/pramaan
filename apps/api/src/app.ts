/**
 * The Express app, with no side effects: no listening, no timers. Vercel runs it as a function
 * (this file is the entry it detects); src/local.ts wraps it in a long-running server for local
 * development and Docker.
 */
import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import multer from "multer";
import { authRouter } from "./routes/auth.js";
import { spacesRouter } from "./routes/spaces.js";
import { upcomingRouter } from "./routes/upcoming.js";
import { clientsRouter } from "./routes/clients.js";
import { billingRouter } from "./routes/billing.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { invitationsRouter, teamRouter } from "./routes/team.js";
import { diaryRouter } from "./routes/diary.js";
import { jsonReplacer } from "./middleware/idempotency.js";
import { cronRouter } from "./routes/cron.js";
import { mcpRouter } from "./mcp/route.js";
import { oauthRouter, wellKnownRouter } from "./mcp/oauth.js";
import { assistantsRouter } from "./routes/assistants.js";
import { draftsRouter } from "./routes/drafts.js";

const app = express();

// Money is BigInt paise on the server; it leaves as a plain number of paise.
app.set("json replacer", jsonReplacer);
// Webhooks verify a signature over the raw body, so they are mounted before the JSON parser.
app.use("/api/webhooks", webhooksRouter);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});
app.use("/api/auth", authRouter);
app.use("/api/spaces", spacesRouter);
app.use("/api/reminders", upcomingRouter);
app.use("/api/clients", clientsRouter);
app.use("/api/billing", billingRouter);
app.use("/api/team", teamRouter);
app.use("/api/invitations", invitationsRouter);
app.use("/api/diary", diaryRouter);
app.use("/api/cron", cronRouter);
app.use("/api/mcp", mcpRouter);
app.use("/api/oauth", oauthRouter);
app.use("/api/assistants", assistantsRouter);
app.use("/api/drafts", draftsRouter);
// OAuth discovery for MCP clients; the web app forwards these paths here (next.config.ts).
app.use("/.well-known", wellKnownRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found" });
});

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    res.status(status).json({ error: err.code === "LIMIT_FILE_SIZE" ? "File too large" : err.message });
    return;
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
};
app.use(errorHandler);

export default app;
