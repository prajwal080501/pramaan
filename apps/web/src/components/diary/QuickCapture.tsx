"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMe } from "../MeProvider";
import { useIsMac } from "../QuickCreate";
import { FormError, Icons, Modal, ModalHeader, SegmentedControl, Spinner, btnIcon, btnPrimary, btnSecondary } from "../ui";
import { VoiceButton } from "./VoiceButton";
import { api } from "@/lib/matter";
import {
  OUTCOME_LABEL,
  diaryChanged,
  postOnce,
  relativeDay,
  dayLabel,
  type CaptureMatch,
  type CapturePreview,
  type Intent,
  type Outcome,
} from "@/lib/diary";

/**
 * Quick Capture: one line, typed or dictated, from anywhere (⌘/Ctrl+J or the toolbar mic).
 * The API parses it with rules (no AI) into a preview: what kind of entry, which matter, which
 * date. The user can correct any part; Enter saves. Nothing is written before that.
 */

interface CaptureApi {
  openCapture: (opts?: { voice?: boolean }) => void;
  /** The diary page reports the day it shows, so notes captured there land on that day. */
  setDay: (day: string | null) => void;
}
const Ctx = createContext<CaptureApi>({ openCapture: () => {}, setDay: () => {} });
export const useCapture = () => useContext(Ctx);

export function CaptureProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<{ voice: boolean; day: string | null } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const day = useRef<string | null>(null);
  const { me } = useMe();
  const enabled = !!me?.firm;

  useEffect(() => {
    if (!enabled) return;
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "j") return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setOpen({ voice: false, day: day.current });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const openCapture = useCallback((opts?: { voice?: boolean }) => setOpen({ voice: !!opts?.voice, day: day.current }), []);
  const setDay = useCallback((d: string | null) => {
    day.current = d;
  }, []);

  return (
    <Ctx.Provider value={{ openCapture, setDay }}>
      {children}
      {open && (
        <CaptureSheet
          voice={open.voice}
          day={open.day}
          onClose={() => setOpen(null)}
          onSaved={(msg) => {
            setOpen(null);
            setToast(msg);
            diaryChanged();
          }}
        />
      )}
      {toast && <Toast message={toast} />}
    </Ctx.Provider>
  );
}

function Toast({ message }: { message: string }) {
  const pathname = usePathname();
  return (
    <div role="status" className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <div className="flex animate-slide-up items-center gap-3 rounded-full bg-[#1d1d1f]/90 px-4 py-2 text-[14px] text-white shadow-lg backdrop-blur">
        <Icons.Check className="h-4 w-4 text-[#30d158]" strokeWidth={2.6} />
        <span>{message}</span>
        {!pathname.startsWith("/diary") && (
          <Link href="/diary" className="font-medium text-[#64d2ff] hover:underline">
            Open Diary
          </Link>
        )}
      </div>
    </div>
  );
}

/** The toolbar button: opens Quick Capture and starts dictation where the browser supports it. */
export function CaptureButton() {
  const { openCapture } = useCapture();
  const mac = useIsMac();
  return (
    <button
      onClick={() => openCapture({ voice: true })}
      className={`${btnIcon} text-brand-600 hover:bg-black/[0.04]`}
      aria-label="Quick Capture"
      title={`Quick Capture (${mac ? "⌘J" : "Ctrl+J"})`}
    >
      <Icons.Mic className="h-[18px] w-[18px]" />
    </button>
  );
}

/** "today's hearing", "yesterday's hearing", "the hearing of Fri, 11 Dec". */
function hearingWhen(dueAt: string, today: string | null) {
  const rel = relativeDay(new Date(dueAt).toLocaleDateString("en-CA"), today ?? "");
  return rel === "Today" || rel === "Yesterday" ? `${rel.toLowerCase()}'s hearing` : `the hearing of ${rel}`;
}

type Kind = "note" | "reminder" | "hearing";
const kindOf = (i: Intent): Kind => (i === "note" ? "note" : i === "reminder" ? "reminder" : "hearing");
const OUTCOME_ORDER: Outcome[] = ["adjourned", "not_reached", "heard", "reserved", "disposed"];

interface SpaceOption {
  id: string;
  name: string;
  matterNumber: string | null;
  status: string;
}

