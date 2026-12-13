import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ValidationError } from "../validate.js";

/**
 * Stored secrets (each firm's Razorpay key and webhook secrets, users' Gmail refresh tokens) are
 * encrypted with AES-256-GCM.
 * The key comes from APP_ENCRYPTION_KEY (any long random string; hashed to 32 bytes).
 * Format: base64(iv[12] | tag[16] | ciphertext).
 */

function key(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (!raw || raw.length < 16) throw new ValidationError("Set APP_ENCRYPTION_KEY on the server first.");
  return createHash("sha256").update(raw).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString("base64");
}

export function decryptSecret(stored: string): string {
  const b = Buffer.from(stored, "base64");
  const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
