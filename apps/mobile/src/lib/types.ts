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
  firm: { id: string; name: string } | null;
  role: string | null;
  permissions: string[];
  firms: { id: string; name: string; role: string }[];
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
