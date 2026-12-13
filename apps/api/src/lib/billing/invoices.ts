import { Prisma, type BillingProfile, type Invoice, type InvoiceLine } from "@prisma/client";
import { prisma } from "../prisma.js";
import { ConflictError, NotFoundError, ValidationError } from "../validate.js";
import { ALL_DAY_HOUR, zonedTime } from "../reminders.js";
import { mulDiv } from "./money.js";
import { SAC_LEGAL, computeTotals, defaultTaxMode, type TaxMode } from "./tax.js";
import { financialYear, ymdIn } from "./fy.js";

/**
 * Invoices: drafts built from unbilled work, numbering on issue, voiding, payments and retainers.
 *
 * "Billed" has one source of truth: an InvoiceLine whose (sourceType, sourceId) points at the
 * work. The pair is unique, so the same hearing, time entry, expense or fixed fee can't be on two
 * invoices, even under concurrent requests. Voiding an invoice clears the pairs, freeing the work.
 *
 * Dates on invoices are calendar dates stored as UTC midnight ("2027-01-15T00:00:00Z").
 */

type Tx = Prisma.TransactionClient;
export type SourceType = "reminder" | "time" | "expense" | "fee";
export const OPEN_STATUSES = ["issued", "partially_paid"] as const;

/** A YYYY-MM-DD calendar date as stored on invoices. */
export const dateOnly = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
export const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => ymdOf(new Date(dateOnly(ymd).getTime() + n * 86_400_000));

export async function getProfile(userId: string, tx: Tx = prisma): Promise<BillingProfile> {
  const found = await tx.billingProfile.findUnique({ where: { userId } });
  if (found) return found;
  return tx.billingProfile.upsert({ where: { userId }, create: { userId }, update: {} });
}

/* ---------- Unbilled work ---------- */

export interface UnbilledItem {
  sourceType: SourceType;
  sourceId: string;
  kind: "fee" | "time" | "expense";
  date: string | null;
  description: string;
  /** Thousandths. */
  quantity: number;
  rate: bigint;
  amount: bigint;
  taxable: boolean;
  /** A hearing with no per-appearance fee on the matter yet: amount is 0 until one is set. */
  needsRate: boolean;
}

const fmtDate = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone }).format(d);

/** Everything on a matter that is done but not yet on an invoice. */
export async function unbilledForSpace(spaceId: string, timeZone: string, tx: Tx = prisma): Promise<UnbilledItem[]> {
  const [hearings, time, expenses, fees] = await Promise.all([
    tx.reminder.findMany({ where: { spaceId, kind: "hearing", status: "done" }, orderBy: { dueAt: "asc" } }),
    tx.timeEntry.findMany({ where: { spaceId, billable: true }, orderBy: { date: "asc" } }),
    tx.expense.findMany({ where: { spaceId, status: "active" }, orderBy: { date: "asc" } }),
    tx.feeItem.findMany({ where: { spaceId, status: "active" }, orderBy: { createdAt: "asc" } }),
  ]);
  const ids = [...hearings, ...time, ...expenses, ...fees].map((r) => r.id);
  const billed = ids.length
    ? await tx.invoiceLine.findMany({ where: { sourceId: { in: ids } }, select: { sourceType: true, sourceId: true } })
    : [];
  const done = new Set(billed.map((b) => `${b.sourceType}:${b.sourceId}`));
  const open = (t: SourceType, id: string) => !done.has(`${t}:${id}`);

  const appearance = fees.find((f) => f.kind === "per_appearance");
  const items: UnbilledItem[] = [];
  for (const f of fees) {
    if (f.kind !== "fixed" || !open("fee", f.id)) continue;
    items.push({
      sourceType: "fee", sourceId: f.id, kind: "fee", date: null, description: f.label,
      quantity: 1000, rate: f.amount, amount: f.amount, taxable: true, needsRate: false,
    });
  }
  for (const r of hearings) {
    if (!open("reminder", r.id)) continue;
    const rate = appearance?.amount ?? 0n;
    items.push({
      sourceType: "reminder", sourceId: r.id, kind: "fee", date: ymdIn(r.dueAt, timeZone),
      description: `Appearance: ${r.title} (${fmtDate(r.dueAt, timeZone)})`,
      quantity: 1000, rate, amount: rate, taxable: true, needsRate: !appearance,
    });
  }
  for (const t of time) {
    if (!open("time", t.id)) continue;
    const quantity = Math.round((t.minutes * 1000) / 60);
    items.push({
      sourceType: "time", sourceId: t.id, kind: "time", date: ymdOf(t.date),
      description: `${t.description} (${fmtDate(t.date, "UTC")})`,
      quantity, rate: t.rate, amount: mulDiv(t.rate, BigInt(quantity), 1000n), taxable: true, needsRate: t.rate === 0n,
    });
  }
  for (const e of expenses) {
    if (!open("expense", e.id)) continue;
    items.push({
      sourceType: "expense", sourceId: e.id, kind: "expense", date: ymdOf(e.date),
      description: e.description, quantity: 1000, rate: e.amount, amount: e.amount, taxable: false, needsRate: false,
    });
  }
  return items;
}

