/** Types, labels, date helpers and a fetch wrapper for matter details, parties, reminders and tasks. */

export type MatterStatus = "open" | "on_hold" | "closed";

export interface Matter {
  id: string;
  name: string;
  createdAt: string;
  matterNumber: string | null;
  clientId: string | null;
  client: ClientRef | null;
  practiceArea: string | null;
  status: MatterStatus;
  openedAt: string | null;
  description: string | null;
  court: string | null;
  caseNumber: string | null;
  judge: string | null;
  /** Restricted matters are seen only by members, the creator (userId) and admins. */
  restricted: boolean;
  userId: string | null;
  members: { user: { id: string; name: string | null; email: string } }[];
}

export type ClientType = "individual" | "organisation";

export interface ClientRef {
  id: string;
  name: string;
  type: ClientType;
}

export interface Client extends ClientRef {
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  taxId: string | null;
  gstin: string | null;
  stateCode: string | null;
  notes: string | null;
  createdAt: string;
}

/** A row of GET /clients. */
export interface ClientListItem extends Client {
  matters: number;
  openMatters: number;
  overdueReminders: number;
}

/** GET /clients/:id */
export interface ClientDetail extends Client {
  matters: {
    id: string;
    name: string;
    matterNumber: string | null;
    status: MatterStatus;
    court: string | null;
    caseNumber: string | null;
    nextReminder: { id: string; title: string; kind: ReminderKind; dueAt: string; allDay: boolean } | null;
    overdueReminders: number;
  }[];
  reminders: { id: string; title: string; kind: ReminderKind; dueAt: string; allDay: boolean; spaceId: string; spaceName: string }[];
}

export const CLIENT_TYPE_LABEL: Record<ClientType, string> = { individual: "Individual", organisation: "Organisation" };

/** Up to two initials for avatars. */
export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter((w) => /^[\p{L}\p{N}]/u.test(w))
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

export type PartyRole = "client" | "opposing_party" | "opposing_counsel" | "our_counsel" | "witness" | "expert" | "other";

interface Sourced {
  sourceDocumentId: string | null;
  sourceDocumentName?: string | null;
  sourcePage: number | null;
  sourceQuote: string | null;
}

export interface Party extends Sourced {
  id: string;
  role: PartyRole;
  name: string;
  organisation: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  status: "active" | "suggested";
}

export type ReminderKind = "deadline" | "hearing" | "followup" | "other";

export interface Reminder extends Sourced {
  id: string;
  title: string;
  notes: string | null;
  kind: ReminderKind;
  dueAt: string;
  allDay: boolean;
  alertOffsets: number[];
  status: "open" | "done" | "suggested";
  completedAt: string | null;
  assigneeId: string | null;
  assignee?: { id: string; name: string | null; email: string } | null;
}

export interface Task {
  id: string;
  title: string;
  done: boolean;
  position: number;
}

export interface UpcomingReminder {
  id: string;
  title: string;
  kind: ReminderKind;
  dueAt: string;
  allDay: boolean;
  space: { id: string; name: string; matterNumber: string | null };
}

export const STATUS_LABEL: Record<MatterStatus, string> = { open: "Open", on_hold: "On hold", closed: "Closed" };
export const STATUS_TONE = { open: "green", on_hold: "orange", closed: "gray" } as const;

export const ROLE_LABEL: Record<PartyRole, string> = {
  client: "Client",
  opposing_party: "Opposing party",
  opposing_counsel: "Opposing counsel",
  our_counsel: "Our counsel",
  witness: "Witness",
  expert: "Expert",
  other: "Other",
};
export const ROLES = Object.keys(ROLE_LABEL) as PartyRole[];

export const KIND_LABEL: Record<ReminderKind, string> = {
  deadline: "Deadline",
  hearing: "Hearing",
  followup: "Follow-up",
  other: "Other",
};
export const KINDS = Object.keys(KIND_LABEL) as ReminderKind[];

/** Alert choices offered in the reminder sheet (minutes before the due time). */
export const ALERT_CHOICES: { minutes: number; label: string }[] = [
  { minutes: 0, label: "At time of event" },
  { minutes: 60, label: "1 hour before" },
  { minutes: 1440, label: "1 day before" },
  { minutes: 10080, label: "1 week before" },
];

/* ---------- Dates ---------- */

const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD in the browser's local time (for <input type="date">). */
export const toYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** HH:MM in the browser's local time (for <input type="time">). */
export const toHm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Today", "Tomorrow", "Yesterday", "Mon 16 Dec", plus the time unless all-day. */
export function formatDue(iso: string, allDay: boolean): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86_400_000);
  const day =
    days === 0
      ? "Today"
      : days === 1
        ? "Tomorrow"
        : days === -1
          ? "Yesterday"
          : d.toLocaleDateString(undefined, {
              weekday: Math.abs(days) < 7 ? "short" : undefined,
              day: "numeric",
              month: "short",
              year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
            });
  return allDay ? day : `${day}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

export const isOverdue = (r: { dueAt: string; status?: string }) =>
  (r.status === undefined || r.status === "open") && new Date(r.dueAt).getTime() < Date.now();

/* ---------- Fetch ---------- */

/** JSON request; throws an Error carrying the API's message on failure. */
export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}
