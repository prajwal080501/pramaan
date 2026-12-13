import express, { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { ConflictError } from "../lib/validate.js";
import { decryptSecret } from "../lib/billing/secrets.js";
import { verifyWebhookSignature } from "../lib/billing/razorpay.js";
import { recordPayment } from "../lib/billing/invoices.js";

/**
 * Razorpay webhook, one URL per firm (/api/webhooks/razorpay/:firmId) because each firm has its
 * own Razorpay account and webhook secret. No session: the HMAC signature over the raw body is
 * the authentication. A replayed event finds Payment.externalId taken and records nothing.
 */

export const webhooksRouter = Router();

interface RazorpayEvent {
  event?: string;
  payload?: {
    payment_link?: { entity?: { reference_id?: string } };
    payment?: { entity?: { id?: string; amount?: number; method?: string; created_at?: number } };
  };
}

webhooksRouter.post("/razorpay/:firmId", express.raw({ type: "*/*", limit: "256kb" }), async (req, res) => {
  const profile = await prisma.billingProfile.findUnique({ where: { firmId: req.params.firmId } });
  if (!profile?.razorpayWebhookSecretEnc || !Buffer.isBuffer(req.body)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (!verifyWebhookSignature(req.body, req.get("X-Razorpay-Signature"), decryptSecret(profile.razorpayWebhookSecretEnc))) {
    res.status(400).json({ error: "Bad signature" });
    return;
  }

  let event: RazorpayEvent;
  try {
    event = JSON.parse(req.body.toString("utf8")) as RazorpayEvent;
  } catch {
    res.status(400).json({ error: "Bad JSON" });
    return;
  }
  if (event.event !== "payment_link.paid") {
    res.json({ ignored: true });
    return;
  }

  const invoiceId = event.payload?.payment_link?.entity?.reference_id;
  const pay = event.payload?.payment?.entity;
  if (!invoiceId || !pay?.id || !Number.isInteger(pay.amount) || pay.amount! <= 0) {
    res.status(400).json({ error: "Missing payment details" });
    return;
  }
  const firmId = profile.firmId;
  const inv = await prisma.invoice.findFirst({ where: { id: invoiceId, firmId }, select: { id: true, clientId: true } });
  if (!inv) {
    res.json({ ignored: true });
    return;
  }
  if (await prisma.payment.findUnique({ where: { externalId: pay.id } })) {
    res.json({ duplicate: true });
    return;
  }

  const base = {
    clientId: inv.clientId,
    amount: BigInt(pay.amount!),
    date: pay.created_at ? new Date(pay.created_at * 1000) : new Date(),
    method: "razorpay",
    reference: pay.id,
    externalId: pay.id,
  };
  try {
    await recordPayment(firmId, { ...base, invoiceId: inv.id });
  } catch (err) {
    if (err instanceof ConflictError) {
      // Paid or voided meanwhile: keep the money as the client's retainer balance.
      await recordPayment(firmId, { ...base, invoiceId: null }).catch((e) => {
        if (!String(e?.code).startsWith("P2002")) throw e;
      });
    } else if ((err as { code?: string }).code === "P2002") {
      res.json({ duplicate: true });
      return;
    } else throw err;
  }
  res.json({ recorded: true });
});
