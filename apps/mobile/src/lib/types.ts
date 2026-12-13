/** Shapes returned by the API (see apps/api/src/routes). Only the fields the app uses. */

export type Outcome = "adjourned" | "heard" | "reserved" | "disposed" | "not_reached";
export type Intent = "adjournment" | "outcome" | "reminder" | "note";

export const OUTCOME_LABEL: Record<Outcome, string> = {
  adjourned: "Adjourned",
  heard: "Heard",
  reserved: "Reserved",
  disposed: "Disposed",
  not_reached: "Not reached",
};

export interface Me {
  id: string;
  email: string;
  name: string | null;
  timezone: string;
  emailReminders: boolean;
  morningBrief: boolean;
  firm: { id: string; name: string } | null;
  role: string | null;
  permissions: string[];
  firms: { id: string; name: string; role: string }[];
  /** Gmail address invitations are sent from, when connected. */
  gmailSender?: string | null;
  /** Google is set up on the server, so Gmail can be connected. */
  googleAvailable?: boolean;
}

export interface Matter {
  id: string;
  name: string;
  matterNumber: string | null;
  caseNumber: string | null;
  court: string | null;
  status: string;
  client: { id: string; name: string } | null;
  _count: { documents: number; messages: number };
  nextReminder: { id: string; title: string; kind: string; dueAt: string; allDay: boolean } | null;
  overdueReminders: number;
}

export type ParseStatus = "pending" | "parsing" | "chunking" | "done" | "failed";

export interface DocumentRow {
  id: string;
  name: string;
  version: number;
  parseStatus: ParseStatus;
  parseError: string | null;
  createdAt: string;
  summary: string | null;
  suggestedQuestions: string[] | null;
  versionCount: number;
  pending: { id: string; version: number; parseStatus: ParseStatus; parseError: string | null } | null;
}

export interface Citation {
  sourceId: string;
  documentId: string;
  docName: string;
  page: number | null;
  snippet: string;
  status?: "current" | "outdated" | "deleted";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  redacted?: boolean;
}

interface DiarySpace {
  id: string;
  name: string;
  matterNumber: string | null;
  caseNumber: string | null;
  court: string | null;
  judge: string | null;
  client: { id: string; name: string } | null;
}

export interface DiaryReminder {
  id: string;
  title: string;
  kind: string;
  dueAt: string;
  allDay: boolean;
  status: "open" | "done";
  outcome: Outcome | null;
  space: DiarySpace;
}

export interface Hearing extends DiaryReminder {
  lastTime: { date: string; text: string } | null;
  outcomeNote: { id: string; text: string } | null;
}

export interface DiaryNote {
  id: string;
  date: string;
  kind: "note" | "outcome";
  text: string;
  author: { id: string; name: string | null; email: string } | null;
  space: { id: string; name: string } | null;
}

export interface DiaryDay {
  date: string;
  today: string;
  courts: { court: string; hearings: Hearing[] }[];
  hearingCount: number;
  pending: Hearing[];
  due: { overdue: DiaryReminder[]; today: DiaryReminder[] };
  notes: DiaryNote[];
}

export interface CaptureMatch {
  id: string;
  name: string;
  matterNumber: string | null;
  caseNumber: string | null;
  hearing: { id: string; title: string; dueAt: string; allDay: boolean } | null;
}

export interface CapturePreview {
  text: string;
  intent: Intent;
  outcome?: Outcome;
  date?: string;
  time?: string;
  purpose?: string;
  today: string;
  matches: CaptureMatch[];
}

/* ---------- Matter details (GET /spaces/:id/matter, parties, reminders, tasks) ---------- */

export type MatterStatus = "open" | "on_hold" | "closed";
export const MATTER_STATUS_LABEL: Record<MatterStatus, string> = { open: "Open", on_hold: "On hold", closed: "Closed" };

export interface MatterDetail {
  id: string;
  name: string;
  matterNumber: string | null;
  client: { id: string; name: string; type: ClientType } | null;
  practiceArea: string | null;
  status: MatterStatus;
  description: string | null;
  court: string | null;
  caseNumber: string | null;
  judge: string | null;
  restricted: boolean;
}

export type PartyRole = "client" | "opposing_party" | "opposing_counsel" | "our_counsel" | "witness" | "expert" | "other";
export const PARTY_ROLE_LABEL: Record<PartyRole, string> = {
  client: "Client",
  opposing_party: "Opposing party",
  opposing_counsel: "Opposing counsel",
  our_counsel: "Our counsel",
  witness: "Witness",
  expert: "Expert",
  other: "Other",
};

export interface Party {
  id: string;
  role: PartyRole;
  name: string;
  organisation: string | null;
  email: string | null;
  phone: string | null;
  status: "active" | "suggested";
  sourceDocumentName?: string | null;
  sourcePage: number | null;
}

