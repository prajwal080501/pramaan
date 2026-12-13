import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import type { RawChunk } from "../../parser/index.js";
import { ymdIn } from "./fy.js";

/**
 * Fee terms and disbursement receipts read from a document with rules, no model:
 *  - an amount (₹ / Rs. / INR 15,000, 1.5 lakh, 15,000/-) in the same sentence as a fee word
 *    becomes a suggested FeeItem: per appearance, hourly, retainer or a fixed fee;
 *  - "court fee", "stamp duty", "filing fee", notary charges with an amount (in a sentence or a
 *    key-value fact from a table) becomes a suggested Expense.
 * Each suggestion keeps the sentence as its quote and the page, like party/date suggestions.
 * Labels and descriptions come from templates, never from the document, because they end up on
 * invoices and in client emails.
 */

export type FeeKind = "fixed" | "per_appearance" | "hourly" | "retainer";

export interface FoundFee { kind: FeeKind; label: string; amount: bigint; page: number | null; quote: string }
export interface FoundExpense { description: string; amount: bigint; page: number | null; quote: string }

const AMOUNT = /(?:₹|\bRs\.?|\bINR)\s*([\d,]+(?:\.\d{1,2})?)\s*(lakhs?|lacs?|crores?)?|\b(\d{1,3}(?:,\d{2,3})+|\d{4,})(?:\.\d{1,2})?\s*\/-/gi;

/** Every amount in a sentence, in paise. */
export function amountsIn(text: string): bigint[] {
  const out: bigint[] = [];
  for (const m of text.matchAll(AMOUNT)) {
    const digits = (m[1] ?? m[3] ?? "").replace(/,/g, "");
    if (!digits) continue;
    const [whole, frac = ""] = digits.split(".");
    let paise = BigInt(whole) * 100n + BigInt(frac.padEnd(2, "0").slice(0, 2) || "0");
    const unit = (m[2] ?? "").toLowerCase();
    if (unit.startsWith("lakh") || unit.startsWith("lac")) paise *= 100_000n;
    if (unit.startsWith("crore")) paise *= 10_000_000n;
    if (paise > 0n) out.push(paise);
  }
  return out;
}

const STAGES: [RegExp, string][] = [
  [/\bconsultation\b/, "consultation"],
  [/\bopinion\b/, "legal opinion"],
  [/\b(legal )?notice\b/, "legal notice"],
  [/\bdraft(ing)?\b/, "drafting"],
  [/\bplaint\b/, "plaint"],
  [/\bwritten statement\b/, "written statement"],
  [/\bappeal\b/, "appeal"],
  [/\bpetition\b/, "petition"],
  [/\bfiling\b/, "filing"],
  [/\bconveyanc/, "conveyancing"],
];

/** The kind of fee a sentence states, or null if it isn't about our fees. */
export function classifyFee(sentence: string): { kind: FeeKind; label: string } | null {
  const s = sentence.toLowerCase();
  if (!/\b(fees?|retainer|retainership|honorarium|charges?)\b/.test(s)) return null;
  // Court fees and stamp duty are disbursements, handled separately.
  if (/\b(court fees?|stamp duty|stamp paper|filing fees?|process fees?)\b/.test(s)) return null;
  if (/\bper (effective )?(hearing|appearance|date)\b|\beach (effective )?(hearing|appearance|date)\b|\bper day of hearing\b/.test(s)) {
    return { kind: "per_appearance", label: "Appearance fee (per hearing)" };
  }
  if (/\bper hour\b|\bhourly\b|\/\s?(hr|hour)\b/.test(s)) return { kind: "hourly", label: "Hourly rate" };
  if (/\bretainer|\badvance\b|\bon account\b/.test(s)) return { kind: "retainer", label: "Retainer (advance)" };
  if (/\b(professional|legal|lump ?sum|fixed|consolidated|our) (fees?|charges)\b|\bfees? (of|for|shall be|will be|is|are)\b/.test(s)) {
    const stage = STAGES.find(([re]) => re.test(s));
    return { kind: "fixed", label: stage ? `Professional fee: ${stage[1]}` : "Professional fee" };
  }
  return null;
}

