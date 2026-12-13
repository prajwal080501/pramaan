import { waitUntil } from "@vercel/functions";

/**
 * Work that continues after the response is sent (ingesting an upload). On Vercel the function
 * would freeze once it responds, so the promise is handed to waitUntil, which keeps it alive up
 * to the function's max duration. Anything longer is picked up by retryPendingDocuments from the
 * scheduled tick. Locally (a long-running server) the promise simply runs on.
 * The promise must handle its own errors (ingestDocument records failures on the document).
 */
export function runInBackground(work: Promise<unknown>) {
  const safe = work.catch((err) => console.error("Background work failed:", err instanceof Error ? err.message : err));
  if (process.env.VERCEL) waitUntil(safe);
}
