import { Router } from "express";
import type { Invoice, InvoiceLine } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { ctx, requirePermission, spaceVisibleWhere, todayIn } from "../lib/access.js";
import { idempotent } from "../middleware/idempotency.js";
import { ValidationError, NotFoundError, bool, date, defined, oneOf, str } from "../lib/validate.js";
import { rupees } from "../lib/billing/money.js";
import { GSTIN_RE, GST_STATES, PAN_RE, TAX_MODES } from "../lib/billing/tax.js";
import { encryptSecret } from "../lib/billing/secrets.js";
import {
  OPEN_STATUSES, applyRetainer, createDraft, deleteDraft, deletePayment, getProfile, issueInvoice,
  recordPayment, retainerBalance, snapshotFor, updateDraft, voidInvoice, ymdOf, type LineInput, type SourceType,
} from "../lib/billing/invoices.js";
import { daysToPayByClient, receivablesSummary } from "../lib/billing/insight.js";
import { renderInvoicePdf } from "../lib/billing/pdf.js";
import { sendFollowUp, sendInvoice, skipFollowUp } from "../lib/billing/followups.js";
import { createPaymentLink, razorpayConfigured } from "../lib/billing/razorpay.js";
import { handle, resolveClientId } from "./clients.js";

/**
 * Billing for the user's firm: profile, invoices, payments, follow-ups and the receivables
 * summary. Every query is scoped by firmId; another firm's ids are 404. Needs the "billing"
 * permission (admin, lawyer, accounts); billing settings are admin only.
 * Money in requests is rupees; in responses it is paise (BigInt → number, see src/index.ts).
 */

export const billingRouter = Router();
billingRouter.use(requireAuth, requirePermission("billing"));

const PAGE = 50;
const fid = (req: Parameters<typeof ctx>[0]) => ctx(req).firmId;

/* ---------- Profile ---------- */

function profileOut(p: Awaited<ReturnType<typeof getProfile>>) {
  const { razorpayKeySecretEnc, razorpayWebhookSecretEnc, ...rest } = p;
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return {
    ...rest,
    razorpayConfigured: razorpayConfigured(p),
    razorpayKeySecretSet: !!razorpayKeySecretEnc,
    razorpayWebhookSecretSet: !!razorpayWebhookSecretEnc,
    webhookUrl: `${base}/api/webhooks/razorpay/${p.firmId}`,
  };
}

billingRouter.get(
  "/profile",
  handle(async (req, res) => {
    res.json(profileOut(await getProfile(fid(req))));
  })
);

billingRouter.put(
  "/profile",
  requirePermission("billing.settings"),
  handle(async (req, res) => {
    const b = req.body ?? {};
    const upper = (k: string) => (typeof b[k] === "string" ? b[k].trim().toUpperCase() : b[k]);
    const gstin = str({ gstin: upper("gstin") }, "gstin", { max: 15 });
    if (gstin && !GSTIN_RE.test(gstin)) throw new ValidationError("GSTIN doesn't look right (15 characters, e.g. 27ABCDE1234F1Z5)");
    const pan = str({ pan: upper("pan") }, "pan", { max: 10 });
    if (pan && !PAN_RE.test(pan)) throw new ValidationError("PAN doesn't look right (10 characters, e.g. ABCDE1234F)");
    let stateCode = str(b, "stateCode", { max: 2 });
    if (stateCode && !GST_STATES[stateCode]) throw new ValidationError("Unknown state code");
    if (gstin && stateCode === undefined) stateCode = gstin.slice(0, 2);
    const prefix = str({ p: upper("invoicePrefix") }, "p", { max: 4 });
    if (prefix !== undefined && (!prefix || !/^[A-Z0-9]{1,4}$/.test(prefix))) {
      throw new ValidationError("Invoice prefix must be 1–4 letters or digits");
    }
    const terms = b.paymentTermsDays;
    if (terms !== undefined && !(Number.isInteger(terms) && terms >= 0 && terms <= 180)) {
      throw new ValidationError("Payment terms must be 0 to 180 days");
    }
    const days = b.followUpDays;
    if (days !== undefined && !(Array.isArray(days) && days.length <= 6 && days.every((d) => Number.isInteger(d) && d >= -30 && d <= 90))) {
      throw new ValidationError("Follow-ups must be up to 6 day offsets between -30 and 90");
    }
    const upi = str(b, "upiId", { max: 80 });
    if (upi && !/^[\w.-]{2,}@[a-zA-Z][\w.-]{1,}$/.test(upi)) throw new ValidationError("UPI ID doesn't look right (e.g. firm@okhdfcbank)");
    const keyId = str(b, "razorpayKeyId", { max: 60 });
    if (keyId && !/^rzp_(test|live)_\w+$/.test(keyId)) throw new ValidationError("Razorpay key ID starts with rzp_test_ or rzp_live_");
    const secret = (k: string) => {
      const v = str(b, k, { max: 200 });
      return v === undefined ? undefined : v === null ? null : encryptSecret(v);
    };

    const data = defined({
      firmName: str(b, "firmName", { max: 160 }),
      address: str(b, "address", { max: 600 }),
      stateCode,
      gstin,
      pan,
      gstRegistered: bool(b, "gstRegistered"),
      invoicePrefix: prefix ?? undefined,
      paymentTermsDays: terms as number | undefined,
      defaultHourlyRate: rupees(b, "defaultHourlyRate", { allowZero: true }) ?? undefined,
      bankDetails: str(b, "bankDetails", { max: 600 }),
      upiId: upi,
      followUpDays: days === undefined ? undefined : [...new Set(days as number[])].sort((a, z) => a - z),
      razorpayKeyId: keyId,
      razorpayKeySecretEnc: secret("razorpayKeySecret"),
      razorpayWebhookSecretEnc: secret("razorpayWebhookSecret"),
    });
    const firmId = fid(req);
    const saved = await prisma.billingProfile.upsert({ where: { firmId }, create: { firmId, ...data }, update: data });
    res.json(profileOut(saved));
  })
);

