import app from "./app.js";
import { startReminderScheduler } from "./lib/reminders.js";
import { retryPendingDocuments } from "./ingest/pipeline.js";

/**
 * Long-running server for `npm run dev` and Docker. On Vercel the app in app.ts runs as a
 * function instead, and the scheduled work arrives as calls to /api/cron/tick.
 */
const PORT = Number(process.env.API_PORT ?? 4000);

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  // Anything in progress when the server stopped is resumed now.
  retryPendingDocuments({ staleAfterMs: 0 }).catch((err) => console.error("Failed to retry pending documents:", err));
  startReminderScheduler();
});
