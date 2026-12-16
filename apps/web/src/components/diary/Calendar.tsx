"use client";

import { useEffect, useState } from "react";
import { Icons, Spinner, btnIcon } from "../ui";
import { api } from "@/lib/matter";
import {
  DIARY_CHANGED,
  LOAD_LABEL,
  addDays,
  addMonths,
  dayLabel,
  isWeekend,
  loadLevel,
  monthStart,
  monthWeeks,
  relativeDay,
  timeOf,
  type CalendarDay,
  type DiaryCalendar,
  type Scope,
} from "@/lib/diary";

/*
 * Calendars for the diary. Every one shades a day by how many hearings it already has, because
 * the question a lawyer asks of a calendar is "how full is that day?": when planning the week,
 * and in court when the judge asks for a date and they have to answer on the spot.
 */

/** Days from..to from /api/diary/calendar; reloads when the diary changes. */
export function useCalendar(from: string, to: string, scope: Scope) {
  const [state, setState] = useState<{ key: string; data: DiaryCalendar | null; error: string }>({ key: "", data: null, error: "" });
  const [version, setVersion] = useState(0);
  const key = `${from}|${to}|${scope}`;

  useEffect(() => {
    const reload = () => setVersion((v) => v + 1);
    window.addEventListener(DIARY_CHANGED, reload);
    return () => window.removeEventListener(DIARY_CHANGED, reload);
  }, []);

  useEffect(() => {
    let ignore = false;
    api<DiaryCalendar>(`/diary/calendar?from=${from}&to=${to}&scope=${scope}`)
      .then((data) => !ignore && setState({ key, data, error: "" }))
      .catch((err) => !ignore && setState({ key, data: null, error: err instanceof Error ? err.message : "Could not load" }));
    return () => {
      ignore = true;
    };
  }, [from, to, scope, key, version]);

  // Keep showing the last range while the next one loads, so the grid doesn't flash empty.
  return { data: state.data, error: state.error, loading: state.key !== key };
}

const EMPTY: CalendarDay = { hearings: [], due: 0, notes: 0 };

/** Background for each load level: one hue, darker as the day fills. */
const HEAT = ["", "bg-brand-50", "bg-brand-100", "bg-brand-200"] as const;
const HEAT_DOT = ["bg-fill", "bg-brand-100", "bg-brand-300", "bg-brand-500"] as const;