/* ---------- Drafts ---------- */

async function placeOfSupplyFor(tx: Tx, clientId: string | null, profile: BillingProfile) {
  if (!clientId) return profile.stateCode;
  const c = await tx.client.findUnique({ where: { id: clientId }, select: { stateCode: true } });
  return c?.stateCode ?? profile.stateCode;
}

/** Recompute a draft's totals from its lines, tax mode and place of supply. */
export async function recomputeTotals(tx: Tx, invoiceId: string) {
  const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: true } });
  const profile = await getProfile(inv.userId, tx);
  const t = computeTotals(inv.lines, inv.taxMode as TaxMode, profile.stateCode, inv.placeOfSupply);
  return tx.invoice.update({
    where: { id: invoiceId },
    data: { subtotal: t.subtotal, cgst: t.cgst, sgst: t.sgst, igst: t.igst, total: t.total },
  });
}

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
const ALREADY_BILLED = "Some of this work is already on another invoice. Refresh and try again.";

export async function createDraft(
  userId: string,
  opts: { spaceId: string | null; clientId: string | null; sources: "all" | { type: SourceType; id: string }[] }
) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
  const profile = await getProfile(userId);
  let clientId = opts.clientId;
  let items: UnbilledItem[] = [];
  if (opts.spaceId) {
    const space = await prisma.space.findFirst({ where: { id: opts.spaceId, userId }, select: { clientId: true } });
    if (!space) throw new NotFoundError("Space not found");
    clientId ??= space.clientId;
    const unbilled = await unbilledForSpace(opts.spaceId, user.timezone);
    if (opts.sources === "all") items = unbilled;
    else {
      const want = new Set(opts.sources.map((s) => `${s.type}:${s.id}`));
      items = unbilled.filter((u) => want.has(`${u.sourceType}:${u.sourceId}`));
      if (items.length !== want.size) throw new ConflictError(ALREADY_BILLED);
    }
  }
  const client = clientId ? await prisma.client.findUnique({ where: { id: clientId }, select: { type: true } }) : null;

  try {
    return await prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.create({
        data: {
          userId,
          clientId,
          spaceId: opts.spaceId,
          taxMode: defaultTaxMode(profile.gstRegistered, client),
          placeOfSupply: await placeOfSupplyFor(tx, clientId, profile),
          lines: {
            create: items.map((it, i) => ({
              position: i,
              kind: it.kind,
              description: it.description,
              sacCode: it.kind === "expense" ? null : SAC_LEGAL,
              quantity: it.quantity,
              rate: it.rate,
              amount: it.amount,
              taxable: it.taxable,
              sourceType: it.sourceType,
              sourceId: it.sourceId,
            })),
          },
        },
      });
      return recomputeTotals(tx, inv.id);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError(ALREADY_BILLED);
    throw err;
  }
}

export interface LineInput {
  id?: string;
  kind: "fee" | "time" | "expense";
  description: string;
  quantity: number;
  rate: bigint;
  taxable: boolean;
}

