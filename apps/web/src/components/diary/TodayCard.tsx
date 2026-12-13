"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Icons } from "../ui";
import { api } from "@/lib/matter";
import { dayLabel, timeOf, type DiaryDay } from "@/lib/diary";

/** The dashboard's view of today: hearings, what is due, and hearings waiting for an outcome. */
export function TodayCard() {
  const [day, setDay] = useState<DiaryDay | null>(null);

  useEffect(() => {
    let ignore = false;
    const scope = localStorage.getItem("verbatix.diaryScope") === "mine" ? "mine" : "firm";
    api<DiaryDay>(`/diary?date=today&scope=${scope}`)
      .then((d) => !ignore && setDay(d))
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  if (!day) return null;
  const hearings = day.courts.flatMap((g) => g.hearings);
  const open = hearings.filter((h) => h.status === "open");
  const due = day.due.today.filter((r) => r.status === "open").length;
  const stats: [number, string, string][] = [
    [hearings.length, hearings.length === 1 ? "hearing" : "hearings", "text-brand-600"],
    [due, "due today", "text-sys-orange"],
    [day.due.overdue.length, "overdue", "text-sys-red"],
    [day.pending.length, "need an outcome", "text-label"],
  ];

  return (
    <Link
      href="/diary"
      className="mb-8 block animate-slide-up overflow-hidden rounded-[14px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)] transition-shadow hover:shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_4px_14px_rgb(0_0_0/0.07)]"
    >
      <div className="flex items-center justify-between gap-3 px-4 pt-3.5">
        <span className="flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-label-2">
          <Icons.Book className="h-4 w-4 text-brand-600" />
          Today · {dayLabel(day.today, { weekday: "short", day: "numeric", month: "short" })}
        </span>
        <span className="flex items-center gap-0.5 text-[13px] font-medium text-brand-600">
          Open Diary <Icons.ChevronRight className="h-3.5 w-3.5" />
        </span>
      </div>
      <div className="grid grid-cols-2 gap-y-2 px-4 pb-3 pt-2 sm:grid-cols-4">
        {stats.map(([n, label, tone]) => (
          <div key={label}>
            <span className={`text-[28px] font-bold tabular-nums leading-none ${n ? tone : "text-label-4"}`}>{n}</span>
            <span className="ml-1.5 text-[13px] text-label-2">{label}</span>
          </div>
        ))}
      </div>
      {open.length > 0 && (
        <div className="border-t border-separator px-4 py-2.5">
          {open.slice(0, 3).map((h) => (
            <p key={h.id} className="flex gap-3 truncate py-0.5 text-[14px]">
              <span className="w-16 shrink-0 font-semibold tabular-nums text-label">{timeOf(h)}</span>
              <span className="truncate text-label">{h.space.name}</span>
              <span className="hidden truncate text-label-3 sm:inline">{h.space.court}</span>
            </p>
          ))}
          {open.length > 3 && <p className="pt-0.5 text-[13px] text-label-3">and {open.length - 3} more</p>}
        </div>
      )}
    </Link>
  );
}