function CaptureSheet({
  voice,
  day,
  onClose,
  onSaved,
}: {
  voice: boolean;
  day: string | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { can } = useMe();
  const canWrite = can("matters");
  const mac = useIsMac();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<CapturePreview | null>(null);
  const [parsing, setParsing] = useState(false);
  // What the user picked overrides what the parser guessed.
  const [kind, setKind] = useState<Kind | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [spaceId, setSpaceId] = useState<string | null | undefined>(undefined);
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [key] = useState(() => crypto.randomUUID());
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let ignore = false;
    api<SpaceOption[]>("/spaces")
      .then((s) => !ignore && setSpaces(s.filter((x) => x.status !== "closed")))
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  // Parse as the user types or speaks, a moment after they pause.
  useEffect(() => {
    const t = text.trim();
    if (t.length < 3) return;
    let ignore = false;
    const timer = setTimeout(() => {
      setParsing(true);
      api<CapturePreview>("/diary/parse", { method: "POST", body: { text: t } })
        .then((p) => !ignore && setPreview(p))
        .catch(() => {})
        .finally(() => !ignore && setParsing(false));
    }, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [text]);

  const live = text.trim().length >= 3 ? preview : null;
  const k: Kind = canWrite ? (kind ?? (live ? kindOf(live.intent) : "note")) : "note";
  const oc: Outcome = outcome ?? live?.outcome ?? "adjourned";
  const sid = spaceId !== undefined ? spaceId : (live?.matches[0]?.id ?? null);
  const d = date ?? live?.date ?? null;
  const tm = time ?? live?.time ?? null;
  const match: CaptureMatch | undefined = live?.matches.find((m) => m.id === sid);
  const space = spaces.find((s) => s.id === sid) ?? (match ? { id: match.id, name: match.name } : null);
  const needsDate = k === "reminder" || (k === "hearing" && oc === "adjourned");
  const missing =
    !text.trim() ? "Type or say something" : k !== "note" && !sid ? "Pick a matter" : needsDate && !d ? "Pick a date" : "";

  async function save() {
    if (missing || saving) {
      if (missing && text.trim()) setError(missing);
      return;
    }
    setSaving(true);
    setError("");
    const intent: Intent = k === "note" ? "note" : k === "reminder" ? "reminder" : oc === "adjourned" || d ? "adjournment" : "outcome";
    try {
      await postOnce(
        "/diary/capture",
        {
          text: text.trim(),
          intent,
          outcome: k === "hearing" ? oc : undefined,
          spaceId: sid,
          date: k === "note" ? undefined : d,
          time: k === "note" ? undefined : tm,
          purpose: k === "hearing" ? live?.purpose : undefined,
          hearingId: k === "hearing" ? match?.hearing?.id : undefined,
          day: day ?? undefined,
        },
        key
      );
      onSaved(
        k === "note"
          ? "Note added"
          : k === "reminder"
            ? `Reminder set for ${relativeDay(d!, live?.today ?? d!)}`
            : d
              ? `${OUTCOME_LABEL[oc]} · next hearing ${relativeDay(d, live?.today ?? d)}`
              : `${OUTCOME_LABEL[oc]} recorded`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  }

  const today = live?.today ?? null;
  const when = d ? `${dayLabel(d, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}${tm ? `, ${tm}` : ""}` : null;
  const summary =
    k === "note"
      ? `Note${space ? ` on ${space.name}` : " (only you can see it)"}${day && today && day !== today ? ` for ${relativeDay(day, today)}` : ""}`
      : k === "reminder"
        ? `Reminder${space ? ` in ${space.name}` : ""}${when ? ` on ${when}` : ""}`
        : `${space ? `${space.name}: ` : ""}${
            match?.hearing ? `${hearingWhen(match.hearing.dueAt, today)} marked ` : ""
          }${OUTCOME_LABEL[oc]}${when ? ` → next hearing ${when}` : ""}${live?.purpose ? ` · for ${live.purpose}` : ""}`;

  const chip = (active: boolean) =>
    `inline-flex h-7 max-w-[16rem] items-center gap-1 truncate rounded-full px-3 text-[13px] font-medium transition-colors ${
      active ? "bg-brand-600 text-white" : "bg-fill text-label hover:bg-[#dedee3]"
    }`;

  return (
    <Modal onClose={onClose} className="max-w-xl">
      <ModalHeader title="Quick Capture" subtitle="A note, a deadline, or what happened in court" onClose={onClose} />
      <div className="px-5 pb-4">
        <FormError message={error} />
        <div className="flex items-center gap-2 rounded-[12px] bg-fill-2 px-3 ring-1 ring-transparent focus-within:bg-white focus-within:ring-[3px] focus-within:ring-brand-500/35">
          <input
            ref={input}
            autoFocus
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void save();
              }
            }}
            placeholder="Mehta adjourned to 15 Jan for arguments"
            aria-label="What happened?"
            className="h-12 min-w-0 flex-1 bg-transparent text-[16px] text-label placeholder:text-label-3 focus:outline-none"
          />
          {parsing && <Spinner className="h-3.5 w-3.5 text-label-3" />}
          <VoiceButton
            autoStart={voice}
            onText={(t, final) => {
              setText(t);
              if (final) input.current?.focus();
            }}
          />
        </div>

        {text.trim().length >= 3 && (
          <div className="mt-4 space-y-3 animate-fade-in">
            {canWrite && (
              <SegmentedControl<Kind>
                label="Kind of entry"
                value={k}
                onChange={(v) => setKind(v)}
                className="w-full"
                options={[
                  { value: "note", label: "Note" },
                  { value: "reminder", label: "Reminder" },
                  { value: "hearing", label: "Hearing" },
                ]}
              />
            )}

            {k === "hearing" && (
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Outcome">
                {OUTCOME_ORDER.map((o) => (
                  <button key={o} type="button" role="radio" aria-checked={oc === o} onClick={() => setOutcome(o)} className={chip(oc === o)}>
                    {OUTCOME_LABEL[o]}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-full text-[12px] font-medium uppercase tracking-wide text-label-2">Matter</span>
              {live?.matches.map((m) => (
                <button key={m.id} type="button" onClick={() => setSpaceId(m.id)} className={chip(sid === m.id)} title={m.caseNumber ?? m.matterNumber ?? undefined}>
                  {m.name}
                </button>
              ))}
              {k === "note" && (
                <button type="button" onClick={() => setSpaceId(null)} className={chip(!sid)}>
                  <Icons.Lock className="h-3 w-3" /> Private
                </button>
              )}
              <select
                value={sid && !live?.matches.some((m) => m.id === sid) ? sid : ""}
                onChange={(e) => setSpaceId(e.target.value || (k === "note" ? null : undefined))}
                aria-label="Other matter"
                className="h-7 max-w-[12rem] cursor-pointer rounded-full bg-fill px-3 text-[13px] text-label-2 focus:outline-none"
              >
                <option value="">Other…</option>
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {k !== "note" && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-full text-[12px] font-medium uppercase tracking-wide text-label-2">
                  {k === "reminder" ? "Due" : "Next date"}
                  {k === "hearing" && oc !== "adjourned" && <span className="normal-case tracking-normal text-label-3"> (optional)</span>}
                </span>
                <input type="date" value={d ?? ""} onChange={(e) => setDate(e.target.value)} className="h-8 rounded-[8px] bg-fill-2 px-2 text-[14px] text-label focus:outline-none focus:ring-2 focus:ring-brand-500/35" aria-label="Date" />
                <input type="time" value={tm ?? ""} onChange={(e) => setTime(e.target.value)} className="h-8 rounded-[8px] bg-fill-2 px-2 text-[14px] text-label focus:outline-none focus:ring-2 focus:ring-brand-500/35" aria-label="Time" />
              </div>
            )}

            <p className="flex items-start gap-2 rounded-[10px] bg-brand-50 px-3 py-2.5 text-[14px] text-brand-800">
              <Icons.Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{summary}</span>
            </p>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-separator px-5 py-3.5">
        <span className="hidden text-[12px] text-label-3 sm:block">
          ↵ to save · Esc to close · {mac ? "⌘J" : "Ctrl+J"} from anywhere
        </span>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="button" onClick={() => void save()} disabled={saving || !!missing} className={btnPrimary} title={missing || undefined}>
            {saving && <Spinner />}
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}
