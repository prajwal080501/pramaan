"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ShareWithClient } from "../ClientUpdate";
import { useRouter, useSearchParams } from "next/navigation";
import { useMe } from "../MeProvider";
import { Avatar } from "../TeamSheet";
import { useCapture } from "./QuickCapture";
import { VoiceButton } from "./VoiceButton";
import { useIsMac } from "../QuickCreate";
import { ComingUp, DateTakingPicker, LoadLegend, MiniMonth, MonthView } from "./Calendar";
import { Checkbox, EmptyRow, GroupedSection, Icons, SegmentedControl, Spinner, button, btnIcon, useConfirm } from "../ui";
import { api } from "@/lib/matter";
import {
  DIARY_CHANGED,
  LOAD_LABEL,
  OUTCOME_LABEL,
  addDays,
  addMonths,
  dayLabel,
  loadLevel,
  postOnce,
  relativeDay,
  timeOf,
  type DiaryDay,
  type DiaryNote,
  type DiaryReminder,
  type Hearing,
  type Outcome,
  type Scope,
} from "@/lib/diary";

/**
 * The diary, shaped around a litigator's day. Day view: a summary with how much of the board has
 * an outcome, hearings still waiting for one, the court board (today's next hearing marked), what
 * is due, and notes; beside it a month shaded by load and the days coming up. Month view: the
 * whole month at a glance, for spotting crunch weeks. Recording an adjournment opens a calendar
 * that shows how full each day already is, so a date can be taken in court on the spot.
 * Keys: ←/→ move, T today, D day, M month. Mine/Firm switches between mine and everyone's.
 */

const SCOPE_KEY = "verbatix.diaryScope";
const scopeListeners = new Set<() => void>();
function useScope(): [Scope, (s: Scope) => void] {
  const scope = useSyncExternalStore(
    (fn) => {
      scopeListeners.add(fn);
      return () => scopeListeners.delete(fn);
    },
    () => (localStorage.getItem(SCOPE_KEY) === "mine" ? "mine" : "firm"),
    () => "firm" as Scope
  );
  return [
    scope,
    (s) => {
      localStorage.setItem(SCOPE_KEY, s);
      scopeListeners.forEach((fn) => fn());
    },
  ];
}

type View = "day" | "month";
/** Most recent hearings without an outcome shown before "Show all": the backlog shouldn't bury today's board. */
const PENDING_SHOWN = 3;

