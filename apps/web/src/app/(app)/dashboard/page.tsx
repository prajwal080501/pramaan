"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CreateSpaceModal from "@/components/CreateSpaceModal";
import { GroupedSection, Icons, SegmentedControl, StatusDot, btnIcon, btnPrimary, useConfirm } from "@/components/ui";
import {
  KIND_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  api,
  formatDue,
  isOverdue,
  type MatterStatus,
  type ReminderKind,
  type UpcomingReminder,
} from "@/lib/matter";

interface Space {
  id: string;
  name: string;
  createdAt: string;
  matterNumber: string | null;
  clientName: string | null;
  status: MatterStatus;
  _count: { documents: number; messages: number };
  nextReminder: { id: string; title: string; kind: ReminderKind; dueAt: string; allDay: boolean } | null;
  overdueReminders: number;
}

type Filter = MatterStatus | "all";

/** App-icon style tiles in Apple system colours, picked per space so each keeps its colour. */
const ACCENTS = [
  "from-[#5ac8fa] to-[#0a84ff]",
  "from-[#5fd47a] to-[#28a745]",
  "from-[#ffb340] to-[#ff8a00]",
  "from-[#ff7a85] to-[#ff375f]",
  "from-[#a78bfa] to-[#7d5cf0]",
  "from-[#4fd1c5] to-[#14a39a]",
];
const accentFor = (id: string) => ACCENTS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % ACCENTS.length];

const UPCOMING_DAYS = 7;

