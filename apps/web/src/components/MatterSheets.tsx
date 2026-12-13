"use client";

import { useMembers } from "./useMembers";
import { useMe } from "./MeProvider";
import { personName } from "@/lib/team";

import { useState, type ReactNode } from "react";
import {
  Checkbox,
  FormError,
  GroupedSection,
  Modal,
  ModalHeader,
  SegmentedControl,
  SheetFooter,
  Spinner,
  Toggle,
  btnPrimary,
  btnSecondary,
  button,
  rowInputClass,
  useConfirm,
} from "./ui";
import {
  ALERT_CHOICES,
  KINDS,
  KIND_LABEL,
  ROLES,
  ROLE_LABEL,
  api,
  toHm,
  toYmd,
  type Party,
  type PartyRole,
  type Reminder,
  type ReminderKind,
} from "@/lib/matter";

/** One labelled row of a sheet form (label left, control right), iOS Settings style. */
export function FormRow({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-4 px-4 py-1.5">
      <label htmlFor={htmlFor} className="w-28 shrink-0 text-[15px] text-label">
        {label}
      </label>
      {children}
    </div>
  );
}

export const selectClass = `${rowInputClass} cursor-pointer appearance-none text-brand-600 [text-align-last:right]`;
export const textareaClass =
  "block w-full resize-none bg-transparent px-4 py-3 text-[15px] text-label placeholder:text-label-3 focus:outline-none";

/** Source line for a suggestion: the quote it came from and where. */
export function SourceNote({ item }: { item: { sourceQuote: string | null; sourceDocumentName?: string | null; sourcePage: number | null } }) {
  if (!item.sourceQuote) return null;
  return (
    <p className="mt-3 rounded-[10px] bg-brand-50 px-3.5 py-2.5 text-[13px] leading-snug text-brand-800">
      Found in {item.sourceDocumentName ?? "a document"}
      {item.sourcePage ? `, page ${item.sourcePage}` : ""}: <span className="italic">“{item.sourceQuote}”</span>
    </p>
  );
}

/* ---------- Party sheet: add, edit, or confirm a suggestion ---------- */

