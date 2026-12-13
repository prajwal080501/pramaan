import { createHmac, timingSafeEqual } from "node:crypto";
import type { BillingProfile, Invoice } from "@prisma/client";
import { ConflictError, ValidationError } from "../validate.js";
import { decryptSecret } from "./secrets.js";
import type { Snapshot } from "./invoices.js";

/**
 * Razorpay Payment Links, per firm (each firm uses its own Razorpay account and keys).
 * The link's reference_id is the invoice id; the webhook (routes/webhooks.ts) records the
 * payment when Razorpay reports `payment_link.paid`.
 */

const API = process.env.RAZORPAY_API_URL ?? "https://api.razorpay.com/v1";

export function razorpayConfigured(p: BillingProfile) {
  return !!(p.razorpayKeyId && p.razorpayKeySecretEnc);
}

export async function createPaymentLink(profile: BillingProfile, inv: Invoice, snapshot: Snapshot) {
  if (!razorpayConfigured(profile)) throw new ValidationError("Add your Razorpay keys in Billing settings first.");
  const balance = inv.total - inv.amountPaid;
  if (balance <= 0n) throw new ConflictError("Nothing is due on this invoice.");
  const auth = Buffer.from(`${profile.razorpayKeyId}:${decryptSecret(profile.razorpayKeySecretEnc!)}`).toString("base64");
  const client = snapshot.client;
  const res = await fetch(`${API}/payment_links`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: Number(balance),
      currency: "INR",
      accept_partial: false,
      reference_id: inv.id,
      description: `Invoice ${inv.number}`.slice(0, 2048),
      customer: client ? { name: client.name, email: client.email ?? undefined, contact: client.phone ?? undefined } : undefined,
      // The firm sends the invoice email itself (approve-to-send); Razorpay stays quiet.
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: { invoiceId: inv.id, invoiceNumber: inv.number ?? "" },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; short_url?: string; error?: { description?: string } };
  if (!res.ok || !body.id || !body.short_url) {
    throw new ValidationError(`Razorpay refused the payment link: ${body.error?.description ?? res.status}`);
  }
  return { id: body.id, url: body.short_url };
}

/** X-Razorpay-Signature is hex HMAC-SHA256 of the raw request body with the webhook secret. */
export function verifyWebhookSignature(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
