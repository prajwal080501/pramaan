/**
 * Write summaries and suggested questions for active documents that have none yet
 * (uploaded before this feature, or the summary call failed). One small LLM call per
 * document; reuses stored chunks, so nothing is parsed or embedded again.
 *   npm run summarize -w apps/api
 *
 * With --extract, every active document gets the call (not only those without a summary), and
 * the parties and dates it finds are added to its matter as suggestions. Same cost per document.
 *   npm run summarize -w apps/api -- --extract
 */
import { prisma } from "../lib/prisma.js";
import { generateInsights } from "../lib/insights.js";
import { storeSuggestions } from "../lib/suggestions.js";

const extract = process.argv.includes("--extract");

const docs = await prisma.document.findMany({
  where: { ...(extract ? {} : { summary: null }), supersededAt: null, parseStatus: "done" },
  select: {
    id: true,
    name: true,
    summary: true,
    chunks: { orderBy: [{ pageNumber: "asc" }, { id: "asc" }], select: { pageNumber: true, heading: true, content: true } },
  },
});

let done = 0;
for (const doc of docs) {
  try {
    const chunks = doc.chunks.map((c) => ({ ...c, metadata: { kind: "text" as const, kv: [] } }));
    const result = await generateInsights(doc.name, chunks);
    if (!result) continue;
    if (result.insights && !doc.summary) {
      await prisma.document.update({ where: { id: doc.id }, data: result.insights });
      console.log(`${doc.name}: ${result.insights.summary}`);
    }
    if (extract) {
      const stored = await storeSuggestions(doc.id, chunks, result);
      console.log(`${doc.name}: suggested ${stored.parties} part(ies), ${stored.dates} date(s)`);
    }
    done++;
  } catch (err) {
    console.error(`Failed on ${doc.name}:`, err instanceof Error ? err.message : err);
  }
}
console.log(`Processed ${done}/${docs.length} document(s).`);
await prisma.$disconnect();
