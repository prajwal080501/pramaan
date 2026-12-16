import type { ClientType } from "./matter";

/** Billing types and helpers. Money from the API is paise (integer); requests send rupees. */

export type InvoiceStatus = "draft" | "issued" | "partially_paid" | "paid" | "void";
export type TaxMode = "none" | "forward" | "reverse_charge";
export type FeeKind = "fixed" | "per_appearance" | "hourly" | "retainer";
export type SourceType = "reminder" | "time" | "expense" | "fee";
export type PaymentMethod = "bank" | "upi" | "cash" | "cheque" | "razorpay" | "other";

export interface InvoiceLine {
  id: string;
  position: number;
  kind: "fee" | "time" | "expense";
  description: string;
  sacCode: string | null;
  /** Thousandths. */
  quantity: number;
  rate: number;
  amount: number;
  taxable: boolean;
  sourceType: SourceType | null;
  sourceId: string | null;
}

export interface Snapshot {
  firm: { name: string; address: string | null; gstin: string | null; pan: string | null; stateCode: string | null; bankDetails: string | null; upiId: string | null; gstRegistered: boolean };
  client: { name: string; type: string; contactPerson: string | null; email: string | null; phone: string | null; address: string | null; gstin: string | null; stateCode: string | null } | null;
  matter: { name: string; matterNumber: string | null; court: string | null; caseNumber: string | null } | null;
}

export interface InvoiceSummary {
  id: string;
  number: string | null;
  status: InvoiceStatus;
  clientId: string | null;
  spaceId: string | null;
  issueDate: string | null;
  dueDate: string | null;
  total: number;
  amountPaid: number;
  balance: number;
  overdue: boolean;
  createdAt: string;
  /** When it was last emailed to the client. */
  sentAt?: string | null;
  client?: { id: string; name: string } | null;
  space?: { id: string; name: string } | null;
}

export interface Payment {
  id: string;
  date: string;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
}

export interface InvoiceDetail extends InvoiceSummary {
  taxMode: TaxMode;
  placeOfSupply: string | null;
  notes: string | null;
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  sentAt: string | null;
  voidReason: string | null;
  razorpayLinkUrl: string | null;
  lines: InvoiceLine[];
  snapshot: Snapshot;
  client: { id: string; name: string; type: ClientType; email: string | null } | null;
  allocations: { id: string; amount: number; createdAt: string; payment: Payment }[];
  followUps: { id: string; dueAt: string; status: "pending" | "ready" | "sent" | "skipped"; sentAt: string | null }[];
  retainerAvailable: number;
  razorpayConfigured: boolean;
}

export interface Sourced {
  sourceDocumentId: string | null;
  sourceDocumentName?: string | null;
  sourcePage: number | null;
  sourceQuote: string | null;
}

export interface FeeItem extends Sourced {
  id: string;
  label: string;
  kind: FeeKind;
  amount: number;
  status: "active" | "suggested";
  billed: boolean;
}

export interface TimeEntry {
  id: string;
  date: string;
  minutes: number;
  description: string;
  rate: number;
  billable: boolean;
  billed: boolean;
}

export interface Expense extends Sourced {
  id: string;
  date: string;
  description: string;
  amount: number;
  status: "active" | "suggested";
  billed: boolean;
}

export interface UnbilledItem {
  sourceType: SourceType;
  sourceId: string;
  kind: "fee" | "time" | "expense";
  date: string | null;
  description: string;
  quantity: number;
  rate: number;
  amount: number;
  taxable: boolean;
  needsRate: boolean;
}

export interface SpaceBilling {
  /** Staff: only their own time entries are returned. */
  limited?: boolean;
  fees: FeeItem[];
  time: TimeEntry[];
  expenses: Expense[];
  unbilled: UnbilledItem[];
  unbilledTotal: number;
  invoices: InvoiceSummary[];
  hourlyRate: number;
}

export interface BillingProfile {
  firmName: string | null;
  address: string | null;
  stateCode: string | null;
  gstin: string | null;
  pan: string | null;
  gstRegistered: boolean;
  invoicePrefix: string;
  paymentTermsDays: number;
  defaultHourlyRate: number;
  bankDetails: string | null;
  upiId: string | null;
  followUpDays: number[];
  razorpayKeyId: string | null;
  razorpayConfigured: boolean;
  razorpayKeySecretSet: boolean;
  razorpayWebhookSecretSet: boolean;
  webhookUrl: string;
}

export type AgingBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";

export interface ReceivablesSummary {
  outstanding: number;
  overdue: number;
  collectedThisMonth: number;
  unbilled: number;
  aging: Record<AgingBucket, number>;
  dso: number | null;
  openInvoices: number;
  attention: {
    id: string;
    number: string | null;
    clientId: string | null;
    clientName: string | null;
    matterName: string | null;
    dueDate: string | null;
    balance: number;
    daysOverdue: number;
    usualDaysToPay: number | null;
    expectedPayment: string | null;
    laterThanUsual: boolean;
  }[];
  readyFollowUps: { id: string; dueAt: string; invoiceId: string; number: string | null; balance: number; dueDate: string | null; clientName: string | null; clientEmail: string | null }[];
  unbilledMatters: { spaceId: string; name: string; clientName: string | null; amount: number; items: number; needsRate: number }[];
}

export interface ClientBilling {
  outstanding: number;
  overdue: number;
  retainer: number;
  usualDaysToPay: number | null;
  invoices: InvoiceSummary[];
}

export interface EmailPreview {
  email: { to: string[]; cc: string[]; subject: string; text: string; replyTo?: string };
  /** Who it will come from: the user's Gmail if connected, else Pramaan's address. */
  from?: { gmail: string | null; fallback: string };
  attachment?: string;
  sent: boolean;
}

/* ---------- Formatting ---------- */

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
/** Paise → "₹1,23,456" (paise shown only when not whole rupees). */
export const money = (paise: number) => inr.format(paise / 100);
/** Paise → rupees for an input value. */
export const toRupees = (paise: number) => (paise / 100).toString();

/** A calendar date stored as UTC midnight → "15 Jan 2027". */
export const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
export const isoDay = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: "Draft",
  issued: "Unpaid",
  partially_paid: "Part paid",
  paid: "Paid",
  void: "Void",
};

/** Status label, accounting for overdue. */
export function statusOf(inv: Pick<InvoiceSummary, "status" | "overdue">): { label: string; tone: "gray" | "blue" | "orange" | "green" | "red" } {
  if (inv.overdue) return { label: "Overdue", tone: "red" };
  const tone = { draft: "gray", issued: "blue", partially_paid: "orange", paid: "green", void: "gray" } as const;
  return { label: STATUS_LABEL[inv.status], tone: tone[inv.status] };
}

export const TAX_MODE_LABEL: Record<TaxMode, string> = {
  none: "No GST",
  forward: "GST charged",
  reverse_charge: "Reverse charge",
};

export const FEE_KIND_LABEL: Record<FeeKind, string> = {
  fixed: "Fixed fee",
  per_appearance: "Per hearing",
  hourly: "Per hour",
  retainer: "Retainer",
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  bank: "Bank transfer",
  upi: "UPI",
  cash: "Cash",
  cheque: "Cheque",
  razorpay: "Razorpay",
  other: "Other",
};

export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands",
  "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};
export const STATE_OPTIONS = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));

/** "1 h 30 min". */
export function fmtMinutes(m: number) {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return [h ? `${h} h` : "", r ? `${r} min` : ""].filter(Boolean).join(" ") || "0 min";
}

/** Quantity (thousandths) for display: "1.5". */
export const fmtQty = (q: number) => {
  const v = q / 1000;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "");
};
