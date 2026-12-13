import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import multer from "multer";
import { authRouter } from "./routes/auth.js";
import { spacesRouter } from "./routes/spaces.js";
import { upcomingRouter } from "./routes/upcoming.js";
import { clientsRouter } from "./routes/clients.js";
import { startReminderScheduler } from "./lib/reminders.js";
import { retryPendingDocuments } from "./ingest/pipeline.js";

const app = express();
const PORT = Number(process.env.API_PORT ?? 4000);

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});
app.use("/api/auth", authRouter);
app.use("/api/spaces", spacesRouter);
app.use("/api/reminders", upcomingRouter);
app.use("/api/clients", clientsRouter);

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

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  retryPendingDocuments().catch((err) =>
    console.error("Failed to retry pending documents:", err)
  );
  startReminderScheduler();
});