export function LoadLegend({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-3 text-[11px] text-label-3 ${className}`}>
      {LOAD_LABEL.map((l, i) => (
        <span key={l} className="flex items-center gap-1">
          <span className={`h-2.5 w-2.5 rounded-[3px] ${i === 0 ? "ring-1 ring-inset ring-separator" : HEAT_DOT[i]}`} />
          {l}
        </span>
      ))}
    </div>
  );
}

function MonthNav({ month, onMonth, size = "sm" }: { month: string; onMonth: (m: string) => void; size?: "sm" | "lg" }) {
  const cls = `${btnIcon} ${size === "lg" ? "h-9 w-9" : "h-7 w-7"} text-label-2 hover:bg-black/[0.05]`;
  return (
    <div className="flex items-center gap-0.5">
      <button onClick={() => onMonth(addMonths(month, -1))} className={cls} aria-label="Previous month" title="Previous month">
        <Icons.ChevronLeft className="h-4 w-4" />
      </button>
      <button onClick={() => onMonth(addMonths(month, 1))} className={cls} aria-label="Next month" title="Next month">
        <Icons.ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const WEEKDAYS_LONG = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Follows `date` to its month, but lets the user page through months on their own. */
function useShownMonth(date: string) {
  const [month, setMonth] = useState(monthStart(date));
  const [forDate, setForDate] = useState(date);
  if (forDate !== date) {
    setForDate(date);
    setMonth(monthStart(date));
  }
  return [month, setMonth] as const;
}

/* ---------- Mini month: the sidebar navigator ---------- */

export function MiniMonth({
  date,
  today,
  scope,
  onPick,
}: {
  date: string;
  today: string;
  scope: Scope;
  onPick: (d: string) => void;
}) {
  const [month, setMonth] = useShownMonth(date);
  const weeks = monthWeeks(month);
  const { data } = useCalendar(weeks[0][0], weeks.at(-1)![6], scope);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between pl-1">
        <p className="text-[15px] font-semibold text-label">{dayLabel(month, { month: "long", year: "numeric" })}</p>
        <MonthNav month={month} onMonth={setMonth} />
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center" role="grid" aria-label="Pick a day">
        {WEEKDAYS.map((w, i) => (
          <span key={i} className={`pb-1 text-[11px] font-medium ${i >= 5 ? "text-label-4" : "text-label-3"}`} aria-hidden="true">
            {w}
          </span>
        ))}
        {weeks.flat().map((d) => {
          const day = data?.days[d] ?? EMPTY;
          const level = loadLevel(day.hearings.length);
          const inMonth = d.slice(0, 7) === month.slice(0, 7);
          const active = d === date;
          return (
            <button
              key={d}
              onClick={() => onPick(d)}
              aria-current={active ? "date" : undefined}
              title={`${dayLabel(d, { weekday: "long", day: "numeric", month: "long" })}: ${day.hearings.length} hearings${day.due ? `, ${day.due} due` : ""}`}
              className={`relative flex aspect-square items-center justify-center rounded-[8px] text-[13px] tabular-nums transition-[background-color,transform] active:scale-95 ${
                active ? "bg-brand-600 font-semibold text-white" : `${HEAT[level]} hover:ring-1 hover:ring-inset hover:ring-brand-300`
              } ${!inMonth && !active ? "opacity-35" : ""} ${!active && isWeekend(d) && level === 0 ? "text-label-3" : ""} ${
                !active && d === today ? "font-bold text-brand-700 ring-[1.5px] ring-inset ring-brand-600" : ""
              }`}
            >
              {Number(d.slice(8))}
              {day.due > 0 && (
                <span className={`absolute bottom-[3px] h-1 w-1 rounded-full ${active ? "bg-white" : "bg-[#ff9500]"}`} aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Coming up: the next few days, for preparing tomorrow ---------- */

export function ComingUp({ from, days = 7, today, scope, onPick }: { from: string; days?: number; today: string; scope: Scope; onPick: (d: string) => void }) {
  const to = addDays(from, days - 1);
  const { data } = useCalendar(from, to, scope);
  const list = Array.from({ length: days }, (_, i) => addDays(from, i));
  const max = Math.max(3, ...list.map((d) => data?.days[d]?.hearings.length ?? 0));

  return (
    <div>
      <p className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-wide text-label-2">Coming up</p>
      <div className="space-y-0.5">
        {list.map((d) => {
          const day = data?.days[d] ?? EMPTY;
          const n = day.hearings.length;
          const courts = [...new Set(day.hearings.map((h) => h.space.court?.trim()).filter(Boolean))];
          return (
            <button
              key={d}
              onClick={() => onPick(d)}
              className="group flex w-full items-center gap-3 rounded-[10px] px-2 py-1.5 text-left transition-colors hover:bg-black/[0.04]"
            >
              <span className="w-[74px] shrink-0">
                <span className={`block text-[13px] font-semibold ${isWeekend(d) ? "text-label-3" : "text-label"}`}>
                  {relativeDay(d, today).replace(/, \d+ \w+$/, "")}
                </span>
                <span className="block text-[11px] text-label-3">{dayLabel(d, { day: "numeric", month: "short" })}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex h-1.5 overflow-hidden rounded-full bg-fill">
                  <span
                    className={`rounded-full transition-[width] duration-500 ease-spring ${HEAT_DOT[loadLevel(n)]}`}
                    style={{ width: `${(n / max) * 100}%` }}
                  />
                </span>
                <span className="mt-1 block truncate text-[12px] text-label-2">
                  {n === 0 && day.due === 0 ? (
                    <span className="text-label-3">Nothing listed</span>
                  ) : (
                    <>
                      {n > 0 && `${n} hearing${n === 1 ? "" : "s"}`}
                      {n > 0 && day.due > 0 && " · "}
                      {day.due > 0 && <span className="text-sys-orange">{day.due} due</span>}
                      {courts.length > 0 && <span className="text-label-3"> · {courts.slice(0, 2).join(", ")}</span>}
                    </>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- Month view: plan the month, spot the crunch weeks ---------- */

export function MonthView({
  date,
  today,
  scope,
  onPick,
  onMonth,
}: {
  date: string;
  today: string;
  scope: Scope;
  onPick: (d: string) => void;
  onMonth: (d: string) => void;
}) {
  const month = monthStart(date);
  const weeks = monthWeeks(month);
  const { data, loading, error } = useCalendar(weeks[0][0], weeks.at(-1)![6], scope);

  const inMonth = (d: string) => d.slice(0, 7) === month.slice(0, 7);
  const monthDays = weeks.flat().filter(inMonth);
  const total = monthDays.reduce((s, d) => s + (data?.days[d]?.hearings.length ?? 0), 0);
  const busiest = monthDays.reduce<string | null>((best, d) => {
    const n = data?.days[d]?.hearings.length ?? 0;
    return n > 0 && n > (best ? data!.days[best].hearings.length : 0) ? d : best;
  }, null);
  const free = monthDays.filter((d) => d >= today && !isWeekend(d) && !(data?.days[d]?.hearings.length)).length;

  return (
    <div className="animate-fade-in">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-[22px] font-bold tracking-tight text-label">{dayLabel(month, { month: "long", year: "numeric" })}</h2>
          <MonthNav month={month} onMonth={onMonth} size="lg" />
          {loading && <Spinner className="h-4 w-4 text-label-3" />}
        </div>
        <LoadLegend />
      </div>

      {data && (
        <p className="mb-4 text-[14px] text-label-2">
          <b className="font-semibold text-label">{total}</b> hearing{total === 1 ? "" : "s"} this month
          {busiest && (
            <>
              {" · busiest "}
              <button onClick={() => onPick(busiest)} className="font-medium text-brand-600 hover:text-brand-800">
                {dayLabel(busiest, { weekday: "short", day: "numeric", month: "short" })} ({data.days[busiest].hearings.length})
              </button>
            </>
          )}
          {month >= monthStart(today) && (
            <>
              {" · "}
              {free} free weekday{free === 1 ? "" : "s"} left
            </>
          )}
        </p>
      )}
      {error && <p className="mb-4 text-[14px] text-sys-red">{error}</p>}

      <div className="overflow-hidden rounded-[14px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)]">
        <div className="grid grid-cols-7 border-b border-separator">
          {WEEKDAYS_LONG.map((w, i) => (
            <span key={w} className={`px-2 py-2 text-[12px] font-semibold uppercase tracking-wide ${i >= 5 ? "text-label-3" : "text-label-2"}`}>
              <span className="sm:hidden">{w.slice(0, 1)}</span>
              <span className="hidden sm:inline">{w}</span>
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} className="grid grid-cols-7 border-b border-separator last:border-b-0">
            {week.map((d, i) => {
              const day = data?.days[d] ?? EMPTY;
              const n = day.hearings.length;
              const level = loadLevel(n);
              const past = d < today;
              return (
                <button
                  key={d}
                  onClick={() => onPick(d)}
                  title={`${dayLabel(d, { weekday: "long", day: "numeric", month: "long" })}: ${LOAD_LABEL[level].toLowerCase()}`}
                  className={`group relative flex min-h-[76px] flex-col gap-1 p-1.5 text-left transition-colors sm:min-h-[118px] sm:p-2 ${
                    i < 6 ? "border-r border-separator" : ""
                  } ${HEAT[level] || (isWeekend(d) ? "bg-fill-2/60" : "bg-white")} ${!inMonth(d) ? "opacity-40" : ""} hover:brightness-[0.97]`}
                >
                  <span className="flex items-center justify-between">
                    <span
                      className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[13px] font-semibold tabular-nums ${
                        d === today ? "bg-brand-600 text-white" : past ? "text-label-3" : isWeekend(d) ? "text-label-2" : "text-label"
                      }`}
                    >
                      {Number(d.slice(8))}
                    </span>
                    {n > 0 && (
                      <span className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums sm:hidden ${level === 3 ? "bg-brand-600 text-white" : "text-brand-700"}`}>
                        {n}
                      </span>
                    )}
                  </span>

                  <span className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                    {day.hearings.slice(0, 3).map((h) => (
                      <span
                        key={h.id}
                        className={`flex min-w-0 items-center gap-1 rounded-[5px] px-1 text-[11.5px] leading-[18px] ${
                          h.status === "done" ? "text-label-3" : "text-label"
                        }`}
                      >
                        {h.status === "done" ? (
                          <Icons.Check className="h-3 w-3 shrink-0 text-sys-green" strokeWidth={2.6} />
                        ) : (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />
                        )}
                        {!h.allDay && <span className="shrink-0 tabular-nums text-label-2">{timeOf(h).replace(/\s?[ap]m$/i, "")}</span>}
                        <span className="truncate">{h.space.name}</span>
                      </span>
                    ))}
                    {n > 3 && <span className="px-1 text-[11px] font-medium text-brand-700">+{n - 3} more</span>}
                  </span>

                  {(day.due > 0 || day.notes > 0) && (
                    <span className="mt-auto flex flex-wrap items-center gap-1">
                      {day.due > 0 && (
                        <span className="rounded-full bg-sys-orange-bg px-1.5 text-[10.5px] font-medium leading-4 text-sys-orange">
                          {day.due}
                          <span className="hidden sm:inline"> due</span>
                        </span>
                      )}
                      {day.notes > 0 && <Icons.Pencil className="h-3 w-3 text-label-3" aria-label={`${day.notes} notes`} />}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- Date-taking: pick the next date in court, seeing how full each day is ---------- */

export function DateTakingPicker({
  base,
  value,
  scope,
  onChange,
}: {
  base: string;
  value: string;
  scope: Scope;
  onChange: (d: string) => void;
}) {
  const [month, setMonth] = useShownMonth(value || addDays(base, 7));
  const weeks = monthWeeks(month);
  const { data } = useCalendar(weeks[0][0], weeks.at(-1)![6], scope);
  const picked = value ? (data?.days[value] ?? EMPTY) : null;
  const pickedCourts = picked ? Object.entries(picked.hearings.reduce<Record<string, number>>((m, h) => {
    const c = h.space.court?.trim() || "Court not set";
    m[c] = (m[c] ?? 0) + 1;
    return m;
  }, {})) : [];

  return (
    <div className="rounded-[12px] bg-white p-2.5 shadow-[0_0_0_0.5px_rgb(0_0_0/0.08)]">
      <div className="mb-1.5 flex items-center justify-between pl-1">
        <p className="text-[13px] font-semibold text-label">{dayLabel(month, { month: "long", year: "numeric" })}</p>
        <MonthNav month={month} onMonth={setMonth} />
      </div>
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((w, i) => (
          <span key={i} className={`text-[10.5px] font-medium ${i >= 5 ? "text-label-4" : "text-label-3"}`} aria-hidden="true">
            {w}
          </span>
        ))}
        {weeks.flat().map((d) => {
          const n = data?.days[d]?.hearings.length ?? 0;
          const level = loadLevel(n);
          const disabled = d <= base;
          const active = d === value;
          const inMonth = d.slice(0, 7) === month.slice(0, 7);
          return (
            <button
              key={d}
              type="button"
              disabled={disabled}
              onClick={() => onChange(d)}
              title={disabled ? undefined : `${dayLabel(d, { weekday: "long", day: "numeric", month: "long" })}: ${n} hearing${n === 1 ? "" : "s"}`}
              className={`flex h-10 flex-col items-center justify-center rounded-[8px] leading-none transition-[background-color,transform] active:scale-95 disabled:cursor-default disabled:opacity-30 ${
                active ? "bg-brand-600 text-white shadow-[0_2px_8px_rgb(0_113_227/0.35)]" : `${HEAT[level]} hover:ring-1 hover:ring-inset hover:ring-brand-300`
              } ${!inMonth && !active ? "opacity-40" : ""} ${!active && isWeekend(d) ? "text-label-3" : ""}`}
            >
              <span className="text-[13px] font-semibold tabular-nums">{Number(d.slice(8))}</span>
              <span className={`mt-0.5 h-3 text-[9.5px] font-semibold tabular-nums ${active ? "text-white/85" : level === 3 ? "text-brand-800" : "text-brand-700"}`}>
                {n > 0 && !disabled ? n : ""}
              </span>
            </button>
          );
        })}
      </div>
      {value && picked && (
        <p className={`mt-2 rounded-[8px] px-2.5 py-1.5 text-[12.5px] ${loadLevel(picked.hearings.length) === 3 ? "bg-sys-orange-bg text-sys-orange" : "bg-fill-2 text-label-2"}`}>
          <b className="font-semibold">{dayLabel(value, { weekday: "long", day: "numeric", month: "short" })}</b>
          {": "}
          {picked.hearings.length === 0
            ? isWeekend(value)
              ? "free, but it's a weekend"
              : "nothing else listed"
            : `${picked.hearings.length} other hearing${picked.hearings.length === 1 ? "" : "s"} (${pickedCourts
                .map(([c, k]) => (k > 1 ? `${c} ×${k}` : c))
                .join(", ")})`}
        </p>
      )}
    </div>
  );
}