const isYmd = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export default function DiaryView() {
  const router = useRouter();
  const params = useSearchParams();
  const asked = params.get("date");
  const view: View = params.get("view") === "month" ? "month" : "day";
  const [scope, setScope] = useScope();
  const [data, setData] = useState<DiaryDay | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [showAllPending, setShowAllPending] = useState(false);
  const { openCapture, setDay } = useCapture();
  const mac = useIsMac();
  const date = isYmd(asked) ? asked : (data?.today ?? null);

  useEffect(() => {
    let ignore = false;
    api<DiaryDay>(`/diary?date=${isYmd(asked) ? asked : "today"}&scope=${scope}`)
      .then((d) => {
        if (ignore) return;
        setData(d);
        setError("");
      })
      .catch((err) => !ignore && setError(err instanceof Error ? err.message : "Could not load the diary"));
    return () => {
      ignore = true;
    };
  }, [asked, scope, version]);

  useEffect(() => {
    const reload = () => setVersion((v) => v + 1);
    window.addEventListener(DIARY_CHANGED, reload);
    return () => window.removeEventListener(DIARY_CHANGED, reload);
  }, []);

  useEffect(() => {
    setDay(data?.date ?? null);
    return () => setDay(null);
  }, [data?.date, setDay]);

  const go = (d: string, v: View = view) => router.replace(`/diary?date=${d}${v === "month" ? "&view=month" : ""}`, { scroll: false });
  const openDay = (d: string) => go(d, "day");

  useEffect(() => {
    if (!data || !date) return;
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (e.key === "ArrowLeft") go(view === "month" ? addMonths(date!, -1) : addDays(date!, -1));
      else if (e.key === "ArrowRight") go(view === "month" ? addMonths(date!, 1) : addDays(date!, 1));
      else if (k === "t") go(data!.today);
      else if (k === "m") go(date!, "month");
      else if (k === "d") go(date!, "day");
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, date, view]);

  const reload = () => setVersion((v) => v + 1);
  const shown = data && date === data.date ? data : null;
  const outcomeNoteIds = new Set(shown?.courts.flatMap((g) => g.hearings.map((h) => h.outcomeNote?.id)).filter(Boolean));
  const isToday = !!data && date === data.today;

  return (
    <div className="animate-fade-in">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3 pt-2">
        <div className="min-w-0">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight text-label">Diary</h1>
          <p className="mt-0.5 text-[15px] text-label-2">
            {date
              ? view === "month"
                ? "Plan the month: darker days are fuller."
                : dayLabel(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
              : "\u00a0"}
            {date && data && !isToday && (
              <button onClick={() => go(data.today)} className="ml-2 text-brand-600 hover:text-brand-800" title="Today (T)">
                Back to today
              </button>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<View>
            label="Diary view"
            value={view}
            onChange={(v) => date && go(date, v)}
            options={[
              { value: "day", label: "Day" },
              { value: "month", label: "Month" },
            ]}
          />
          <SegmentedControl<Scope>
            label="Whose diary"
            value={scope}
            onChange={setScope}
            options={[
              { value: "mine", label: "Mine" },
              { value: "firm", label: "Firm" },
            ]}
          />
          {view === "day" && (
            <a
              href={date ? `/api/diary/${date}/pdf?scope=${scope}` : undefined}
              target="_blank"
              rel="noreferrer"
              className={button("secondary", "sm")}
              title="Print the day as a PDF"
            >
              <Icons.Printer className="h-4 w-4" /> <span className="hidden sm:inline">Print</span>
            </a>
          )}
          <button onClick={() => openCapture()} className={button("primary", "sm")} title={`Quick Capture (${mac ? "⌘J" : "Ctrl+J"})`}>
            <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> Capture
            <kbd className="ml-1 hidden font-sans text-[11px] text-white/75 sm:inline">{mac ? "⌘J" : "Ctrl+J"}</kbd>
          </button>
        </div>
      </div>

      {error && <p className="mt-6 text-[15px] text-sys-red">{error}</p>}

      {view === "month" && date && data && <MonthView date={date} today={data.today} scope={scope} onPick={openDay} onMonth={(m) => go(m)} />}

      {view === "day" && (
        <div className="lg:grid lg:grid-cols-[264px_minmax(0,1fr)] lg:gap-8">
          {/* Sidebar: where am I in the month, and what's coming */}
          <aside className="hidden lg:block">
            {date && data && (
              <div className="sticky top-20 space-y-6">
                <div className="rounded-[14px] bg-white p-3 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)]">
                  <MiniMonth date={date} today={data.today} scope={scope} onPick={openDay} />
                  <LoadLegend className="mt-3 justify-center" />
                </div>
                <ComingUp from={addDays(date, 1)} today={data.today} scope={scope} onPick={openDay} />
                <p className="px-1 text-[12px] leading-relaxed text-label-3">
                  <kbd className="font-sans">←</kbd> <kbd className="font-sans">→</kbd> days · <kbd className="font-sans">T</kbd> today ·{" "}
                  <kbd className="font-sans">M</kbd> month
                </p>
              </div>
            )}
          </aside>

          <div className="min-w-0">
            <div className="lg:hidden">
              {date && data && <DateStrip date={date} today={data.today} strip={data.date === date ? data.strip : {}} onPick={go} />}
            </div>

            {!shown && !error && (
              <div className="flex justify-center py-16 text-label-3">
                <Spinner className="h-5 w-5" />
              </div>
            )}

            {shown && (
              <div className="mt-4 space-y-6 lg:mt-0">
                <DaySummary day={shown} />

                {shown.pending.length > 0 && (
                  <GroupedSection
                    title={
                      <span className="flex items-center gap-1.5 text-sys-orange">
                        <span className="h-2 w-2 rounded-full bg-sys-orange" />
                        What happened? · {shown.pending.length}
                      </span>
                    }
                    footer="Earlier hearings with no outcome yet. One tap records it and sets the next date."
                  >
                    {shown.pending.slice(0, showAllPending ? undefined : PENDING_SHOWN).map((h) => (
                      <HearingRow key={h.id} h={h} today={shown.today} scope={scope} showDate onChanged={reload} />
                    ))}
                    {shown.pending.length > PENDING_SHOWN && (
                      <button
                        onClick={() => setShowAllPending((v) => !v)}
                        className="flex w-full items-center justify-center gap-1 px-4 py-2.5 text-[14px] font-medium text-brand-600 transition-colors hover:bg-black/[0.02]"
                      >
                        {showAllPending ? "Show fewer" : `Show all ${shown.pending.length}`}
                        <Icons.ChevronRight className={`h-3.5 w-3.5 transition-transform ${showAllPending ? "-rotate-90" : "rotate-90"}`} />
                      </button>
                    )}
                  </GroupedSection>
                )}

                {shown.courts.length === 0 ? (
                  <GroupedSection title="Hearings">
                    <EmptyRow>
                      No hearings {shown.date === shown.today ? "today" : "on this day"}
                      {scope === "mine" ? " assigned to you" : ""}.
                    </EmptyRow>
                  </GroupedSection>
                ) : (
                  shown.courts.map((g) => {
                    const done = g.hearings.filter((h) => h.status === "done").length;
                    return (
                      <GroupedSection
                        key={g.court}
                        title={
                          <span className="flex items-center gap-1.5">
                            <Icons.Scale className="h-3.5 w-3.5" />
                            {g.court}
                          </span>
                        }
                        action={
                          <span className={`text-[12px] tabular-nums ${done === g.hearings.length ? "text-sys-green" : "text-label-3"}`}>
                            {done}/{g.hearings.length} recorded
                          </span>
                        }
                      >
                        {g.hearings.map((h) => (
                          <HearingRow
                            key={h.id}
                            h={h}
                            today={shown.today}
                            scope={scope}
                            isNext={isToday && h.id === nextUp(shown)?.id}
                            onChanged={reload}
                          />
                        ))}
                      </GroupedSection>
                    );
                  })
                )}

                <div className="grid gap-6 xl:grid-cols-2">
                  <DueSection day={shown} onChanged={reload} />
                  <NotesSection date={shown.date} notes={shown.notes.filter((n) => !outcomeNoteIds.has(n.id))} onChanged={reload} />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Today's first hearing still waiting for an outcome: what the lawyer walks into next. */
function nextUp(day: DiaryDay): Hearing | undefined {
  return day.courts
    .flatMap((g) => g.hearings)
    .filter((h) => h.status === "open")
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
}

/* ---------- Day summary: the board at a glance ---------- */

function DaySummary({ day }: { day: DiaryDay }) {
  const hearings = day.courts.flatMap((g) => g.hearings);
  const done = hearings.filter((h) => h.status === "done").length;
  const dueOpen = day.due.today.filter((r) => r.status === "open").length;
  const pct = hearings.length ? done / hearings.length : 0;
  const isToday = day.date === day.today;
  const past = day.date < day.today;
  const level = loadLevel(hearings.length);

  const stats: { n: number; label: string; tone: string }[] = [
    { n: hearings.length, label: hearings.length === 1 ? "hearing" : "hearings", tone: "text-brand-600" },
    { n: day.courts.length, label: day.courts.length === 1 ? "court" : "courts", tone: "text-label" },
    { n: dueOpen, label: "due", tone: "text-sys-orange" },
    ...(isToday ? [{ n: day.due.overdue.length, label: "overdue", tone: "text-sys-red" }] : []),
  ];

  return (
    <div className="flex items-center gap-5 rounded-[14px] bg-white px-5 py-4 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)]">
      {/* Progress ring: how much of the board has an outcome */}
      <div className="relative h-[60px] w-[60px] shrink-0" title={`${done} of ${hearings.length} hearings recorded`}>
        <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--color-fill)" strokeWidth="3.5" />
          {hearings.length > 0 && (
            <circle
              cx="18"
              cy="18"
              r="15.5"
              fill="none"
              stroke={pct === 1 ? "var(--color-sys-green)" : "var(--color-brand-600)"}
              strokeWidth="3.5"
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={`${pct * 100} 100`}
              className="transition-[stroke-dasharray] duration-700 ease-spring"
            />
          )}
        </svg>
        <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">
          {hearings.length > 0 && pct === 1 ? (
            <Icons.Check className="h-5 w-5 text-sys-green" strokeWidth={2.6} />
          ) : (
            <span className="text-[15px] font-bold tabular-nums text-label">
              {done}
              <span className="text-label-3">/{hearings.length}</span>
            </span>
          )}
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold uppercase tracking-wide text-label-2">
          {relativeDay(day.date, day.today)}
          <span className={`rounded-full px-2 py-px text-[11px] normal-case tracking-normal ${["bg-fill text-label-2", "bg-brand-50 text-brand-700", "bg-brand-100 text-brand-800", "bg-brand-200 text-brand-900"][level]}`}>
            {LOAD_LABEL[level]} day
          </span>
        </p>
        <p className="mt-1 text-[15px] text-label-2">
          {hearings.length === 0
            ? past
              ? "Nothing was listed."
              : "Nothing listed. A good day for drafting."
            : pct === 1
              ? "Every hearing has an outcome."
              : isToday || past
                ? `${hearings.length - done} still need an outcome.`
                : "Outcomes can be recorded on the day."}
        </p>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
          {stats.map((s) => (
            <span key={s.label} className="text-[13px] text-label-2">
              <b className={`mr-1 text-[17px] font-bold tabular-nums ${s.n ? s.tone : "text-label-4"}`}>{s.n}</b>
              {s.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------- Date strip ---------- */

function DateStrip({
  date,
  today,
  strip,
  onPick,
}: {
  date: string;
  today: string;
  strip: DiaryDay["strip"];
  onPick: (d: string) => void;
}) {
  const days = Array.from({ length: 29 }, (_, i) => addDays(date, i - 14));
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [date]);

  return (
    <div className="flex items-center gap-1">
      <button onClick={() => onPick(addDays(date, -1))} className={`${btnIcon} text-label-2 hover:bg-black/[0.05]`} aria-label="Previous day" title="Previous day (←)">
        <Icons.ChevronLeft className="h-4 w-4" />
      </button>
      <div className="no-scrollbar flex min-w-0 flex-1 snap-x gap-1 overflow-x-auto py-1" role="listbox" aria-label="Days">
        {days.map((d) => {
          const s = strip[d];
          const active = d === date;
          const isToday = d === today;
          const weekend = [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
          return (
            <button
              key={d}
              ref={active ? selected : undefined}
              role="option"
              aria-selected={active}
              onClick={() => onPick(d)}
              title={dayLabel(d, { weekday: "long", day: "numeric", month: "long" })}
              className={`flex w-12 shrink-0 snap-center flex-col items-center rounded-[12px] py-1.5 transition-colors ${
                active ? "bg-brand-600 text-white shadow-[0_2px_8px_rgb(0_113_227/0.35)]" : "hover:bg-black/[0.04]"
              }`}
            >
              <span className={`text-[11px] font-medium uppercase ${active ? "text-white/80" : weekend ? "text-label-3" : "text-label-2"}`}>
                {dayLabel(d, { weekday: "short" }).slice(0, 3)}
              </span>
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full text-[17px] font-semibold ${
                  !active && isToday ? "text-brand-600 ring-[1.5px] ring-brand-600" : active ? "text-white" : "text-label"
                }`}
              >
                {Number(d.slice(8))}
              </span>
              <span className="mt-0.5 flex h-1.5 gap-0.5" aria-hidden="true">
                {!!s?.hearings && <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-white" : "bg-brand-600"}`} />}
                {!!s?.due && <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-white/80" : "bg-[#ff9500]"}`} />}
                {!!s?.notes && <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-white/60" : "bg-label-4"}`} />}
              </span>
              {s && (s.hearings || s.due) ? (
                <span className="sr-only">
                  {s.hearings} hearings, {s.due} due
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <button onClick={() => onPick(addDays(date, 1))} className={`${btnIcon} text-label-2 hover:bg-black/[0.05]`} aria-label="Next day" title="Next day (→)">
        <Icons.ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

/* ---------- Hearings and one-tap outcomes ---------- */

const chip = (active = false) =>
  `inline-flex h-7 items-center rounded-full px-3 text-[13px] font-medium transition-colors disabled:opacity-40 ${
    active ? "bg-brand-600 text-white" : "bg-fill text-label hover:bg-[#dedee3]"
  }`;

function HearingRow({
  h,
  today,
  scope,
  showDate = false,
  isNext = false,
  onChanged,
}: {
  h: Hearing;
  today: string;
  scope: Scope;
  showDate?: boolean;
  isNext?: boolean;
  onChanged: () => void;
}) {
  const { can } = useMe();
  const confirm = useConfirm();
  const [panel, setPanel] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const s = h.space;
  const done = h.status === "done";

  async function record(outcome: Outcome, extra: { nextDate?: string; note?: string } = {}) {
    setBusy(true);
    setError("");
    try {
      await postOnce(`/diary/hearings/${h.id}/outcome`, { outcome, ...extra });
      setPanel(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function quick(o: Outcome) {
    if (o === "adjourned" || o === "not_reached" || o === "heard") return setPanel(panel === o ? null : o);
    if (o === "disposed" && !(await confirm({ title: `Mark ${s.name} disposed?`, message: "The hearing is marked done with this outcome.", confirmLabel: "Disposed" }))) return;
    void record(o);
  }

  return (
    <div
      className={`relative px-4 py-3 transition-colors ${done ? "bg-black/[0.015]" : ""} ${isNext ? "bg-brand-50/60" : ""}`}
      aria-current={isNext ? "step" : undefined}
    >
      {isNext && <span className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-brand-600" aria-hidden="true" />}
      <div className={`flex items-start gap-3 ${done ? "opacity-70" : ""}`}>
        <div className="w-16 shrink-0 pt-0.5 text-[13px] font-semibold tabular-nums text-label">
          {showDate && <span className="block text-[11px] font-medium text-sys-orange">{relativeDay(new Date(h.dueAt).toLocaleDateString("en-CA"), today)}</span>}
          {isNext && <span className="mb-0.5 block text-[10.5px] font-bold uppercase tracking-wider text-brand-600">Next</span>}
          {timeOf(h)}
        </div>
        <div className="min-w-0 flex-1">
          <Link href={`/space/${s.id}`} className="block truncate text-[15px] font-semibold text-label hover:text-brand-600">
            {s.name}
          </Link>
          <p className="truncate text-[13px] text-label-2">
            {[s.caseNumber || s.matterNumber, s.client?.name, s.judge && `Before ${s.judge}`, h.title !== "Hearing" ? h.title.replace(/^Hearing:\s*/, "") : null]
              .filter(Boolean)
              .join(" · ") || "No case details yet"}
          </p>
          {h.lastTime && !done && (
            <p className="mt-1 text-[13px] text-label-2">
              <span className="text-label-3">Last time ({dayLabel(h.lastTime.date, { day: "numeric", month: "short" })}):</span> {h.lastTime.text}
            </p>
          )}
          {done && (
            <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-sys-green-bg px-2.5 py-0.5 text-[13px] font-medium text-sys-green">
              <Icons.Check className="h-3.5 w-3.5" strokeWidth={2.6} />
              {h.outcomeNote?.text ?? (h.outcome ? OUTCOME_LABEL[h.outcome] : "Done")}
            </p>
          )}
          {done && can("matters") && (
            <div className="mt-1.5">
              <ShareWithClient spaceId={s.id} hearingId={h.id} />
            </div>
          )}
        </div>
        {h.assignee && <Avatar person={h.assignee} size="h-6 w-6 text-[10px]" />}
      </div>

      {!done && can("matters") && (
        <div className="mt-2.5 pl-0 sm:pl-[76px]">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Outcome for ${s.name}`}>
            {(["adjourned", "not_reached", "heard", "reserved", "disposed"] as Outcome[]).map((o) => (
              <button key={o} type="button" disabled={busy} onClick={() => void quick(o)} className={chip(panel === o)}>
                {OUTCOME_LABEL[o]}
              </button>
            ))}
            {busy && <Spinner className="ml-1 h-4 w-4 self-center text-label-3" />}
          </div>
          {panel && <NextDatePanel outcome={panel} base={today} scope={scope} busy={busy} onSave={(x) => void record(panel, x)} onCancel={() => setPanel(null)} />}
          {error && <p className="mt-1.5 text-[13px] text-sys-red">{error}</p>}
        </div>
      )}
    </div>
  );
}

function NextDatePanel({
  outcome,
  base,
  scope,
  busy,
  onSave,
  onCancel,
}: {
  outcome: Outcome;
  base: string;
  scope: Scope;
  busy: boolean;
  onSave: (x: { nextDate?: string; note?: string }) => void;
  onCancel: () => void;
}) {
  const [next, setNext] = useState("");
  const [note, setNote] = useState("");
  const required = outcome === "adjourned";
  const picks: [string, string][] = [
    ["+1 week", addDays(base, 7)],
    ["+2 weeks", addDays(base, 14)],
    ["+1 month", addMonths(base, 1)],
  ];
  return (
    <form
      className="mt-2.5 animate-slide-up rounded-[12px] bg-fill-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (required && !next) return;
        onSave({ nextDate: next || undefined, note: note.trim() || undefined });
      }}
    >
      <p className="mb-2 text-[12px] font-medium uppercase tracking-wide text-label-2">
        Next date{!required && <span className="normal-case tracking-normal text-label-3"> (optional)</span>}
        <span className="ml-1.5 normal-case tracking-normal text-label-3">· numbers are hearings already listed</span>
      </p>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
        <DateTakingPicker base={base} value={next} scope={scope} onChange={setNext} />
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap gap-1.5">
            {picks.map(([label, d]) => (
              <button key={label} type="button" onClick={() => setNext(d)} className={chip(next === d)} title={dayLabel(d, { weekday: "short", day: "numeric", month: "short" })}>
                {label}
              </button>
            ))}
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="For… (arguments, evidence, reply)"
            aria-label="Purpose of the next date"
            className="h-9 w-full rounded-[8px] bg-white px-3 text-[14px] text-label shadow-[0_0_0_0.5px_rgb(0_0_0/0.1)] placeholder:text-label-3 focus:outline-none focus:ring-2 focus:ring-brand-500/35"
          />
          <p className="text-[12px] text-label-2">
            {next ? `Next hearing ${relativeDay(next, base)}, same time and alerts.` : required ? "Pick the next date." : ""}
          </p>
          <div className="mt-auto flex justify-end gap-1.5">
            <button type="button" onClick={onCancel} className={button("ghost", "sm")}>
              Cancel
            </button>
            <button type="submit" disabled={busy || (required && !next)} className={button("primary", "sm")}>
              Save
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}

/* ---------- Due ---------- */

function DueSection({ day, onChanged }: { day: DiaryDay; onChanged: () => void }) {
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set());
  const rows: (DiaryReminder & { late?: boolean })[] = [...day.due.overdue.map((r) => ({ ...r, late: true })), ...day.due.today];

  async function toggle(r: DiaryReminder, done: boolean) {
    setDoneIds((s) => {
      const n = new Set(s);
      if (done) n.add(r.id);
      else n.delete(r.id);
      return n;
    });
    await api(`/spaces/${r.space.id}/reminders/${r.id}/${done ? "complete" : "reopen"}`, { method: "POST" }).catch(() => {});
    onChanged();
  }

  return (
    <GroupedSection title="Due">
      {rows.length === 0 && <EmptyRow>Nothing due.</EmptyRow>}
      {rows.map((r) => {
        const done = doneIds.has(r.id) || r.status === "done";
        return (
          <div key={r.id} className="flex items-start gap-3 px-4 py-2.5">
            <span className="pt-0.5">
              <Checkbox checked={done} onChange={(v) => void toggle(r, v)} label={`Done: ${r.title}`} />
            </span>
            <div className="min-w-0 flex-1">
              <p className={`text-[15px] ${done ? "text-label-3 line-through" : "text-label"}`}>{r.title}</p>
              <p className="truncate text-[13px] text-label-2">
                <span className={r.late && !done ? "font-medium text-sys-red" : ""}>
                  {r.late ? `Overdue · ${relativeDay(new Date(r.dueAt).toLocaleDateString("en-CA"), day.today)}` : timeOf(r)}
                </span>{" "}
                · <Link href={`/space/${r.space.id}?tab=reminders`} className="hover:text-brand-600">{r.space.name}</Link>
              </p>
            </div>
            {r.assignee && <Avatar person={r.assignee} size="h-6 w-6 text-[10px]" />}
          </div>
        );
      })}
    </GroupedSection>
  );
}

/* ---------- Notes ---------- */

interface SpaceOption {
  id: string;
  name: string;
  status: string;
}

function NotesSection({ date, notes, onChanged }: { date: string; notes: DiaryNote[]; onChanged: () => void }) {
  const { me } = useMe();
  const confirm = useConfirm();
  const [text, setText] = useState("");
  const [spaceId, setSpaceId] = useState("");
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let ignore = false;
    api<SpaceOption[]>("/spaces")
      .then((s) => !ignore && setSpaces(s.filter((x) => x.status !== "closed")))
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      await api("/diary/notes", { method: "POST", body: { date, text: text.trim(), spaceId: spaceId || null } });
      setText("");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function saveEdit() {
    if (!editing?.text.trim()) return;
    try {
      await api(`/diary/notes/${editing.id}`, { method: "PATCH", body: { text: editing.text.trim() } });
      setEditing(null);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    }
  }

  async function remove(n: DiaryNote) {
    if (!(await confirm({ title: "Delete this note?", confirmLabel: "Delete", destructive: true }))) return;
    await api(`/diary/notes/${n.id}`, { method: "DELETE" }).catch(() => {});
    onChanged();
  }

  return (
    <GroupedSection title="Notes" footer="Notes without a matter are visible only to you.">
      {notes.map((n) => {
        const mine = n.author?.id === me?.id;
        const canDelete = mine || me?.role === "admin";
        return (
          <div key={n.id} className="group flex items-start gap-3 px-4 py-2.5">
            {n.author ? <Avatar person={n.author} size="h-6 w-6 text-[10px]" /> : <span className="h-6 w-6" />}
            <div className="min-w-0 flex-1">
              {editing?.id === n.id ? (
                <textarea
                  autoFocus
                  value={editing.text}
                  onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void saveEdit();
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setEditing(null);
                    }
                  }}
                  onBlur={() => void saveEdit()}
                  rows={2}
                  className="w-full resize-none rounded-[8px] bg-fill-2 px-2 py-1 text-[15px] text-label focus:outline-none focus:ring-2 focus:ring-brand-500/35"
                />
              ) : (
                <p className="whitespace-pre-wrap break-words text-[15px] text-label">
                  {n.kind === "outcome" && <Icons.Scale className="mr-1 inline h-3.5 w-3.5 text-label-2" />}
                  {n.text}
                </p>
              )}
              <p className="mt-0.5 truncate text-[12px] text-label-3">
                {n.space ? (
                  <Link href={`/space/${n.space.id}`} className="hover:text-brand-600">{n.space.name}</Link>
                ) : (
                  <span className="inline-flex items-center gap-1"><Icons.Lock className="h-3 w-3" /> Private</span>
                )}
                {" · "}
                {new Date(n.createdAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
              </p>
            </div>
            {editing?.id !== n.id && (mine || canDelete) && (
              <div className="flex shrink-0 gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                {mine && (
                  <button onClick={() => setEditing({ id: n.id, text: n.text })} className={`${btnIcon} h-7 w-7 text-label-2 hover:bg-black/[0.05]`} aria-label="Edit note" title="Edit">
                    <Icons.Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
                {canDelete && (
                  <button onClick={() => void remove(n)} className={`${btnIcon} h-7 w-7 text-label-2 hover:bg-black/[0.05] hover:text-sys-red`} aria-label="Delete note" title="Delete">
                    <Icons.Trash className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      <form onSubmit={add} className="px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add a note…"
            aria-label="New note"
            className="h-9 min-w-0 flex-1 bg-transparent text-[15px] text-label placeholder:text-label-3 focus:outline-none"
          />
          <VoiceButton onText={(t) => setText(t)} />
          <button type="submit" disabled={!text.trim() || saving} className={`${btnIcon} bg-brand-600 text-white disabled:bg-fill disabled:text-label-3`} aria-label="Add note" title="Add note">
            {saving ? <Spinner /> : <Icons.ArrowUp className="h-4 w-4" strokeWidth={2.4} />}
          </button>
        </div>
        <select
          value={spaceId}
          onChange={(e) => setSpaceId(e.target.value)}
          aria-label="Matter for this note"
          className="mt-1 h-7 max-w-full cursor-pointer rounded-full bg-fill px-3 text-[12px] text-label-2 focus:outline-none"
        >
          <option value="">Private note</option>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {error && <p className="mt-1.5 text-[13px] text-sys-red">{error}</p>}
      </form>
    </GroupedSection>
  );
}