/** Edit a draft. Lines are replaced as a whole; lines kept by id keep their source link. */
export async function updateDraft(
  userId: string,
  id: string,
  patch: {
    clientId?: string | null;
    issueDate?: Date | null;
    dueDate?: Date | null;
    taxMode?: TaxMode;
    placeOfSupply?: string | null;
    notes?: string | null;
    lines?: LineInput[];
  }
) {
  return prisma.$transaction(async (tx) => {
    const inv = await lockInvoice(tx, userId, id);
    if (inv.status !== "draft") throw new ConflictError("Only a draft can be edited. Void it and create a new one.");
    const { lines, ...fields } = patch;
    const data: Prisma.InvoiceUncheckedUpdateInput = { ...fields };
    if (patch.clientId !== undefined && patch.placeOfSupply === undefined) {
      data.placeOfSupply = await placeOfSupplyFor(tx, patch.clientId, await getProfile(userId, tx));
    }
    await tx.invoice.update({ where: { id }, data });

    if (lines) {
      const existing = await tx.invoiceLine.findMany({ where: { invoiceId: id } });
      const byId = new Map(existing.map((l) => [l.id, l]));
      const keep = new Set(lines.map((l) => l.id).filter((x): x is string => !!x && byId.has(x)));
      await tx.invoiceLine.deleteMany({ where: { invoiceId: id, id: { notIn: [...keep] } } });
      for (const [i, l] of lines.entries()) {
        const amount = mulDiv(l.rate, BigInt(l.quantity), 1000n);
        const row = {
          position: i,
          kind: l.kind,
          description: l.description,
          sacCode: l.kind === "expense" ? null : SAC_LEGAL,
          quantity: l.quantity,
          rate: l.rate,
          amount,
          taxable: l.kind === "expense" ? false : l.taxable,
        };
        if (l.id && keep.has(l.id)) await tx.invoiceLine.update({ where: { id: l.id }, data: row });
        else await tx.invoiceLine.create({ data: { ...row, invoiceId: id } });
      }
    }
    return recomputeTotals(tx, id);
  });
}

/** Load an invoice the user owns and lock its row for the rest of the transaction. */
export async function lockInvoice(tx: Tx, userId: string, id: string): Promise<Invoice> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Invoice" WHERE "id" = ${id} AND "userId" = ${userId} FOR UPDATE`;
  if (!rows.length) throw new NotFoundError("Invoice not found");
  return tx.invoice.findUniqueOrThrow({ where: { id } });
}

export async function deleteDraft(userId: string, id: string) {
  await prisma.$transaction(async (tx) => {
    const inv = await lockInvoice(tx, userId, id);
    if (inv.status !== "draft") throw new ConflictError("An issued invoice can't be deleted. Void it instead.");
    await tx.invoice.delete({ where: { id } });
  });
}

/* ---------- Issue ---------- */

export interface Snapshot {
  firm: {
    name: string; address: string | null; gstin: string | null; pan: string | null; stateCode: string | null;
    bankDetails: string | null; upiId: string | null; gstRegistered: boolean;
  };
  client: {
    name: string; type: string; contactPerson: string | null; email: string | null; phone: string | null;
    address: string | null; gstin: string | null; stateCode: string | null;
  } | null;
  matter: { name: string; matterNumber: string | null; court: string | null; caseNumber: string | null } | null;
}

async function buildSnapshot(tx: Tx, inv: Invoice, profile: BillingProfile): Promise<Snapshot> {
  const [client, space] = await Promise.all([
    inv.clientId ? tx.client.findUnique({ where: { id: inv.clientId } }) : null,
    inv.spaceId ? tx.space.findUnique({ where: { id: inv.spaceId } }) : null,
  ]);
  return {
    firm: {
      name: profile.firmName ?? "", address: profile.address, gstin: profile.gstin, pan: profile.pan,
      stateCode: profile.stateCode, bankDetails: profile.bankDetails, upiId: profile.upiId,
      gstRegistered: profile.gstRegistered,
    },
    client: client && {
      name: client.name, type: client.type, contactPerson: client.contactPerson, email: client.email,
      phone: client.phone, address: client.address, gstin: client.gstin, stateCode: client.stateCode,
    },
    matter: space && { name: space.name, matterNumber: space.matterNumber, court: space.court, caseNumber: space.caseNumber },
  };
}

/** The frozen snapshot of an issued invoice, or the current details for a draft. */
export async function snapshotFor(inv: Invoice): Promise<Snapshot> {
  if (inv.status !== "draft") return inv.snapshot as unknown as Snapshot;
  return buildSnapshot(prisma, inv, await getProfile(inv.userId));
}

