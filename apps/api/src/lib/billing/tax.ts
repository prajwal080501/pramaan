import { mulDiv } from "./money.js";

/**
 * GST on legal services, as defaults the user can change on each invoice (the settings sheet
 * says to confirm them with a CA):
 *  - none:            firm not registered, or an exempt supply (e.g. to an individual).
 *  - forward:         18% GST charged by the firm: CGST 9% + SGST 9% within the firm's state,
 *                     IGST 18% across states.
 *  - reverse_charge:  no GST on the invoice; the business client pays it (RCM note printed).
 * Disbursements (expense lines, taxable=false) are never taxed.
 */

export const TAX_MODES = ["none", "forward", "reverse_charge"] as const;
export type TaxMode = (typeof TAX_MODES)[number];
export const SAC_LEGAL = "998211";

export interface Totals {
  subtotal: bigint;
  taxable: bigint;
  cgst: bigint;
  sgst: bigint;
  igst: bigint;
  total: bigint;
}

export function computeTotals(
  lines: { amount: bigint; taxable: boolean }[],
  mode: TaxMode,
  firmState: string | null,
  placeOfSupply: string | null
): Totals {
  const subtotal = lines.reduce((s, l) => s + l.amount, 0n);
  const taxable = lines.filter((l) => l.taxable).reduce((s, l) => s + l.amount, 0n);
  let cgst = 0n, sgst = 0n, igst = 0n;
  if (mode === "forward" && taxable > 0n) {
    if (firmState && placeOfSupply && firmState !== placeOfSupply) igst = mulDiv(taxable, 18n, 100n);
    else {
      cgst = mulDiv(taxable, 9n, 100n);
      sgst = cgst;
    }
  }
  return { subtotal, taxable, cgst, sgst, igst, total: subtotal + cgst + sgst + igst };
}

/** Default mode for a new invoice. */
export function defaultTaxMode(gstRegistered: boolean, client: { type: string } | null): TaxMode {
  if (!gstRegistered) return "none";
  return client?.type === "organisation" ? "reverse_charge" : "none";
}

/** GST state codes, for the place-of-supply picker and invoice text. */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands",
  "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
