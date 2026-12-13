"use client";

import { useEffect, useRef, useState } from "react";
import { Checkbox, GroupedSection, Icons, button } from "./ui";
import { ReminderSheet } from "./MatterSheets";
import { useMe } from "./MeProvider";
import { Avatar } from "./TeamSheet";
import { KIND_LABEL, api, formatDue, isOverdue, type Reminder, type ReminderKind, type Task } from "@/lib/matter";
import type { OpenSource } from "./ChatPanel";

const KIND_ICON_TINT: Record<ReminderKind, string> = {
  deadline: "bg-[#ff9500]",
  hearing: "bg-[#af52de]",
  followup: "bg-brand-500",
  other: "bg-[#8e8e93]",
};

export default function RemindersPanel({ spaceId, onOpenSource }: { spaceId: string; onOpenSource: OpenSource }) {
  const [reminders, setReminders] = useState<Reminder[] | null>(null);
  const { me } = useMe();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [version, setVersion] = useState(0);
  const [sheet, setSheet] = useState<{ reminder?: Reminder } | null>(null);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    let ignore = false;
    Promise.all([api<Reminder[]>(`/spaces/${spaceId}/reminders`), api<Task[]>(`/spaces/${spaceId}/tasks`)])
      .then(([r, t]) => {
        if (ignore) return;
        setReminders(r);
        setTasks(t);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [spaceId, version]);

  const reload = () => setVersion((v) => v + 1);

  async function setDone(r: Reminder, done: boolean) {
    // Optimistic: the row moves immediately, the server confirms.
    setReminders((list) => list?.map((x) => (x.id === r.id ? { ...x, status: done ? "done" : "open" } : x)) ?? null);
    await api(`/spaces/${spaceId}/reminders/${r.id}/${done ? "complete" : "reopen"}`, { method: "POST" }).catch(reload);
  }

  async function dismiss(r: Reminder) {
    setReminders((list) => list?.filter((x) => x.id !== r.id) ?? null);
    await api(`/spaces/${spaceId}/reminders/${r.id}/dismiss`, { method: "POST" }).catch(reload);
  }

  if (!reminders) {
    return (
      <div className="mx-auto max-w-3xl space-y-2 rounded-[12px] bg-white p-4">
        <div className="skeleton h-4 w-1/3" />
        <div className="skeleton h-4 w-2/3" />
      </div>
    );
  }

  // Others' reminders show their initials; yours don't.
  const suggested = reminders.filter((r) => r.status === "suggested");
  const open = reminders.filter((r) => r.status === "open");
  const overdue = open.filter((r) => isOverdue(r));
  const upcoming = open.filter((r) => !isOverdue(r));
  const done = reminders.filter((r) => r.status === "done").reverse();

  const row = (r: Reminder) => (
    <div key={r.id} className="flex animate-fade-in items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]">
      <Checkbox checked={r.status === "done"} onChange={(c) => setDone(r, c)} label={`Mark "${r.title}" ${r.status === "done" ? "not done" : "done"}`} />
      <button onClick={() => setSheet({ reminder: r })} className="min-w-0 flex-1 text-left">
        <p className={`truncate text-[15px] ${r.status === "done" ? "text-label-3 line-through" : "text-label"}`}>{r.title}</p>
        <p className="mt-0.5 flex items-center gap-1.5 truncate text-[13px] text-label-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_ICON_TINT[r.kind]}`} />
          {KIND_LABEL[r.kind]} ·{" "}
          <span className={isOverdue(r) ? "font-medium text-sys-red" : ""}>{formatDue(r.dueAt, r.allDay)}</span>
          {r.status === "open" && r.alertOffsets.length > 0 && (
            <Icons.Bell className="h-3 w-3 shrink-0 text-label-3" aria-label="Email alert set" />
          )}
        </p>
      </button>
      {r.assignee && r.assignee.id !== me?.id && <Avatar person={r.assignee} size="h-6 w-6 text-[10px]" />}
      <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-6 pb-8">
      <div className="flex justify-end">
        <button onClick={() => setSheet({})} className={button("primary", "sm")}>
          <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> New Reminder
        </button>
      </div>

      {suggested.length > 0 && (
        <GroupedSection
          title={
            <span className="inline-flex items-center gap-1.5">
              <Icons.Sparkles className="h-3.5 w-3.5 text-brand-600" /> Dates found in documents
            </span>
          }
          footer="Only dates written out in full are suggested. Check each against the document before adding it."
        >
          {suggested.map((r) => (
            <div key={r.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-dashed border-label-4" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] text-label">{r.title}</p>
                <p className="truncate text-[13px] text-label-2">
                  {formatDue(r.dueAt, r.allDay)}
                  {r.sourceDocumentId && (
                    <>
                      {" · "}
                      <button
                        onClick={() => onOpenSource({ id: r.sourceDocumentId!, name: r.sourceDocumentName ?? "Document", page: r.sourcePage })}
                        title={r.sourceQuote ?? undefined}
                        className="text-brand-600 hover:text-brand-800"
                      >
                        {r.sourceDocumentName ?? "source"}
                        {r.sourcePage ? `, p.${r.sourcePage}` : ""}
                      </button>
                    </>
                  )}
                </p>
              </div>
              <button onClick={() => dismiss(r)} className={button("ghost", "sm")}>
                Dismiss
              </button>
              <button onClick={() => setSheet({ reminder: r })} className={button("secondary", "sm")}>
                Add
              </button>
            </div>
          ))}
        </GroupedSection>
      )}

      {overdue.length > 0 && (
        <GroupedSection title={<span className="text-sys-red">Overdue</span>}>{overdue.map(row)}</GroupedSection>
      )}

      <GroupedSection title="Upcoming">
        {upcoming.length ? (
          upcoming.map(row)
        ) : (
          <div className="flex flex-col items-center px-6 py-8 text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
              <Icons.Calendar className="h-6 w-6" />
            </span>
            <p className="text-[15px] font-medium text-label">Nothing coming up</p>
            <p className="mt-0.5 text-[13px] text-label-2">Add deadlines, hearings and follow-ups. You get an email before each.</p>
          </div>
        )}
      </GroupedSection>

      {done.length > 0 && (
        <div>
          <button
            onClick={() => setShowDone((s) => !s)}
            aria-expanded={showDone}
            className="mb-1.5 flex items-center gap-1 px-4 text-[13px] uppercase tracking-wide text-label-2 hover:text-label"
          >
            Completed ({done.length})
            <Icons.ChevronDown className={`h-3.5 w-3.5 transition-transform duration-300 ease-spring ${showDone ? "rotate-180" : ""}`} />
          </button>
          {showDone && <GroupedSection>{done.map(row)}</GroupedSection>}
        </div>
      )}

      <TaskList spaceId={spaceId} tasks={tasks} setTasks={setTasks} />

      {sheet && (
        <ReminderSheet
          spaceId={spaceId}
          reminder={sheet.reminder}
          onClose={() => setSheet(null)}
          onSaved={() => {
            setSheet(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

/* ---------- Tasks: a checklist with inline add and drag to reorder ---------- */

function TaskList({
  spaceId,
  tasks,
  setTasks,
}: {
  spaceId: string;
  tasks: Task[];
  setTasks: (update: (t: Task[]) => Task[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const dragId = useRef<string | null>(null);
  const base = `/spaces/${spaceId}/tasks`;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    setDraft("");
    const task = await api<Task>(base, { method: "POST", body: { title } });
    setTasks((t) => [...t, task]);
  }

  async function toggle(task: Task, done: boolean) {
    setTasks((t) => t.map((x) => (x.id === task.id ? { ...x, done } : x)));
    await api(`${base}/${task.id}`, { method: "PATCH", body: { done } });
  }

  async function remove(task: Task) {
    setTasks((t) => t.filter((x) => x.id !== task.id));
    await api(`${base}/${task.id}`, { method: "DELETE" });
  }

  function moveTo(targetId: string) {
    const from = dragId.current;
    if (!from || from === targetId) return;
    setTasks((list) => {
      const next = [...list];
      const i = next.findIndex((t) => t.id === from);
      const j = next.findIndex((t) => t.id === targetId);
      if (i < 0 || j < 0) return list;
      next.splice(j, 0, next.splice(i, 1)[0]);
      return next;
    });
  }

  async function commitOrder() {
    dragId.current = null;
    // This handler is re-created on every render, so `tasks` is the order after the last drag-over.
    await api(`${base}/reorder`, { method: "POST", body: { ids: tasks.map((t) => t.id) } });
  }

  const remaining = tasks.filter((t) => !t.done).length;

  return (
    <GroupedSection title="Tasks" footer={tasks.length ? `${remaining} of ${tasks.length} remaining · drag to reorder` : undefined}>
      {tasks.map((t) => (
        <div
          key={t.id}
          draggable
          onDragStart={(e) => {
            dragId.current = t.id;
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            e.preventDefault();
            moveTo(t.id);
          }}
          onDragEnd={commitOrder}
          className="group flex items-center gap-3 bg-white px-4 py-2.5"
        >
          <Checkbox checked={t.done} onChange={(c) => toggle(t, c)} label={`Mark "${t.title}" ${t.done ? "not done" : "done"}`} />
          <span className={`min-w-0 flex-1 break-words text-[15px] ${t.done ? "text-label-3 line-through" : "text-label"}`}>{t.title}</span>
          <button
            onClick={() => remove(t)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-label-3 opacity-0 transition hover:bg-sys-red-bg hover:text-sys-red focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            aria-label={`Delete task "${t.title}"`}
          >
            <Icons.Trash className="h-4 w-4" />
          </button>
          <Icons.Grip className="h-4 w-4 shrink-0 cursor-grab text-label-4" />
        </div>
      ))}
      <form onSubmit={add} className="flex items-center gap-3 px-4 py-2">
        <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-brand-600">
          <Icons.Plus className="h-4 w-4" strokeWidth={2.4} />
        </span>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="New task"
          aria-label="New task"
          maxLength={300}
          className="h-8 min-w-0 flex-1 bg-transparent text-[15px] text-label placeholder:text-label-3 focus:outline-none"
        />
      </form>
    </GroupedSection>
  );
}