/** Draft → issued: takes the next number of the financial year, freezes details, plans follow-ups. */
export async function issueInvoice(userId: string, id: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const inv = await lockInvoice(tx, userId, id);
    if (inv.status !== "draft") throw new ConflictError("This invoice has already been issued.");
    const [profile, user, lineCount] = await Promise.all([
      getProfile(userId, tx),
      tx.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } }),
      tx.invoiceLine.count({ where: { invoiceId: id } }),
    ]);
    if (!profile.firmName) throw new ValidationError("Add your firm's name in Billing settings before issuing.");
    if (!inv.clientId) throw new ValidationError("Choose a client before issuing.");
    if (!lineCount) throw new ValidationError("Add at least one line before issuing.");

    const issueYmd = inv.issueDate ? ymdOf(inv.issueDate) : ymdIn(now, user.timezone);
    const dueYmd = inv.dueDate ? ymdOf(inv.dueDate) : addDays(issueYmd, profile.paymentTermsDays);
    if (dueYmd < issueYmd) throw new ValidationError("The due date is before the issue date.");

    // Consecutive numbers per financial year: one counter row, locked until commit.
    const fy = financialYear(dateOnly(issueYmd), "UTC");
    await tx.$executeRaw`INSERT INTO "InvoiceCounter" ("userId", "fy", "next") VALUES (${userId}, ${fy}, 1) ON CONFLICT DO NOTHING`;
    const [{ next }] = await tx.$queryRaw<{ next: number }[]>`
      SELECT "next" FROM "InvoiceCounter" WHERE "userId" = ${userId} AND "fy" = ${fy} FOR UPDATE`;
    await tx.$executeRaw`UPDATE "InvoiceCounter" SET "next" = "next" + 1 WHERE "userId" = ${userId} AND "fy" = ${fy}`;
    const number = `${profile.invoicePrefix}/${fy}/${String(next).padStart(3, "0")}`;

    const snapshot = await buildSnapshot(tx, inv, profile);
    const totals = computeTotals(
      await tx.invoiceLine.findMany({ where: { invoiceId: id } }),
      inv.taxMode as TaxMode,
      profile.stateCode,
      inv.placeOfSupply
    );
    if (totals.total <= 0n) throw new ValidationError("The invoice total must be more than zero.");

    const followUps = profile.followUpDays
      .map((d) => zonedTime(addDays(dueYmd, d), ALL_DAY_HOUR, 0, user.timezone))
      .filter((at) => at > now);
    await tx.invoiceFollowUp.createMany({ data: followUps.map((dueAt) => ({ invoiceId: id, dueAt })) });

    return tx.invoice.update({
      where: { id },
      data: {
        status: "issued",
        number,
        issueDate: dateOnly(issueYmd),
        dueDate: dateOnly(dueYmd),
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        subtotal: totals.subtotal,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        total: totals.total,
      },
    });
  });
}

/**
 * Void keeps the number (it was issued) but frees the billed work, returns any payments applied
 * to the client's retainer balance, and cancels pending follow-ups.
 */
export async function voidInvoice(userId: string, id: string, reason: string | null) {
  return prisma.$transaction(async (tx) => {
    const inv = await lockInvoice(tx, userId, id);
    if (inv.status === "draft") throw new ConflictError("Delete a draft instead of voiding it.");
    if (inv.status === "void") throw new ConflictError("This invoice is already void.");
    await tx.paymentAllocation.deleteMany({ where: { invoiceId: id } });
    await tx.invoiceLine.updateMany({ where: { invoiceId: id }, data: { sourceType: null, sourceId: null } });
    await tx.invoiceFollowUp.updateMany({ where: { invoiceId: id, status: { in: ["pending", "ready"] } }, data: { status: "skipped" } });
    return tx.invoice.update({
      where: { id },
      data: { status: "void", voidedAt: new Date(), voidReason: reason, amountPaid: 0n },
    });
  });
}

/* ---------- Payments ---------- */

/** Recompute amountPaid and status from allocations. Caller holds the invoice lock. */
export async function refreshPaid(tx: Tx, invoiceId: string) {
  const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
  if (inv.status === "draft" || inv.status === "void") return inv;
  const agg = await tx.paymentAllocation.aggregate({ where: { invoiceId }, _sum: { amount: true } });
  const paid = agg._sum.amount ?? 0n;
  const status = paid >= inv.total ? "paid" : paid > 0n ? "partially_paid" : "issued";
  if (status === "paid") {
    await tx.invoiceFollowUp.updateMany({ where: { invoiceId, status: { in: ["pending", "ready"] } }, data: { status: "skipped" } });
  }
  return tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: paid, status } });
}

const balanceOf = (inv: Pick<Invoice, "total" | "amountPaid">) => inv.total - inv.amountPaid;