export function PartySheet({
  spaceId,
  party,
  onClose,
  onSaved,
}: {
  spaceId: string;
  /** Existing party (edit) or suggestion (confirm); undefined to add. */
  party?: Party;
  onClose: () => void;
  onSaved: () => void;
}) {
  const confirming = party?.status === "suggested";
  const [form, setForm] = useState({
    name: party?.name ?? "",
    role: (party?.role ?? "client") as PartyRole,
    organisation: party?.organisation ?? "",
    email: party?.email ?? "",
    phone: party?.phone ?? "",
    address: party?.address ?? "",
    notes: party?.notes ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const path = `/spaces/${spaceId}/parties`;
      if (!party) await api(path, { method: "POST", body: form });
      else if (confirming) await api(`${path}/${party.id}/confirm`, { method: "POST", body: form });
      else await api(`${path}/${party.id}`, { method: "PATCH", body: form });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  }

  async function remove() {
    if (!party) return;
    const ok = await confirm({ title: `Delete ${party.name}?`, confirmLabel: "Delete", destructive: true });
    if (!ok) return;
    await api(`/spaces/${spaceId}/parties/${party.id}`, { method: "DELETE" });
    onSaved();
  }

  return (
    <Modal onClose={onClose} className="max-w-lg">
      <ModalHeader title={!party ? "New Party" : confirming ? "Add Suggested Party" : "Edit Party"} onClose={onClose} />
      <form onSubmit={save}>
        <div className="max-h-[65vh] overflow-y-auto bg-grouped px-4 py-4">
          <FormError message={error} />
          <GroupedSection>
            <FormRow label="Name" htmlFor="p-name">
              <input id="p-name" autoFocus required value={form.name} onChange={set("name")} placeholder="Full name" className={rowInputClass} />
            </FormRow>
            <FormRow label="Role" htmlFor="p-role">
              <select id="p-role" value={form.role} onChange={set("role")} className={selectClass}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </FormRow>
            <FormRow label="Organisation" htmlFor="p-org">
              <input id="p-org" value={form.organisation} onChange={set("organisation")} placeholder="Company or firm" className={rowInputClass} />
            </FormRow>
          </GroupedSection>
          <GroupedSection className="mt-5">
            <FormRow label="Email" htmlFor="p-email">
              <input id="p-email" type="email" value={form.email} onChange={set("email")} placeholder="name@example.com" className={rowInputClass} />
            </FormRow>
            <FormRow label="Phone" htmlFor="p-phone">
              <input id="p-phone" type="tel" value={form.phone} onChange={set("phone")} placeholder="+91 98765 43210" className={rowInputClass} />
            </FormRow>
            <FormRow label="Address" htmlFor="p-address">
              <input id="p-address" value={form.address} onChange={set("address")} placeholder="Optional" className={rowInputClass} />
            </FormRow>
          </GroupedSection>
          <GroupedSection className="mt-5" title="Notes">
            <textarea value={form.notes} onChange={set("notes")} rows={3} placeholder="Anything worth remembering" className={textareaClass} aria-label="Notes" />
          </GroupedSection>
          {party && <SourceNote item={party} />}
        </div>
        <SheetFooter>
          {party && !confirming && (
            <button type="button" onClick={remove} className={`${button("destructive")} mr-auto`}>
              Delete
            </button>
          )}
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving || !form.name.trim()} className={btnPrimary}>
            {saving && <Spinner />}
            {confirming ? "Add" : "Save"}
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}

/* ---------- Reminder sheet: add, edit, or confirm a suggestion ---------- */

export function ReminderSheet({
  spaceId,
  reminder,
  defaultKind = "deadline",
  onClose,
  onSaved,
}: {
  spaceId: string;
  reminder?: Reminder;
  defaultKind?: ReminderKind;
  onClose: () => void;
  onSaved: () => void;
}) {
  const confirming = reminder?.status === "suggested";
  const [title, setTitle] = useState(reminder?.title ?? "");
  const [kind, setKind] = useState<ReminderKind>(reminder?.kind ?? defaultKind);
  const [allDay, setAllDay] = useState(reminder?.allDay ?? false);
  // Lazy initialisers: "tomorrow" is computed once when the sheet opens, not on every render.
  const [day, setDay] = useState(() => toYmd(reminder ? new Date(reminder.dueAt) : new Date(Date.now() + 86_400_000)));
  const [time, setTime] = useState(() => (reminder && !reminder.allDay ? toHm(new Date(reminder.dueAt)) : "10:00"));
  const [alerts, setAlerts] = useState<number[]>(reminder?.alertOffsets ?? [1440, 0]);
  const [notes, setNotes] = useState(reminder?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();
  const members = useMembers();
  const { me } = useMe();
  // Empty means "me" (the API assigns a new reminder to whoever adds it).
  const [assigneeId, setAssigneeId] = useState(reminder?.assigneeId ?? "");

  const toggleAlert = (m: number) => setAlerts((a) => (a.includes(m) ? a.filter((x) => x !== m) : [...a, m]));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const due = allDay ? null : new Date(`${day}T${time}`);
    if (!day || (due && Number.isNaN(due.getTime()))) {
      setError("Choose a valid date and time");
      return;
    }
    setSaving(true);
    setError("");
    const body = {
      title,
      kind,
      notes,
      alertOffsets: alerts,
      allDay,
      ...(assigneeId ? { assigneeId } : {}),
      ...(allDay ? { date: day } : { dueAt: due!.toISOString() }),
    };
    try {
      const path = `/spaces/${spaceId}/reminders`;
      if (!reminder) await api(path, { method: "POST", body });
      else if (confirming) await api(`${path}/${reminder.id}/confirm`, { method: "POST", body });
      else await api(`${path}/${reminder.id}`, { method: "PATCH", body });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  }

  async function remove() {
    if (!reminder) return;
    const ok = await confirm({ title: `Delete "${reminder.title}"?`, confirmLabel: "Delete", destructive: true });
    if (!ok) return;
    await api(`/spaces/${spaceId}/reminders/${reminder.id}`, { method: "DELETE" });
    onSaved();
  }

  const heading = !reminder ? (defaultKind === "hearing" ? "New Hearing" : "New Reminder") : confirming ? "Add Suggested Date" : "Edit Reminder";

  return (
    <Modal onClose={onClose} className="max-w-lg">
      <ModalHeader title={heading} onClose={onClose} />
      <form onSubmit={save}>
        <div className="max-h-[65vh] overflow-y-auto bg-grouped px-4 py-4">
          <FormError message={error} />
          <GroupedSection>
            <div className="px-4 py-1.5">
              <input
                autoFocus
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Title, e.g. File written statement"
                aria-label="Title"
                className="h-9 w-full bg-transparent text-[17px] text-label placeholder:text-label-3 focus:outline-none"
              />
            </div>
            <div className="px-4 py-2.5">
              <SegmentedControl
                label="Kind"
                value={kind}
                onChange={setKind}
                className="w-full"
                options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
              />
            </div>
          </GroupedSection>

          <GroupedSection className="mt-5">
            <FormRow label="All-day">
              <span className="flex flex-1 justify-end">
                <Toggle checked={allDay} onChange={setAllDay} label="All-day" />
              </span>
            </FormRow>
            <FormRow label="Date" htmlFor="r-date">
              <input id="r-date" type="date" required value={day} onChange={(e) => setDay(e.target.value)} className={rowInputClass} />
            </FormRow>
            {!allDay && (
              <FormRow label="Time" htmlFor="r-time">
                <input id="r-time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} className={rowInputClass} />
              </FormRow>
            )}
            {members.length > 1 && (
              <FormRow label="Assigned to" htmlFor="r-assignee">
                <select id="r-assignee" value={assigneeId || me?.id || ""} onChange={(e) => setAssigneeId(e.target.value)} className={selectClass}>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.you ? `${personName(m)} (me)` : personName(m)}
                    </option>
                  ))}
                </select>
              </FormRow>
            )}
          </GroupedSection>

          <GroupedSection
            className="mt-5"
            title="Email alerts"
            footer={allDay ? "All-day reminders are due at 9:00 AM in your time zone." : undefined}
          >
            {ALERT_CHOICES.map((c) => (
              <label key={c.minutes} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4">
                <span className="text-[15px] text-label">{c.label}</span>
                <Checkbox checked={alerts.includes(c.minutes)} onChange={() => toggleAlert(c.minutes)} label={c.label} />
              </label>
            ))}
          </GroupedSection>

          <GroupedSection className="mt-5" title="Notes">
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="Optional" className={textareaClass} aria-label="Notes" />
          </GroupedSection>
          {reminder && <SourceNote item={reminder} />}
        </div>
        <SheetFooter>
          {reminder && !confirming && (
            <button type="button" onClick={remove} className={`${button("destructive")} mr-auto`}>
              Delete
            </button>
          )}
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving || !title.trim()} className={btnPrimary}>
            {saving && <Spinner />}
            {confirming ? "Add" : "Save"}
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}