/* ---------- Summary ---------- */

billingRouter.get(
  "/summary",
  handle(async (req, res) => {
    const c = ctx(req);
    res.json(await receivablesSummary(c.firmId, c.timeZone, spaceVisibleWhere(c)));
  })
);

/* ---------- Invoices ---------- */

type Out = Invoice & { lines?: InvoiceLine[] };
function invoiceOut(inv: Out, today: string) {
  const { razorpayLinkId: _hidden, ...rest } = inv;
  const open = (OPEN_STATUSES as readonly string[]).includes(inv.status);
  return {
    ...rest,
    lines: inv.lines?.slice().sort((a, b) => a.position - b.position),
    balance: inv.status === "void" ? 0n : inv.total - inv.amountPaid,
    overdue: open && !!inv.dueDate && ymdOf(inv.dueDate) < today,
  };
}


const STATUS_FILTERS = ["draft", "unpaid", "overdue", "paid", "void", "all"] as const;

billingRouter.get(
  "/invoices",
  handle(async (req, res) => {
    const c = ctx(req);
    const q = req.query as Record<string, string | undefined>;
    const filter = oneOf(q, "status", STATUS_FILTERS) ?? "all";
    const today = todayIn(c.timeZone);
    const where = {
      firmId: c.firmId,
      ...(q.clientId ? { clientId: q.clientId } : {}),
      ...(q.spaceId ? { spaceId: q.spaceId } : {}),
      ...(filter === "draft" ? { status: "draft" } : {}),
      ...(filter === "unpaid" ? { status: { in: [...OPEN_STATUSES] } } : {}),
      ...(filter === "overdue" ? { status: { in: [...OPEN_STATUSES] }, dueDate: { lt: new Date(`${today}T00:00:00Z`) } } : {}),
      ...(filter === "paid" ? { status: "paid" } : {}),
      ...(filter === "void" ? { status: "void" } : {}),
    };
    const rows = await prisma.invoice.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PAGE + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      include: { client: { select: { id: true, name: true } }, space: { select: { id: true, name: true } } },
    });
    const page = rows.slice(0, PAGE);
    res.json({
      invoices: page.map((i) => invoiceOut(i, today)),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
    });
  })
);

const SOURCE_TYPES = ["reminder", "time", "expense", "fee"] as const;

billingRouter.post(
  "/invoices",
  idempotent,
  handle(async (req, res) => {
    const c = ctx(req);
    const b = req.body ?? {};
    const spaceId = str(b, "spaceId", { max: 40 }) ?? null;
    if (spaceId && !(await prisma.space.findFirst({ where: { id: spaceId, ...spaceVisibleWhere(c) }, select: { id: true } }))) {
      throw new NotFoundError("Space not found");
    }
    const clientId = (await resolveClientId(c.firmId, b.clientId)) ?? null;
    let sources: "all" | { type: SourceType; id: string }[] = [];
    if (b.sources === "all") sources = "all";
    else if (Array.isArray(b.sources)) {
      if (b.sources.length > 500) throw new ValidationError("Too many items");
      sources = b.sources.map((s: Record<string, unknown>) => ({
        type: oneOf(s, "type", SOURCE_TYPES, true)!,
        id: str(s, "id", { max: 40, required: true })!,
      }));
    }
    if (!spaceId && sources !== "all" && sources.length) throw new ValidationError("Billing work needs a spaceId");
    const inv = await createDraft(c.firmId, c.timeZone, { spaceId, clientId, sources: spaceId ? sources : [] });
    res.status(201).json(await loadOut(c, inv.id));
  })
);

