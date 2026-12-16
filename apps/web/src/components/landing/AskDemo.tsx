"use client";

import { Icons } from "@/components/icons";
import { useInView, useReducedMotion, useSceneClock } from "./motion";

/*
 * The hero's looping demo: a question types itself, the answer streams in, and the
 * cited line is highlighted on the page it came from. One scene shows "not found".
 * The matter and documents are made up for illustration.
 */

type Line = { text: string; cite?: boolean; heading?: boolean };
type Scene = {
  question: string;
  answer: string;
  doc: string;
  page?: number;
  pages: number;
  lines: Line[];
};

const SCENES: Scene[] = [
  {
    question: "What's the lock-in period under the lease?",
    answer:
      "36 months from the commencement date. Neither side can terminate during it, except for a material breach left uncured 30 days after notice.",
    doc: "Lease deed.pdf",
    page: 14,
    pages: 22,
    lines: [
      { text: "11. LOCK-IN AND TERMINATION", heading: true },
      { text: "11.1 " },
      { text: "The Lessee shall be bound by a lock-in period of thirty-six (36) months from the Commencement Date.", cite: true },
      { text: " During the lock-in period neither party shall terminate this Deed save as provided in Clause 11.2." },
      { text: "\n11.2 " },
      { text: "Either party may terminate this Deed upon a material breach by the other which remains uncured for thirty (30) days", cite: true },
      { text: " after written notice specifying such breach." },
      { text: "\n11.3 Upon expiry of the lock-in period, the Lessee may terminate by giving three (3) months' notice in writing." },
    ],
  },
  {
    question: "Who pays for structural repairs?",
    answer: "Not found. None of the 3 documents in this matter says who pays for structural repairs, so I won't guess.",
    doc: "3 documents",
    pages: 61,
    lines: [],
  },
  {
    question: "Why was the last hearing adjourned?",
    answer:
      "The respondent asked for time to file a reply. It was granted as a last opportunity, with ₹5,000 costs. Next date: 14 January 2027.",
    doc: "Order sheet.pdf",
    page: 2,
    pages: 4,
    lines: [
      { text: "Order dated 03.12.2026", heading: true },
      { text: "Present: Counsel for the petitioner. Counsel for the respondent.\n" },
      { text: "Counsel for the respondent seeks time to file reply.", cite: true },
      { text: " " },
      { text: "Granted as a last opportunity, subject to costs of ₹5,000", cite: true },
      { text: " payable to the petitioner before the next date.\n" },
      { text: "List on ", },
      { text: "14.01.2027", cite: true },
      { text: "." },
    ],
  },
];

const CHAR = 34;
const THINK = 1100;
const WORD = 52;
const HOLD = 4200;

function timeline(s: Scene) {
  const typed = s.question.length * CHAR;
  const thinkEnd = typed + 250 + THINK;
  const answerEnd = thinkEnd + s.answer.split(" ").length * WORD;
  const citeAt = answerEnd + 250;
  return { typed, thinkEnd, answerEnd, citeAt, length: citeAt + HOLD };
}
const TIMELINES = SCENES.map(timeline);

