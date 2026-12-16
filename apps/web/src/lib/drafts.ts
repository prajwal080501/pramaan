/** Drafts: letters, emails and notes, written in Pramaan or by an AI assistant (see the API's lib/drafts.ts). */

export type DraftKind = "email" | "letter" | "note";
export type DraftStatus = "draft" | "sending" | "sent";

export interface DraftAttachment {
  id: string;
  type: "document" | "invoice" | "file";
  name: string;
  size?: number;
  missing?: boolean;
  /** The current document version, or the invoice. */
  targetId?: string;
}

interface DraftBase {
  id: string;
  kind: DraftKind;
  origin: "user" | "ai";
  assistant: string | null;
  shared: boolean;
  mine: boolean;
  author: { id: string; name: string } | null;
  title: string;
  to: string[];
  cc: string[];
  subject: string | null;
  status: DraftStatus;
  sentAt: string | null;
  sentFrom: string | null;
  seenAt: string | null;
  spaceId: string | null;
  clientId: string | null;
  space: { id: string; name: string } | null;
  client: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface DraftListItem extends DraftBase {
  excerpt: string;
  attachmentCount: number;
}

export interface Draft extends DraftBase {
  body: string;
  attachments: DraftAttachment[];
}

export interface DraftList {
  drafts: DraftListItem[];
  counts: { drafts: number; sent: number };
}

export const KIND_LABEL: Record<DraftKind, string> = { email: "Email", letter: "Letter", note: "Note" };

/** "just now", "5m", "3h", "Tue", "12 Dec". */
export function ago(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const s = Math.max(0, (now - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 6 * 86400) return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(d);
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(d);
}

export const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** An AI draft the author hasn't opened yet. */
export const isNew = (d: DraftBase) => d.origin === "ai" && d.mine && !d.seenAt && d.status === "draft";

/** Files a draft can carry from the device (matches the API). */
export const ATTACH_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.rtf,.odt,.png,.jpg,.jpeg,.heic";
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