const RECEIPTS: [RegExp, string][] = [
  [/\bcourt fees?\b/i, "Court fee"],
  [/\bstamp (duty|paper)\b/i, "Stamp duty"],
  [/\bfiling fees?\b/i, "Filing fee"],
  [/\bprocess fees?\b/i, "Process fee"],
  [/\bnotar(y|ial|isation|ization)\b/i, "Notary charges"],
];

export function classifyReceipt(text: string): string | null {
  return RECEIPTS.find(([re]) => re.test(text))?.[1] ?? null;
}

/** Split chunk text into sentences without breaking "Rs. 15,000". */
const sentences = (text: string) =>
  text
    .split(/\n+|(?<=[.;!?])\s+(?=[A-Z(])/)
    .map((s) => s.replace(/[*_`#|]/g, " ").replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 8);

export function findFeesAndReceipts(chunks: RawChunk[]) {
  const fees: FoundFee[] = [];
  const expenses: FoundExpense[] = [];
  for (const c of chunks) {
    for (const s of sentences(c.content)) {
      const amounts = amountsIn(s);
      if (!amounts.length) continue;
      const quote = s.slice(0, 300);
      const receipt = classifyReceipt(s);
      if (receipt) {
        expenses.push({ description: receipt, amount: amounts[0], page: c.pageNumber, quote });
        continue;
      }
      const fee = classifyFee(s);
      if (fee) fees.push({ ...fee, amount: amounts[0], page: c.pageNumber, quote });
    }
    // Table facts: "Court Fee (Amount): 1,500".
    for (const kv of c.metadata.kv) {
      const receipt = classifyReceipt(kv.key);
      if (!receipt) continue;
      const amount = amountsIn(`Rs. ${kv.value}`)[0];
      if (amount) expenses.push({ description: receipt, amount, page: c.pageNumber, quote: `${kv.key}: ${kv.value}`.slice(0, 300) });
    }
  }
  return { fees, expenses };
}

/** Store what a document states as suggestions on its matter, skipping anything already there. */
export async function storeFeeSuggestions(documentId: string, chunks: RawChunk[]) {
  const found = findFeesAndReceipts(chunks);
  if (!found.fees.length && !found.expenses.length) return { fees: 0, expenses: 0 };
  const doc = await prisma.document.findUniqueOrThrow({
    where: { id: documentId },
    select: { spaceId: true, space: { select: { user: { select: { timezone: true } } } } },
  });
  const [fees, expenses] = await Promise.all([
    prisma.feeItem.findMany({ where: { spaceId: doc.spaceId }, select: { kind: true, amount: true } }),
    prisma.expense.findMany({ where: { spaceId: doc.spaceId }, select: { description: true, amount: true } }),
  ]);
  const seenFees = new Set(fees.map((f) => `${f.kind}|${f.amount}`));
  const seenExp = new Set(expenses.map((e) => `${e.description}|${e.amount}`));
  const today = new Date(`${ymdIn(new Date(), doc.space.user?.timezone ?? "Asia/Kolkata")}T00:00:00Z`);

  const feeRows: Prisma.FeeItemCreateManyInput[] = [];
  for (const f of found.fees) {
    const k = `${f.kind}|${f.amount}`;
    if (seenFees.has(k)) continue;
    seenFees.add(k);
    feeRows.push({
      spaceId: doc.spaceId, label: f.label, kind: f.kind, amount: f.amount, status: "suggested",
      sourceDocumentId: documentId, sourcePage: f.page, sourceQuote: f.quote,
    });
  }
  const expRows: Prisma.ExpenseCreateManyInput[] = [];
  for (const e of found.expenses) {
    const k = `${e.description}|${e.amount}`;
    if (seenExp.has(k)) continue;
    seenExp.add(k);
    expRows.push({
      spaceId: doc.spaceId, date: today, description: e.description, amount: e.amount, status: "suggested",
      sourceDocumentId: documentId, sourcePage: e.page, sourceQuote: e.quote,
    });
  }
  await prisma.$transaction([prisma.feeItem.createMany({ data: feeRows }), prisma.expense.createMany({ data: expRows })]);
  return { fees: feeRows.length, expenses: expRows.length };
}