export function AskDemo() {
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>("0px");
  const clock = useSceneClock(SCENES.length, (i) => TIMELINES[i].length, inView && !reduced);

  const sceneIndex = reduced ? 0 : clock.scene;
  const t = reduced ? Infinity : clock.t;
  const s = SCENES[sceneIndex];
  const tl = TIMELINES[sceneIndex];

  const typedText = s.question.slice(0, Math.floor(t / CHAR));
  const typing = t < tl.typed;
  const asked = t >= tl.typed + 250;
  const thinking = asked && t < tl.thinkEnd;
  const words = s.answer.split(" ");
  const shownWords = t >= tl.thinkEnd ? Math.min(words.length, Math.floor((t - tl.thinkEnd) / WORD) + 1) : 0;
  const cited = t >= tl.citeAt;
  const notFound = s.page === undefined;

  return (
    <div
      ref={ref}
      className="relative overflow-hidden rounded-[22px] border border-rule bg-white shadow-[0_1px_0_rgb(255_255_255)_inset,0_30px_80px_-30px_rgb(40_30_10/0.35),0_8px_24px_-12px_rgb(40_30_10/0.18)]"
    >
      {/* Window bar */}
      <div className="flex items-center gap-3 border-b border-rule bg-paper/70 px-4 py-2.5">
        <div className="flex gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        </div>
        <p className="truncate text-[12.5px] font-medium text-ink-2">
          Sharma v. Kapoor Builders <span className="text-ink-3">· CS (Comm) 412/2026</span>
        </p>
        <span className="ml-auto hidden items-center gap-1.5 rounded-full bg-sys-green-bg px-2 py-0.5 text-[11px] font-medium text-sys-green sm:flex">
          <span className="h-1.5 w-1.5 animate-pulse-ring rounded-full bg-sys-green" />3 documents ready
        </span>
      </div>

      <div className="grid md:grid-cols-[1.1fr_1fr]">
        {/* Conversation */}
        <div className="flex min-h-[340px] flex-col gap-3 p-4 sm:p-5" aria-live="off">
          <div className="flex justify-end">
            <div className="max-w-[88%] rounded-[18px] rounded-br-[6px] bg-brand-600 px-3.5 py-2 text-[14px] leading-snug text-white">
              {typedText || " "}
              {typing && <span className="ml-px inline-block h-[1.05em] w-[2px] translate-y-[2px] animate-blink bg-white/90" />}
            </div>
          </div>

          {asked && (
            <div className="flex animate-slide-up gap-2.5">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#2e8fff] to-brand-600 text-white">
                <Icons.Logo className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                {thinking ? (
                  <div className="flex items-center gap-2 pt-1.5 text-[12.5px] text-ink-3">
                    <span className="flex gap-1">
                      {[0, 1, 2].map((i) => (
                        <span
                          key={i}
                          className="h-1.5 w-1.5 animate-bounce-dot rounded-full bg-ink-3"
                          style={{ animationDelay: `${i * 0.15}s` }}
                        />
                      ))}
                    </span>
                    Reading {notFound ? "3 documents" : s.doc}…
                  </div>
                ) : (
                  <>
                    <p
                      className={`text-[14px] leading-relaxed ${
                        notFound ? "text-ink-2" : "text-ink"
                      }`}
                    >
                      {words.slice(0, shownWords).map((w, i) => (
                        <span key={i} className="inline-block animate-word-in whitespace-pre">
                          {i === 0 && notFound ? <strong className="font-semibold text-sys-orange">{w}</strong> : w}{" "}
                        </span>
                      ))}
                    </p>
                    {cited &&
                      (notFound ? (
                        <p className="mt-2.5 inline-flex animate-pop items-center gap-1.5 rounded-full bg-sys-orange-bg px-2.5 py-1 text-[11.5px] font-medium text-sys-orange">
                          No passage was strong enough to answer from
                        </p>
                      ) : (
                        <p className="mt-2.5 inline-flex animate-pop items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11.5px] font-medium text-brand-700">
                          <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                            <path d="M4 1.75h5.5L12.5 5v9.25h-8.5z" strokeLinejoin="round" />
                            <path d="M9.25 1.75V5.25h3.25" strokeLinejoin="round" />
                          </svg>
                          {s.doc.replace(".pdf", "")} · p. {s.page}
                        </p>
                      ))}
                  </>
                )}
              </div>
            </div>
          )}

          <div className="mt-auto flex items-center gap-2 rounded-full border border-rule bg-paper/60 py-1.5 pl-4 pr-1.5 text-[13px] text-ink-3">
            Ask about this matter…
            <span className="ml-auto flex h-7 w-7 items-center justify-center rounded-full bg-ink text-white">
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </div>
        </div>

        {/* The page it came from */}
        <div className="relative hidden border-l border-rule bg-paper-2/60 p-5 md:block">
          <div key={sceneIndex} className="animate-fade-in">
            <div className="mb-3 flex items-baseline justify-between text-[11.5px] text-ink-3">
              <span className="font-medium text-ink-2">{s.doc}</span>
              <span className="font-mono">{notFound ? `${s.pages} pages searched` : `page ${s.page} of ${s.pages}`}</span>
            </div>

            {notFound ? (
              <div className="relative h-[262px] overflow-hidden rounded-md bg-white p-4 shadow-[0_1px_3px_rgb(0_0_0/0.08)]">
                {Array.from({ length: 11 }, (_, i) => (
                  <div key={i} className="mb-3 h-[7px] rounded-full bg-paper-2" style={{ width: `${62 + ((i * 37) % 36)}%` }} />
                ))}
                {!cited && asked && (
                  <div className="pointer-events-none absolute inset-x-0 top-0 h-16 animate-[scan_1.2s_ease-in-out_infinite] bg-gradient-to-b from-transparent via-brand-100/70 to-transparent" />
                )}
                {cited && (
                  <div className="absolute inset-0 flex animate-fade-in items-center justify-center bg-white/75 backdrop-blur-[1px]">
                    <p className="max-w-[210px] text-center font-display text-[19px] leading-snug text-ink">
                      Nothing here says so. <span className="italic text-ink-2">We&rsquo;d rather tell you that.</span>
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="h-[262px] overflow-hidden rounded-md bg-white p-4 font-serif text-[13px] leading-[1.6] text-ink/85 shadow-[0_1px_3px_rgb(0_0_0/0.08)]">
                {s.lines.map((l, i) =>
                  l.heading ? (
                    <p key={i} className="mb-1.5 text-[12px] font-sans font-semibold tracking-wide text-ink">
                      {l.text}
                    </p>
                  ) : l.cite ? (
                    <span key={i} className={cited ? "marker animate-marker text-ink" : ""}>
                      {l.text}
                    </span>
                  ) : (
                    <span key={i} className="whitespace-pre-line">
                      {l.text}
                    </span>
                  )
                )}
              </div>
            )}
          </div>

          {/* Hand-drawn note pointing at the highlight */}
          {cited && !notFound && (
            <p className="pointer-events-none absolute -bottom-0.5 right-5 flex animate-pop items-end gap-1 font-display text-[17px] italic text-brand-700">
              <svg viewBox="0 0 60 40" className="mb-3 h-8 w-12 -scale-x-100 text-brand-600" fill="none" aria-hidden="true">
                <path
                  d="M4 34 C 18 30, 34 22, 50 6 M50 6 l-9 2 M50 6 l-1 9"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  pathLength={1}
                  strokeDasharray="1"
                  className="animate-[draw_0.7s_0.15s_ease-out_both]"
                />
              </svg>
              right here
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