export type ReminderKind = "deadline" | "hearing" | "followup" | "other";
export const KIND_LABEL: Record<ReminderKind, string> = { deadline: "Deadline", hearing: "Hearing", followup: "Follow-up", other: "Other" };

export interface Reminder {
  id: string;
  title: string;
  notes: string | null;
  kind: ReminderKind;
  dueAt: string;
  allDay: boolean;
  status: "open" | "done" | "suggested";
  sourceDocumentName?: string | null;
  sourcePage: number | null;
  assignee?: { id: string; name: string | null; email: string } | null;
}

export interface Task {
  id: string;
  title: string;
  done: boolean;
}

/* ---------- Clients ---------- */

export type ClientType = "individual" | "organisation";
export const CLIENT_TYPE_LABEL: Record<ClientType, string> = { individual: "Individual", organisation: "Organisation" };

export interface Client {
  id: string;
  name: string;
  type: ClientType;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  gstin: string | null;
  notes: string | null;
}

export interface ClientListItem extends Client {
  matters: number;
  openMatters: number;
  overdueReminders: number;
}

export interface ClientDetail extends Client {
  matters: { id: string; name: string; matterNumber: string | null; status: MatterStatus; court: string | null; caseNumber: string | null; overdueReminders: number }[];
  reminders: { id: string; title: string; kind: ReminderKind; dueAt: string; allDay: boolean; spaceId: string; spaceName: string }[];
}

/* ---------- Team ---------- */

export type Role = "admin" | "lawyer" | "staff" | "accounts";
export const ROLES: Role[] = ["admin", "lawyer", "staff", "accounts"];
export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", lawyer: "Lawyer", staff: "Staff", accounts: "Accounts" };
export const ROLE_HINT: Record<Role, string> = {
  admin: "Everything, including team and billing settings",
  lawyer: "Matters, documents, chat and billing",
  staff: "Matters, documents, diary and their own time; no billing",
  accounts: "Billing and clients; matter details without documents or chat",
};

export interface Member {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  you: boolean;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  expired: boolean;
  inviteUrl?: string;
  /** Gmail address it went from; null when Pramaan's email service sent it. */
  sentFrom?: string | null;
}

export interface TeamInfo {
  firm: { id: string; name: string };
  role: Role;
  members: Member[];
  invitations: Invitation[];
}

/* ---------- Billing (money is paise) ---------- */

export type InvoiceStatus = "draft" | "issued" | "partially_paid" | "paid" | "void";
export type PaymentMethod = "bank" | "upi" | "cash" | "cheque" | "razorpay" | "other";
export const METHOD_LABEL: Record<PaymentMethod, string> = { bank: "Bank", upi: "UPI", cash: "Cash", cheque: "Cheque", razorpay: "Razorpay", other: "Other" };

export interface InvoiceSummary {
  id: string;
  number: string | null;
  status: InvoiceStatus;
  issueDate: string | null;
  dueDate: string | null;
  total: number;
  amountPaid: number;
  balance: number;
  overdue: boolean;
  createdAt: string;
  client?: { id: string; name: string } | null;
  space?: { id: string; name: string } | null;
}

export interface InvoiceDetail extends InvoiceSummary {
  subtotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  notes: string | null;
  voidReason: string | null;
  lines: { id: string; description: string; quantity: number; rate: number; amount: number; kind: "fee" | "time" | "expense" }[];
  client: { id: string; name: string; email: string | null } | null;
  allocations: { id: string; amount: number; payment: { id: string; date: string; method: PaymentMethod; reference: string | null } }[];
}

export function invoiceStatus(inv: Pick<InvoiceSummary, "status" | "overdue">): { label: string; tone: "gray" | "blue" | "orange" | "green" | "red" } {
  if (inv.overdue) return { label: "Overdue", tone: "red" };
  const map = {
    draft: ["Draft", "gray"],
    issued: ["Unpaid", "blue"],
    partially_paid: ["Part paid", "orange"],
    paid: ["Paid", "green"],
    void: ["Void", "gray"],
  } as const;
  const [label, tone] = map[inv.status];
  return { label, tone };
}

export interface ReceivablesSummary {
  outstanding: number;
  overdue: number;
  collectedThisMonth: number;
  unbilled: number;
  openInvoices: number;
  unbilledMatters: { spaceId: string; name: string; clientName: string | null; amount: number; items: number }[];
}

export interface SpaceBilling {
  limited?: boolean;
  fees: { id: string; label: string; kind: string; amount: number; status: "active" | "suggested"; billed: boolean }[];
  time: { id: string; date: string; minutes: number; description: string; rate: number; billable: boolean; billed: boolean }[];
  expenses: { id: string; date: string; description: string; amount: number; status: "active" | "suggested"; billed: boolean }[];
  unbilledTotal: number;
  unbilled: { sourceId: string; description: string; amount: number; needsRate: boolean }[];
  invoices: InvoiceSummary[];
  hourlyRate: number;
}