async function loadOut(c: { firmId: string; timeZone: string }, id: string) {
  const inv = await prisma.invoice.findFirst({
    where: { id, firmId: c.firmId },
    include: {
      lines: true,
      client: { select: { id: true, name: true, type: true, email: true } },
      space: { select: { id: true, name: true } },
      allocations: { orderBy: { createdAt: "asc" }, include: { payment: true } },
      followUps: { orderBy: { dueAt: "asc" } },
    },
  });
  if (!inv) throw new NotFoundError("Invoice not found");
  const profile = await getProfile(c.firmId);
  const today = todayIn(c.timeZone);
  const retainer = inv.clientId ? await retainerBalance(prisma, c.firmId, inv.clientId) : 0n;
  return {
    ...invoiceOut(inv, today),
    snapshot: await snapshotFor(inv),
    retainerAvailable: retainer,
    razorpayConfigured: razorpayConfigured(profile),
  };
}

billingRouter.get(
  "/invoices/:id",
  handle<{ id: string }>(async (req, res) => {
    res.json(await loadOut(ctx(req), req.params.id));
  })
);

function parseLines(raw: unknown): LineInput[] {
  if (!Array.isArray(raw) || raw.length > 200) throw new ValidationError("lines must be a list of up to 200 lines");
  return raw.map((l: Record<string, unknown>, i) => {
    const q = l.quantity ?? 1;
    if (typeof q !== "number" || !(q > 0) || q > 100_000) throw new ValidationError(`Line ${i + 1}: quantity must be more than zero`);
    return {
      id: typeof l.id === "string" ? l.id : undefined,
      kind: oneOf(l, "kind", ["fee", "time", "expense"] as const) ?? "fee",
      description: str(l, "description", { max: 300, required: true })!,
      quantity: Math.round(q * 1000),
      rate: rupees(l, "rate", { required: true, allowZero: true })!,
      taxable: bool(l, "taxable") ?? true,
    };
  });
}

billingRouter.patch(
  "/invoices/:id",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const b = req.body ?? {};
    const pos = str(b, "placeOfSupply", { max: 2 });
    if (pos && !GST_STATES[pos]) throw new ValidationError("Unknown state code");
    await updateDraft(c.firmId, req.params.id, defined({
      clientId: await resolveClientId(c.firmId, b.clientId),
      issueDate: date(b, "issueDate"),
      dueDate: date(b, "dueDate"),
      taxMode: oneOf(b, "taxMode", TAX_MODES),
      placeOfSupply: pos,
      notes: str(b, "notes", { max: 2000 }),
      lines: b.lines === undefined ? undefined : parseLines(b.lines),
    }));
    res.json(await loadOut(c, req.params.id));
  })
);

billingRouter.delete(
  "/invoices/:id",
  handle<{ id: string }>(async (req, res) => {
    await deleteDraft(fid(req), req.params.id);
    res.json({ success: true });
  })
);

billingRouter.post(
  "/invoices/:id/issue",
  idempotent,
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    await issueInvoice(c.firmId, c.timeZone, req.params.id);
    res.json(await loadOut(c, req.params.id));
  })
);

billingRouter.post(
  "/invoices/:id/void",
  handle<{ id: string }>(async (req, res) => {
    await voidInvoice(fid(req), req.params.id, str(req.body ?? {}, "reason", { max: 300 }) ?? null);
    res.json(await loadOut(ctx(req), req.params.id));
  })
);

billingRouter.get(
  "/invoices/:id/pdf",
  handle<{ id: string }>(async (req, res) => {
    const inv = await prisma.invoice.findFirst({ where: { id: req.params.id, firmId: fid(req) }, include: { lines: true } });
    if (!inv) throw new NotFoundError("Invoice not found");
    const pdf = await renderInvoicePdf(inv, await snapshotFor(inv), inv.razorpayLinkUrl);
    const name = inv.number ? `Invoice ${inv.number.replace(/\//g, "-")}.pdf` : "Draft invoice.pdf";
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `${req.query.download ? "attachment" : "inline"}; filename="${name}"`);
    res.send(pdf);
  })
);

