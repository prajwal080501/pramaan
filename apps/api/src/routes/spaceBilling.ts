import { Router, type Request } from "express";
import { prisma } from "../lib/prisma.js";
import { ConflictError, NotFoundError, ValidationError, bool, date, defined, oneOf, str } from "../lib/validate.js";
import { rupees } from "../lib/billing/money.js";
import { getProfile, unbilledForSpace, type SourceType } from "../lib/billing/invoices.js";
import { handle } from "./clients.js";
import { can, ctx, requirePermission, todayIn } from "../lib/access.js";

/**
 * A matter's billing: fee terms (incl. suggestions read from its documents), time, expenses,
 * unbilled work and its invoices. Mounted behind loadOwnedSpace, so req.params.id is a space the
 * user owns; every child lookup is `where: { id, spaceId }`.
 * Work that is already on an invoice can't be edited or deleted (409): void the invoice first.
 */

type P = { id: string; itemId: string };
export const spaceBillingRouter = Router({ mergeParams: true });

/**
 * Roles: "billing" (admin, lawyer, accounts) sees and changes everything here. Staff have only
 * "billing.time": they see and change the time entries they logged, nothing else.
 */
spaceBillingRouter.use((req, res, next) => {
  const c = ctx(req);
  const timeOnly = req.path === "/" ? req.method === "GET" : req.path.startsWith("/time");
  if (can(c.role, "billing") || (timeOnly && can(c.role, "billing.time"))) return next();
  return requirePermission("billing")(req, res, next);
});

const FEE_KINDS = ["fixed", "per_appearance", "hourly", "retainer"] as const;

async function tz(req: Request) {
  return ctx(req).timeZone;
}

async function assertUnbilled(type: SourceType, id: string) {
  const line = await prisma.invoiceLine.findFirst({ where: { sourceType: type, sourceId: id }, select: { id: true } });
  if (line) throw new ConflictError("This is already on an invoice. Void that invoice to change it.");
}

/** Add document names to suggestion rows so the UI can open the source at its page. */
async function withSourceNames<T extends { sourceDocumentId: string | null }>(spaceId: string, rows: T[]) {
  const ids = [...new Set(rows.map((r) => r.sourceDocumentId).filter((x): x is string => !!x))];
  const docs = ids.length ? await prisma.document.findMany({ where: { id: { in: ids }, spaceId }, select: { id: true, name: true } }) : [];
  const names = new Map(docs.map((d) => [d.id, d.name]));
  return rows.map((r) => ({ ...r, sourceDocumentName: r.sourceDocumentId ? (names.get(r.sourceDocumentId) ?? null) : null }));
}

spaceBillingRouter.get(
  "/",
  handle<P>(async (req, res) => {
    const spaceId = req.params.id;
    const c = ctx(req);
    if (!can(c.role, "billing")) {
      // Staff: their own time on this matter only.
      const time = await prisma.timeEntry.findMany({ where: { spaceId, userId: c.userId }, orderBy: { date: "desc" }, take: 200 });
      const billed = new Set((await prisma.invoiceLine.findMany({ where: { sourceType: "time", sourceId: { in: time.map((t) => t.id) } }, select: { sourceId: true } })).map((l) => l.sourceId));
      res.json({ limited: true, fees: [], time: time.map((t) => ({ ...t, billed: billed.has(t.id) })), expenses: [], unbilled: [], unbilledTotal: 0n, invoices: [], hourlyRate: 0n });
      return;
    }
    const zone = c.timeZone;
    const [fees, time, expenses, unbilled, invoices, profile] = await Promise.all([
      prisma.feeItem.findMany({ where: { spaceId, status: { in: ["active", "suggested"] } }, orderBy: { createdAt: "asc" } }),
      prisma.timeEntry.findMany({ where: { spaceId }, orderBy: { date: "desc" }, take: 200 }),
      prisma.expense.findMany({ where: { spaceId, status: { in: ["active", "suggested"] } }, orderBy: { date: "desc" }, take: 200 }),
      unbilledForSpace(spaceId, zone),
      prisma.invoice.findMany({ where: { spaceId, firmId: c.firmId }, orderBy: { createdAt: "desc" }, take: 50 }),
      getProfile(c.firmId),
    ]);
    const billedIds = new Set(
      (await prisma.invoiceLine.findMany({
        where: { sourceId: { in: [...time, ...expenses, ...fees].map((r) => r.id) } },
        select: { sourceId: true },
      })).map((l) => l.sourceId)
    );
    const hourly = fees.find((f) => f.kind === "hourly" && f.status === "active");
    res.json({
      fees: (await withSourceNames(spaceId, fees)).map((f) => ({ ...f, billed: billedIds.has(f.id) })),
      time: time.map((t) => ({ ...t, billed: billedIds.has(t.id) })),
      expenses: (await withSourceNames(spaceId, expenses)).map((e) => ({ ...e, billed: billedIds.has(e.id) })),
      unbilled,
      unbilledTotal: unbilled.reduce((s, u) => s + u.amount, 0n),
      invoices: invoices.map((i) => ({
        ...i,
        balance: i.status === "void" ? 0n : i.total - i.amountPaid,
        overdue: (i.status === "issued" || i.status === "partially_paid") && !!i.dueDate &&
          i.dueDate.toISOString().slice(0, 10) < todayIn(zone),
      })),
      /** Rate a new time entry starts with: the matter's hourly fee, else the firm default. */
      hourlyRate: hourly?.amount ?? profile.defaultHourlyRate,
    });
  })
);

