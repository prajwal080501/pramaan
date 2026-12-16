"use client";

import { useInView, useReducedMotion, useSceneClock } from "./motion";

/* Quick Capture: a typed line (typo and all) becomes a matter, an outcome and a date. Illustrative data. */

type Chip = { label: string; value: string; tone: "blue" | "green" | "orange" | "ink" };
const SCENES: { line: string; chips: Chip[] }[] = [
  {
    line: "sharam adjourned to 4th feb at 2",
    chips: [
      { label: "Matter", value: "Sharma v. Kapoor Builders", tone: "ink" },
      { label: "Outcome", value: "Adjourned", tone: "orange" },
      { label: "Next hearing", value: "Thu, 4 Feb 2027", tone: "blue" },
      { label: "Time", value: "2:00 PM", tone: "blue" },
    ],
  },
  {
    line: "mehta reply to be filed by next monday",
    chips: [
      { label: "Matter", value: "Mehta v. State of Maharashtra", tone: "ink" },
      { label: "Deadline", value: "File reply", tone: "green" },
      { label: "Due", value: "Mon, 21 Dec 2026", tone: "blue" },
    ],
  },
];

const CHAR = 45;
const CHIP = 260;
const HOLD = 3000;
const lengthOf = (i: number) => SCENES[i].line.length * CHAR + 400 + SCENES[i].chips.length * CHIP + HOLD;

const tones: Record<Chip["tone"], string> = {
  blue: "bg-brand-50 text-brand-700 border-brand-100",
  green: "bg-sys-green-bg text-sys-green border-[#cdeed6]",
  orange: "bg-sys-orange-bg text-sys-orange border-[#ffe2bd]",
  ink: "bg-white text-ink border-rule",
};

export function CaptureDemo() {
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>();
  const clock = useSceneClock(SCENES.length, lengthOf, inView && !reduced);
  const scene = reduced ? 0 : clock.scene;
  const t = reduced ? Infinity : clock.t;
  const s = SCENES[scene];

  const typedEnd = s.line.length * CHAR;
  const typed = s.line.slice(0, Math.floor(t / CHAR));
  const chipsShown = t > typedEnd + 400 ? Math.floor((t - typedEnd - 400) / CHIP) + 1 : 0;

  return (
    <div ref={ref} className="rounded-2xl border border-rule bg-paper p-3.5 sm:p-4">
      <div className="flex items-center gap-2.5 rounded-xl bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgb(0_0_0/0.06)]">
        <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-ink-3" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="7" y="2.5" width="6" height="10" rx="3" />
          <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" strokeLinecap="round" />
        </svg>
        <p className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">
          {typed}
          {t < typedEnd && <span className="ml-px inline-block h-[1.05em] w-[2px] translate-y-[2px] animate-blink bg-brand-600" />}
        </p>
        <kbd className="hidden rounded-md border border-rule px-1.5 py-0.5 font-mono text-[10.5px] text-ink-3 sm:block">↵</kbd>
      </div>
      <div className="mt-3 flex min-h-[64px] flex-wrap content-start gap-2">
        {s.chips.slice(0, chipsShown).map((c, i) => (
          <span
            key={`${scene}-${i}`}
            className={`inline-flex animate-pop items-baseline gap-1.5 rounded-lg border px-2.5 py-1 text-[12.5px] ${tones[c.tone]}`}
          >
            <span className="text-[10.5px] font-medium uppercase tracking-wider opacity-70">{c.label}</span>
            <span className="font-medium">{c.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