billingRouter.post(
  "/invoices/:id/send",
  handle<{ id: string }>(async (req, res) => {
    const r = await sendInvoice(ctx(req), req.params.id, req.query.dryRun === "1", req.body?.edits);
    res.json(r);
  })
);

billingRouter.post(
  "/invoices/:id/payment-link",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const inv = await prisma.invoice.findFirst({ where: { id: req.params.id, firmId: c.firmId } });
    if (!inv) throw new NotFoundError("Invoice not found");
    if (!(OPEN_STATUSES as readonly string[]).includes(inv.status)) throw new ValidationError("Issue the invoice first.");
    const link = await createPaymentLink(await getProfile(c.firmId), inv, await snapshotFor(inv));
    await prisma.invoice.update({ where: { id: inv.id }, data: { razorpayLinkId: link.id, razorpayLinkUrl: link.url } });
    res.json(await loadOut(c, inv.id));
  })
);

billingRouter.post(
  "/invoices/:id/apply-retainer",
  handle<{ id: string }>(async (req, res) => {
    const max = rupees(req.body ?? {}, "amount") ?? undefined;
    await applyRetainer(fid(req), req.params.id, max);
    res.json(await loadOut(ctx(req), req.params.id));
  })
);

/* ---------- Payments ---------- */

const METHODS = ["bank", "upi", "cash", "cheque", "other"] as const;

billingRouter.get(
  "/payments",
  handle(async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const rows = await prisma.payment.findMany({
      where: { firmId: fid(req), ...(q.clientId ? { clientId: q.clientId } : {}) },
      orderBy: [{ date: "desc" }, { id: "desc" }],
      take: PAGE + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      include: { client: { select: { id: true, name: true } }, allocations: { include: { invoice: { select: { id: true, number: true } } } } },
    });
    const page = rows.slice(0, PAGE);
    res.json({
      payments: page.map((p) => ({ ...p, unallocated: p.amount - p.allocations.reduce((s, a) => s + a.amount, 0n) })),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
    });
  })
);

billingRouter.post(
  "/payments",
  idempotent,
  handle(async (req, res) => {
    const firmId = fid(req);
    const b = req.body ?? {};
    const result = await recordPayment(firmId, {
      clientId: (await resolveClientId(firmId, b.clientId)) ?? null,
      invoiceId: str(b, "invoiceId", { max: 40 }) ?? null,
      amount: rupees(b, "amount", { required: true })!,
      date: date(b, "date", true)!,
      method: oneOf(b, "method", METHODS) ?? "bank",
      reference: str(b, "reference", { max: 120 }) ?? null,
    });
    res.status(201).json(result);
  })
);

billingRouter.delete(
  "/payments/:id",
  handle<{ id: string }>(async (req, res) => {
    await deletePayment(fid(req), req.params.id);
    res.json({ success: true });
  })
);

/* ---------- Clients' balances ---------- */

billingRouter.get(
  "/clients/:id",
  handle<{ id: string }>(async (req, res) => {
    const c = ctx(req);
    const firmId = c.firmId;
    const clientId = await resolveClientId(firmId, req.params.id);
    const today = todayIn(c.timeZone);
    const [open, retainer, habits, invoices] = await Promise.all([
      prisma.invoice.findMany({ where: { firmId, clientId: clientId!, status: { in: [...OPEN_STATUSES] } }, select: { total: true, amountPaid: true, dueDate: true } }),
      retainerBalance(prisma, firmId, clientId!),
      daysToPayByClient(firmId, [clientId!]),
      prisma.invoice.findMany({ where: { firmId, clientId: clientId! }, orderBy: { createdAt: "desc" }, take: 20 }),
    ]);
    const outstanding = open.reduce((s, i) => s + i.total - i.amountPaid, 0n);
    const overdue = open.filter((i) => i.dueDate && ymdOf(i.dueDate) < today).reduce((s, i) => s + i.total - i.amountPaid, 0n);
    res.json({
      outstanding,
      overdue,
      retainer,
      usualDaysToPay: habits.get(clientId!)?.days ?? null,
      invoices: invoices.map((i) => invoiceOut(i, today)),
    });
  })
);

/* ---------- Follow-ups ---------- */

billingRouter.post(
  "/follow-ups/:id/send",
  handle<{ id: string }>(async (req, res) => {
    res.json(await sendFollowUp(ctx(req), req.params.id, req.query.dryRun === "1", req.body?.edits));
  })
);

billingRouter.post(
  "/follow-ups/:id/skip",
  handle<{ id: string }>(async (req, res) => {
    await skipFollowUp(fid(req), req.params.id);
    res.json({ success: true });
  })
);
