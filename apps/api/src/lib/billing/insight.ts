import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma.js";
import { daysBetween, ymdIn } from "./fy.js";
import { OPEN_STATUSES, unbilledForSpace } from "./invoices.js";

/**
 * Receivables figures from the user's own records, no model involved:
 *  - aging of open balances by days past due;
 *  - DSO: outstanding ÷ invoiced in the last 90 days × 90 (shown from 3 invoices up);
 *  - each client's average days from issue to full payment, which gives an expected payment
 *    date and a "later than usual" flag;
 *  - a priority for chasing: balance × (days overdue + 1), so big and old comes first.
 */

export const AGING_BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export function bucketFor(daysOverdue: number): AgingBucket {
  if (daysOverdue <= 0) return "current";
  if (daysOverdue <= 30) return "1-30";
  if (daysOverdue <= 60) return "31-60";
  if (daysOverdue <= 90) return "61-90";
  return "90+";
}

/** Average whole days from issue to the last payment, over the client's paid invoices. */
export async function daysToPayByClient(firmId: string, clientIds?: string[]) {
  const rows = await prisma.$queryRaw<{ clientId: string; days: number; n: bigint }[]>`
    SELECT i."clientId", AVG(EXTRACT(EPOCH FROM (last_paid - i."issueDate")) / 86400)::float AS days, COUNT(*) AS n
    FROM "Invoice" i
    JOIN LATERAL (
      SELECT MAX(p."date") AS last_paid FROM "PaymentAllocation" a JOIN "Payment" p ON p."id" = a."paymentId"
      WHERE a."invoiceId" = i."id"
    ) lp ON lp.last_paid IS NOT NULL
    WHERE i."firmId" = ${firmId} AND i."status" = 'paid' AND i."clientId" IS NOT NULL
    GROUP BY i."clientId"`;
  const map = new Map<string, { days: number; invoices: number }>();
  for (const r of rows) {
    if (clientIds && !clientIds.includes(r.clientId)) continue;
    map.set(r.clientId, { days: Math.max(0, Math.round(r.days)), invoices: Number(r.n) });
  }
  return map;
}

/**
 * The firm's receivables, with dates in `tz` (the viewer's zone). Unbilled work is listed only for
 * matters in `spaceWhere`, the ones the viewer can see.
 */
export async function receivablesSummary(firmId: string, tz: string, spaceWhere: Prisma.SpaceWhereInput = { firmId }, now = new Date()) {
  const today = ymdIn(now, tz);

  const open = await prisma.invoice.findMany({
    where: { firmId, status: { in: [...OPEN_STATUSES] } },
    select: {
      id: true, number: true, clientId: true, spaceId: true, issueDate: true, dueDate: true, total: true, amountPaid: true,
      status: true, snapshot: true,
    },
  });
  const habits = await daysToPayByClient(firmId);

  const aging: Record<AgingBucket, bigint> = { current: 0n, "1-30": 0n, "31-60": 0n, "61-90": 0n, "90+": 0n };
  let outstanding = 0n;
  let overdue = 0n;
  const rows = open.map((inv) => {
    const balance = inv.total - inv.amountPaid;
    const daysOverdue = inv.dueDate ? daysBetween(inv.dueDate, new Date(`${today}T00:00:00Z`), "UTC") : 0;
    aging[bucketFor(daysOverdue)] += balance;
    outstanding += balance;
    if (daysOverdue > 0) overdue += balance;
    const habit = inv.clientId ? habits.get(inv.clientId) : undefined;
    const expected = habit && inv.issueDate ? new Date(inv.issueDate.getTime() + habit.days * 86_400_000) : null;
    const age = inv.issueDate ? daysBetween(inv.issueDate, new Date(`${today}T00:00:00Z`), "UTC") : 0;
    const snap = inv.snapshot as { client?: { name?: string } | null; matter?: { name?: string } | null };
    return {
      id: inv.id,
      number: inv.number,
      clientId: inv.clientId,
      clientName: snap.client?.name ?? null,
      matterName: snap.matter?.name ?? null,
      dueDate: inv.dueDate,
      balance,
      daysOverdue,
      usualDaysToPay: habit?.days ?? null,
      expectedPayment: expected,
      laterThanUsual: !!habit && habit.invoices >= 2 && age > habit.days + 7,
      priority: Number(balance / 100n) * (Math.max(daysOverdue, 0) + 1),
    };
  });

  // Collected this calendar month in the user's zone, and invoiced in the last 90 days.
  const monthStart = new Date(`${today.slice(0, 8)}01T00:00:00Z`);
  const since90 = new Date(Date.parse(`${today}T00:00:00Z`) - 90 * 86_400_000);
  const [collected, invoiced90, readyFollowUps, spaces] = await Promise.all([
    prisma.payment.aggregate({ where: { firmId, date: { gte: monthStart } }, _sum: { amount: true } }),
    prisma.invoice.aggregate({
      where: { firmId, status: { in: ["issued", "partially_paid", "paid"] }, issueDate: { gte: since90 } },
      _sum: { total: true },
      _count: true,
    }),
    prisma.invoiceFollowUp.findMany({
      where: { status: "ready", invoice: { firmId } },
      orderBy: { dueAt: "asc" },
      take: 20,
      select: { id: true, dueAt: true, invoice: { select: { id: true, number: true, total: true, amountPaid: true, dueDate: true, snapshot: true } } },
    }),
    prisma.space.findMany({ where: { AND: [spaceWhere, { status: { not: "closed" } }] }, select: { id: true, name: true, client: { select: { name: true } } } }),
  ]);

  // Unbilled work per matter: few matters per firm, so one query per open matter is fine for now.
  let unbilled = 0n;
  const unbilledMatters: { spaceId: string; name: string; clientName: string | null; amount: bigint; items: number; needsRate: number }[] = [];
  for (const s of spaces) {
    const items = await unbilledForSpace(s.id, tz);
    if (!items.length) continue;
    const amount = items.reduce((t, i) => t + i.amount, 0n);
    unbilled += amount;
    unbilledMatters.push({ spaceId: s.id, name: s.name, clientName: s.client?.name ?? null, amount, items: items.length, needsRate: items.filter((i) => i.needsRate).length });
  }
  unbilledMatters.sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));

  const inv90 = invoiced90._sum.total ?? 0n;
  return {
    outstanding,
    overdue,
    collectedThisMonth: collected._sum.amount ?? 0n,
    unbilled,
    aging,
    // DSO needs some history to mean anything: at least 3 invoices in the window.
    dso: inv90 > 0n && invoiced90._count >= 3 ? Math.round((Number(outstanding) / Number(inv90)) * 90) : null,
    attention: rows.filter((r) => r.daysOverdue > 0 || r.laterThanUsual).sort((a, b) => b.priority - a.priority).slice(0, 10),
    openInvoices: rows.length,
    readyFollowUps: readyFollowUps.map((f) => {
      const snap = f.invoice.snapshot as { client?: { name?: string; email?: string } | null };
      return {
        id: f.id,
        dueAt: f.dueAt,
        invoiceId: f.invoice.id,
        number: f.invoice.number,
        balance: f.invoice.total - f.invoice.amountPaid,
        dueDate: f.invoice.dueDate,
        clientName: snap.client?.name ?? null,
        clientEmail: snap.client?.email ?? null,
      };
    }),
    unbilledMatters: unbilledMatters.slice(0, 10),
  };
}