export default function DashboardPage() {
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingReminder[]>([]);
  const [filter, setFilter] = useState<Filter>("open");
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const confirm = useConfirm();

  useEffect(() => {
    let ignore = false;
    Promise.all([
      api<Space[]>("/spaces"),
      api<{ reminders: UpcomingReminder[] }>(`/reminders/upcoming?days=${UPCOMING_DAYS}`),
    ])
      .then(([s, u]) => {
        if (ignore) return;
        setSpaces(s);
        setUpcoming(u.reminders);
      })
      .catch(() => {})
      .finally(() => !ignore && setLoading(false));
    return () => {
      ignore = true;
    };
  }, [version]);

  async function handleDelete(space: Space) {
    const ok = await confirm({
      title: `Delete "${space.name}"?`,
      message: "All of its documents, chats, parties and reminders will be permanently deleted.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    await fetch(`/api/spaces/${space.id}`, { method: "DELETE" });
    setSpaces((prev) => prev.filter((s) => s.id !== space.id));
    setUpcoming((prev) => prev.filter((r) => r.space.id !== space.id));
  }

  const counts = {
    open: spaces.filter((s) => s.status === "open").length,
    on_hold: spaces.filter((s) => s.status === "on_hold").length,
    closed: spaces.filter((s) => s.status === "closed").length,
  };
  const shown = filter === "all" ? spaces : spaces.filter((s) => s.status === filter);

  return (
    <div className="animate-fade-in">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-[34px] font-bold leading-tight tracking-tight text-label">Spaces</h1>
          <p className="mt-0.5 text-[15px] text-label-2">One space per matter: its documents, chat, parties and deadlines.</p>
        </div>
        <button onClick={() => setShowModal(true)} className={btnPrimary}>
          <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> New Space
        </button>
      </div>

      {!loading && upcoming.length > 0 && (
        <GroupedSection title="Upcoming" className="mb-8 animate-slide-up">
          {upcoming.slice(0, 6).map((r) => {
            const late = isOverdue(r);
            return (
              <Link
                key={r.id}
                href={`/space/${r.space.id}?tab=reminders`}
                className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]"
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] ${
                    late ? "bg-sys-red-bg text-sys-red" : "bg-brand-50 text-brand-600"
                  }`}
                >
                  <Icons.Calendar className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] text-label">{r.title}</span>
                  <span className="block truncate text-[13px] text-label-2">
                    {KIND_LABEL[r.kind]} · {r.space.name}
                    {r.space.matterNumber ? ` (${r.space.matterNumber})` : ""}
                  </span>
                </span>
                <span className={`shrink-0 text-[13px] ${late ? "font-medium text-sys-red" : "text-label-2"}`}>
                  {late ? "Overdue · " : ""}
                  {formatDue(r.dueAt, r.allDay)}
                </span>
                <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
              </Link>
            );
          })}
        </GroupedSection>
      )}

      {!loading && spaces.length > 0 && (
        <SegmentedControl
          label="Filter spaces by status"
          value={filter}
          onChange={setFilter}
          className="mb-4 w-full sm:w-auto"
          options={[
            { value: "open", label: `Open${counts.open ? ` (${counts.open})` : ""}` },
            { value: "on_hold", label: `On hold${counts.on_hold ? ` (${counts.on_hold})` : ""}` },
            { value: "closed", label: `Closed${counts.closed ? ` (${counts.closed})` : ""}` },
            { value: "all", label: "All" },
          ]}
        />
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-[14px] bg-white p-4 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
              <div className="flex items-center gap-3">
                <div className="skeleton h-11 w-11 rounded-[11px]" />
                <div className="flex-1">
                  <div className="skeleton mb-2 h-4 w-2/3" />
                  <div className="skeleton h-3 w-1/2" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : spaces.length === 0 ? (
        <div className="flex animate-slide-up flex-col items-center rounded-[14px] bg-white px-6 py-16 text-center shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-brand-50 text-brand-600">
            <Icons.Layers className="h-8 w-8" />
          </span>
          <h2 className="text-[20px] font-semibold text-label">No Spaces</h2>
          <p className="mb-6 mt-1 max-w-sm text-[15px] text-label-2">
            Create a space for a matter, add its PDFs, and ask questions. Every answer links back to the page it came from.
          </p>
          <button onClick={() => setShowModal(true)} className={btnPrimary}>
            <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> Create Your First Space
          </button>
        </div>
      ) : shown.length === 0 ? (
        <p className="rounded-[14px] bg-white px-6 py-10 text-center text-[15px] text-label-2 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
          No {filter === "on_hold" ? "on-hold" : filter} spaces.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((space, i) => (
            <div
              key={space.id}
              style={{ animationDelay: `${i * 40}ms` }}
              className="group relative animate-slide-up rounded-[14px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)] transition-[box-shadow,transform] duration-300 ease-spring hover:shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_24px_rgb(0_0_0/0.08)] active:scale-[0.99]"
            >
              <Link href={`/space/${space.id}`} className="flex items-start gap-3 rounded-[14px] p-4 pr-12">
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-b text-white shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.06)] ${accentFor(space.id)}`}
                >
                  <Icons.Layers className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[17px] font-semibold text-label">{space.name}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 truncate text-[13px] text-label-2">
                    <StatusDot tone={STATUS_TONE[space.status]} />
                    {STATUS_LABEL[space.status]}
                    {space.matterNumber && <> · {space.matterNumber}</>}
                    {space.clientName && <> · {space.clientName}</>}
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] text-label-2">
                    {space._count.documents} {space._count.documents === 1 ? "document" : "documents"} ·{" "}
                    {space._count.messages} {space._count.messages === 1 ? "message" : "messages"}
                  </span>
                  {(space.overdueReminders > 0 || space.nextReminder) && (
                    <span className="mt-2 flex items-center gap-1.5 truncate text-[13px]">
                      {space.overdueReminders > 0 ? (
                        <span className="font-medium text-sys-red">
                          {space.overdueReminders} overdue
                        </span>
                      ) : (
                        space.nextReminder && (
                          <>
                            <Icons.Calendar className="h-3.5 w-3.5 shrink-0 text-brand-600" />
                            <span className="truncate text-label">
                              {space.nextReminder.title} · {formatDue(space.nextReminder.dueAt, space.nextReminder.allDay)}
                            </span>
                          </>
                        )
                      )}
                    </span>
                  )}
                </span>
              </Link>
              <button
                onClick={() => handleDelete(space)}
                className={`${btnIcon} absolute right-3 top-4 text-label-3 hover:bg-sys-red-bg hover:text-sys-red`}
                aria-label={`Delete ${space.name}`}
                title="Delete space"
              >
                <Icons.Trash className="h-[17px] w-[17px]" />
              </button>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <CreateSpaceModal
          onClose={() => setShowModal(false)}
          onCreated={() => {
            setShowModal(false);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}