/* ---------- Fee terms ---------- */

spaceBillingRouter.post(
  "/fees",
  handle<P>(async (req, res) => {
    const b = req.body ?? {};
    const fee = await prisma.feeItem.create({
      data: {
        spaceId: req.params.id,
        label: str(b, "label", { max: 160, required: true })!,
        kind: oneOf(b, "kind", FEE_KINDS, true)!,
        amount: rupees(b, "amount", { required: true })!,
      },
    });
    res.status(201).json(fee);
  })
);

async function findFee(req: Request<P>) {
  const fee = await prisma.feeItem.findFirst({ where: { id: req.params.itemId, spaceId: req.params.id } });
  if (!fee) throw new NotFoundError("Fee not found");
  return fee;
}

spaceBillingRouter.patch(
  "/fees/:itemId",
  handle<P>(async (req, res) => {
    const fee = await findFee(req);
    await assertUnbilled("fee", fee.id);
    const b = req.body ?? {};
    const data = defined({
      label: str(b, "label", { max: 160 }) ?? undefined,
      kind: oneOf(b, "kind", FEE_KINDS),
      amount: rupees(b, "amount") ?? undefined,
    });
    res.json(await prisma.feeItem.update({ where: { id: fee.id }, data }));
  })
);

/** Accept a suggested fee term (optionally corrected). */
spaceBillingRouter.post(
  "/fees/:itemId/confirm",
  handle<P>(async (req, res) => {
    const fee = await findFee(req);
    const b = req.body ?? {};
    const data = defined({
      label: str(b, "label", { max: 160 }) ?? undefined,
      kind: oneOf(b, "kind", FEE_KINDS),
      amount: rupees(b, "amount") ?? undefined,
    });
    res.json(await prisma.feeItem.update({ where: { id: fee.id }, data: { ...data, status: "active" } }));
  })
);

spaceBillingRouter.post(
  "/fees/:itemId/dismiss",
  handle<P>(async (req, res) => {
    const fee = await findFee(req);
    if (fee.status !== "suggested") throw new ConflictError("Only a suggestion can be dismissed.");
    res.json(await prisma.feeItem.update({ where: { id: fee.id }, data: { status: "dismissed" } }));
  })
);

spaceBillingRouter.delete(
  "/fees/:itemId",
  handle<P>(async (req, res) => {
    const fee = await findFee(req);
    await assertUnbilled("fee", fee.id);
    await prisma.feeItem.delete({ where: { id: fee.id } });
    res.json({ success: true });
  })
);

/* ---------- Time ---------- */

function minutes(b: Record<string, unknown>, required: boolean) {
  const v = b.minutes;
  if (v === undefined) {
    if (required) throw new ValidationError("minutes is required");
    return undefined;
  }
  if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 24 * 60) throw new ValidationError("Time must be 1 minute to 24 hours");
  return v as number;
}