/** A client's money received but not applied to any invoice. */
export async function retainerBalance(tx: Tx, userId: string, clientId: string): Promise<bigint> {
  const rows = await tx.$queryRaw<{ balance: bigint | null }[]>`
    SELECT COALESCE(SUM(p."amount"), 0) - COALESCE((
      SELECT SUM(a."amount") FROM "PaymentAllocation" a JOIN "Payment" q ON q."id" = a."paymentId"
      WHERE q."userId" = ${userId} AND q."clientId" = ${clientId}), 0) AS balance
    FROM "Payment" p WHERE p."userId" = ${userId} AND p."clientId" = ${clientId}`;
  return BigInt(rows[0]?.balance ?? 0n);
}

/**
 * Record money received. With an invoiceId, as much as the invoice still owes is applied to it;
 * anything left (or all of it, without an invoice) is the client's retainer balance.
 */
export async function recordPayment(
  userId: string,
  p: { clientId: string | null; invoiceId: string | null; amount: bigint; date: Date; method: string; reference: string | null; externalId?: string }
) {
  return prisma.$transaction(async (tx) => {
    let clientId = p.clientId;
    let inv: Invoice | null = null;
    if (p.invoiceId) {
      inv = await lockInvoice(tx, userId, p.invoiceId);
      if (!(OPEN_STATUSES as readonly string[]).includes(inv.status)) {
        throw new ConflictError(inv.status === "paid" ? "This invoice is already paid." : "Payments can only be recorded against an issued invoice.");
      }
      if (clientId && inv.clientId && clientId !== inv.clientId) throw new ValidationError("The payment's client doesn't match the invoice.");
      clientId = inv.clientId;
    }
    if (!clientId) throw new ValidationError("Choose the client who paid.");
    const payment = await tx.payment.create({
      data: { userId, clientId, amount: p.amount, date: p.date, method: p.method, reference: p.reference, externalId: p.externalId },
    });
    if (inv) {
      const apply = p.amount < balanceOf(inv) ? p.amount : balanceOf(inv);
      if (apply > 0n) await tx.paymentAllocation.create({ data: { paymentId: payment.id, invoiceId: inv.id, amount: apply } });
      inv = await refreshPaid(tx, inv.id);
    }
    return { payment, invoice: inv };
  });
}

/** Apply the client's retainer balance (oldest payments first) to an invoice. */
export async function applyRetainer(userId: string, invoiceId: string, max?: bigint) {
  return prisma.$transaction(async (tx) => {
    const inv = await lockInvoice(tx, userId, invoiceId);
    if (!(OPEN_STATUSES as readonly string[]).includes(inv.status)) throw new ConflictError("Only an unpaid issued invoice can take a retainer.");
    if (!inv.clientId) throw new ValidationError("This invoice has no client.");
    // Lock the client's payments so two invoices can't spend the same retainer.
    await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "userId" = ${userId} AND "clientId" = ${inv.clientId} FOR UPDATE`;
    const payments = await tx.payment.findMany({
      where: { userId, clientId: inv.clientId },
      orderBy: { date: "asc" },
      include: { allocations: { select: { amount: true } } },
    });
    let want = balanceOf(inv);
    if (max !== undefined && max < want) want = max;
    let applied = 0n;
    for (const pay of payments) {
      if (want <= 0n) break;
      const free = pay.amount - pay.allocations.reduce((s, a) => s + a.amount, 0n);
      if (free <= 0n) continue;
      const take = free < want ? free : want;
      await tx.paymentAllocation.create({ data: { paymentId: pay.id, invoiceId, amount: take } });
      want -= take;
      applied += take;
    }
    if (applied === 0n) throw new ConflictError("This client has no retainer balance.");
    return { applied, invoice: await refreshPaid(tx, invoiceId) };
  });
}

/** Undo a payment recorded by mistake: its allocations go, and the invoices are recomputed. */
export async function deletePayment(userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    const pay = await tx.payment.findFirst({ where: { id, userId }, include: { allocations: true } });
    if (!pay) throw new NotFoundError("Payment not found");
    const invoiceIds = [...new Set(pay.allocations.map((a) => a.invoiceId))];
    for (const iid of invoiceIds) await lockInvoice(tx, userId, iid);
    await tx.payment.delete({ where: { id } });
    for (const iid of invoiceIds) await refreshPaid(tx, iid);
  });
}

export type InvoiceWithLines = Invoice & { lines: InvoiceLine[] };
