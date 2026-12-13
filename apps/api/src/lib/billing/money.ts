import { ValidationError } from "../validate.js";

/**
 * Money is paise in a BigInt everywhere on the server. Requests send rupees as a number or a
 * string ("15000", "1,50,000.50"); responses send paise as a number (see the JSON replacer in
 * src/index.ts). Max 10^13 paise (₹1 lakh crore) keeps every value well inside Number range.
 */

const MAX = 10n ** 13n;

/** Rupees (number or string) to paise. Null/empty → null; undefined → undefined. */
export function rupees(body: Record<string, unknown>, key: string, opts: { required?: boolean; allowZero?: boolean } = {}) {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (opts.required) throw new ValidationError(`${key} is required`);
    return v === undefined ? undefined : null;
  }
  const p = toPaise(v);
  if (p === null) throw new ValidationError(`${key} must be an amount in rupees, e.g. 15000 or 1500.50`);
  if (p < 0n || (!opts.allowZero && p === 0n)) throw new ValidationError(`${key} must be more than zero`);
  if (p > MAX) throw new ValidationError(`${key} is too large`);
  return p;
}

export function toPaise(v: unknown): bigint | null {
  const s = typeof v === "number" ? (Number.isFinite(v) ? v.toFixed(2) : "") : typeof v === "string" ? v.replace(/[,\s₹]/g, "") : "";
  const m = /^(-?)(\d{1,14})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const p = BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -p : p;
}

/** "₹1,23,456.50" (Indian grouping). */
export function formatINR(paise: bigint | number): string {
  const p = BigInt(paise);
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const r = (abs / 100n).toString();
  const ps = (abs % 100n).toString().padStart(2, "0");
  const last3 = r.slice(-3);
  const rest = r.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}₹${rest ? `${rest},${last3}` : last3}${ps === "00" ? "" : `.${ps}`}`;
}

/** Round half up: value × numerator / denominator, all BigInt. */
export const mulDiv = (v: bigint, num: bigint, den: bigint) => (v * num * 2n + den) / (den * 2n);