spaceBillingRouter.post(
  "/time",
  handle<P>(async (req, res) => {
    const b = req.body ?? {};
    const zone = await tz(req);
    const entry = await prisma.timeEntry.create({
      data: {
        spaceId: req.params.id,
        date: date(b, "date") ?? new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date())}T00:00:00Z`),
        minutes: minutes(b, true)!,
        description: str(b, "description", { max: 300, required: true })!,
        rate: rupees(b, "rate", { allowZero: true }) ?? 0n,
        billable: bool(b, "billable") ?? true,
        userId: ctx(req).userId,
      },
    });
    res.status(201).json(entry);
  })
);

async function findTime(req: Request<P>) {
  const c = ctx(req);
  // Staff may change only the time they logged.
  const own = can(c.role, "billing") ? {} : { userId: c.userId };
  const t = await prisma.timeEntry.findFirst({ where: { id: req.params.itemId, spaceId: req.params.id, ...own } });
  if (!t) throw new NotFoundError("Time entry not found");
  await assertUnbilled("time", t.id);
  return t;
}

spaceBillingRouter.patch(
  "/time/:itemId",
  handle<P>(async (req, res) => {
    const t = await findTime(req);
    const b = req.body ?? {};
    const data = defined({
      date: date(b, "date") ?? undefined,
      minutes: minutes(b, false),
      description: str(b, "description", { max: 300 }) ?? undefined,
      rate: rupees(b, "rate", { allowZero: true }) ?? undefined,
      billable: bool(b, "billable"),
    });
    res.json(await prisma.timeEntry.update({ where: { id: t.id }, data }));
  })
);

spaceBillingRouter.delete(
  "/time/:itemId",
  handle<P>(async (req, res) => {
    const t = await findTime(req);
    await prisma.timeEntry.delete({ where: { id: t.id } });
    res.json({ success: true });
  })
);

/* ---------- Expenses (disbursements) ---------- */

spaceBillingRouter.post(
  "/expenses",
  handle<P>(async (req, res) => {
    const b = req.body ?? {};
    const e = await prisma.expense.create({
      data: {
        spaceId: req.params.id,
        date: date(b, "date", true)!,
        description: str(b, "description", { max: 300, required: true })!,
        amount: rupees(b, "amount", { required: true })!,
      },
    });
    res.status(201).json(e);
  })
);

async function findExpense(req: Request<P>) {
  const e = await prisma.expense.findFirst({ where: { id: req.params.itemId, spaceId: req.params.id } });
  if (!e) throw new NotFoundError("Expense not found");
  return e;
}

spaceBillingRouter.patch(
  "/expenses/:itemId",
  handle<P>(async (req, res) => {
    const e = await findExpense(req);
    await assertUnbilled("expense", e.id);
    const b = req.body ?? {};
    const data = defined({
      date: date(b, "date") ?? undefined,
      description: str(b, "description", { max: 300 }) ?? undefined,
      amount: rupees(b, "amount") ?? undefined,
    });
    res.json(await prisma.expense.update({ where: { id: e.id }, data }));
  })
);

spaceBillingRouter.post(
  "/expenses/:itemId/confirm",
  handle<P>(async (req, res) => {
    const e = await findExpense(req);
    const b = req.body ?? {};
    const data = defined({
      date: date(b, "date") ?? undefined,
      description: str(b, "description", { max: 300 }) ?? undefined,
      amount: rupees(b, "amount") ?? undefined,
    });
    res.json(await prisma.expense.update({ where: { id: e.id }, data: { ...data, status: "active" } }));
  })
);

spaceBillingRouter.post(
  "/expenses/:itemId/dismiss",
  handle<P>(async (req, res) => {
    const e = await findExpense(req);
    if (e.status !== "suggested") throw new ConflictError("Only a suggestion can be dismissed.");
    res.json(await prisma.expense.update({ where: { id: e.id }, data: { status: "dismissed" } }));
  })
);

spaceBillingRouter.delete(
  "/expenses/:itemId",
  handle<P>(async (req, res) => {
    const e = await findExpense(req);
    await assertUnbilled("expense", e.id);
    await prisma.expense.delete({ where: { id: e.id } });
    res.json({ success: true });
  })
);
