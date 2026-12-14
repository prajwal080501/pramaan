import { LlamaCloud, toFile } from "@llamaindex/llama-cloud";

const client = new LlamaCloud({
  apiKey: process.env.LLAMA_CLOUD_API_KEY,
});

/**
 * Parsing tier, cheapest first: "fast" (rule-based) | "cost_effective" | "agentic" | "agentic_plus".
 * Parsing runs once per upload; raise the tier in .env if tables come out badly.
 */
const LLAMAPARSE_TIER = process.env.LLAMAPARSE_TIER ?? "cost_effective";

/** Marker written between pages so page numbers survive into chunking. */
export const pageMarker = (page: number) => `<!-- page: ${page} -->`;

export interface ParseReceipt {
  markdown: string;
  /** Markdown per page number, as LlamaParse returned it. */
  pages: Map<number, string>;
  /** LlamaCloud ids of the uploaded file and parse job, and whether both were deleted there. */
  remote: { fileId: string; jobId: string | null; deleted: boolean };
}

/**
 * Parse a PDF with LlamaCloud and leave no copy behind: the uploaded file and the parse job
 * (whose results contain the document text) are deleted from LlamaCloud as soon as parsing
 * finishes, whether it succeeded or not. Our own database is then the only place the content lives,
 * so deleting a document in the app really deletes it.
 */
export async function parseAndForget(buffer: Buffer, fileName: string, targetPages?: string): Promise<ParseReceipt> {
  const uploaded = await client.files.create({
    file: await toFile(buffer, fileName, { type: "application/pdf" }),
    purpose: "parse",
  });

  let jobId: string | null = null;
  try {
    const result = await client.parsing.parse({
      tier: LLAMAPARSE_TIER,
      version: "latest",
      file_id: uploaded.id,
      expand: ["markdown"],
      // Only these pages (1-based, e.g. "2,5-7") are parsed and billed.
      ...(targetPages ? { page_ranges: { target_pages: targetPages } } : {}),
    });
    jobId = result.job.id;

    // Pages are separated by explicit page markers (not "---", which is also a markdown rule).
    // Pages that failed to parse carry an `error` instead of `markdown`: log, don't drop silently.
    const pages = new Map<number, string>();
    const markdown = (result.markdown?.pages ?? [])
      .map((p) => {
        if (!p.success) {
          console.warn(`LlamaParse failed on page ${p.page_number} of ${fileName}: ${p.error}`);
        }
        pages.set(p.page_number, p.success ? p.markdown : "");
        return `${pageMarker(p.page_number)}\n\n${p.success ? p.markdown : ""}`;
      })
      .join("\n\n");

    return { markdown, pages, remote: { fileId: uploaded.id, jobId, deleted: await deleteRemote(uploaded.id, jobId) } };
  } catch (err) {
    await deleteRemote(uploaded.id, jobId);
    throw err;
  }
}

async function deleteRemote(fileId: string, jobId: string | null): Promise<boolean> {
  const results = await Promise.allSettled([
    client.files.delete(fileId),
    ...(jobId ? [client.parsing.delete(jobId)] : []),
  ]);
  const failures = results.filter((r) => r.status === "rejected");
  for (const f of failures) {
    console.warn(`Could not delete LlamaCloud copy (file ${fileId}, job ${jobId}):`, (f as PromiseRejectedResult).reason);
  }
  return failures.length === 0;
}

export const llamaParseConfigured = () => !!process.env.LLAMA_CLOUD_API_KEY;
