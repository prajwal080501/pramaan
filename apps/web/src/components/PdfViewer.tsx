"use client";

import { useEffect, useState } from "react";
import { Icons } from "./icons";
import { Modal, ModalHeader, usePresence } from "./ui";

type SummaryState =
  | { status: "loading" | "generating" }
  | { status: "ready"; summary: string; suggestedQuestions: string[] }
  | { status: "unavailable"; reason: string };

/** Fired when a summary is first written, so the document list can show it without reloading. */
export const SUMMARY_EVENT = "pramaan:summary";

export default function PdfViewer({
  spaceId,
  docId,
  docName,
  page = null,
  onClose,
}: {
  spaceId: string;
  docId: string;
  docName: string;
  /** Open at this page (browser PDF viewers honour the #page= fragment). */
  page?: number | null;
  onClose: () => void;
}) {
  return (
    <Modal onClose={onClose} className="flex h-full max-h-[56rem] max-w-5xl flex-col overflow-hidden">
      <ModalHeader
        title={docName}
        subtitle={page ? `Opened at page ${page}, where the cited passage is` : undefined}
        onClose={onClose}
      />
      <div className="relative flex-1 border-t border-separator bg-[#525659]">
        <iframe
          key={`${docId}-${page ?? ""}`}
          src={`/api/spaces/${spaceId}/documents/${docId}${page ? `#page=${page}` : ""}`}
          className="h-full w-full"
          title={docName}
        />
        <SummaryTip key={docId} spaceId={spaceId} docId={docId} />
      </div>
    </Modal>
  );
}

/**
 * "About this document": the saved summary of this version, shown as a tooltip when the PDF
 * opens. The first open of a version writes it (one small AI call); every later open reads it.
 */
function SummaryTip({ spaceId, docId }: { spaceId: string; docId: string }) {
  const [state, setState] = useState<SummaryState>({ status: "loading" });
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let ignore = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const load = () =>
      fetch(`/api/spaces/${spaceId}/documents/${docId}/summary`)
        .then((r) => (r.ok ? r.json() : { status: "unavailable", reason: "The summary couldn't be loaded." }))
        .then((s: SummaryState) => {
          if (ignore) return;
          if (s.status === "generating" && tries++ < 12) {
            setState(s);
            timer = setTimeout(load, 2500); // someone else's open is writing it
            return;
          }
          setState(s.status === "generating" ? { status: "unavailable", reason: "The summary is taking longer than usual. Open the document again in a minute." } : s);
          if (s.status === "ready") window.dispatchEvent(new CustomEvent(SUMMARY_EVENT, { detail: { docId, ...s } }));
        })
        .catch(() => !ignore && setState({ status: "unavailable", reason: "The summary couldn't be loaded." }));
    load();
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [spaceId, docId]);

  const busy = state.status === "loading" || state.status === "generating";
  const tip = usePresence(open);

  return (
    <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col items-start sm:left-4 sm:right-auto">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-white/95 py-1.5 pl-2 pr-3 text-[13px] font-semibold text-brand-600 shadow-[0_4px_16px_rgb(0_0_0/0.18)] backdrop-blur transition-transform hover:scale-[1.03] active:scale-95 animate-fade-in"
      >
        <Icons.Sparkles className={`h-4 w-4 ${busy ? "animate-sparkle" : ""}`} />
        About this document
      </button>

      {tip.mounted && (
        <div
          role="tooltip"
          data-closing={tip.closing || undefined}
          className="mac-popover pointer-events-auto relative mt-2.5 w-full max-w-md origin-[1.9rem_0] sm:w-[26rem]"
        >
          <span aria-hidden className="absolute -top-1.5 left-6 h-3 w-3 rotate-45 rounded-[2px] bg-white" />
          <div className="relative overflow-hidden rounded-[18px] bg-white p-4 shadow-[0_18px_50px_rgb(0_0_0/0.28)]">
            <div className="pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full bg-brand-500/10 blur-2xl" />
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-label-3">
                <Icons.Sparkles className={`h-3.5 w-3.5 text-brand-500 ${busy ? "animate-sparkle" : ""}`} />
                {busy ? "Reading the document…" : "In short"}
              </p>
              <button type="button" onClick={() => setOpen(false)} aria-label="Hide summary" className="rounded-full p-1 text-label-3 transition-colors hover:bg-black/5 hover:text-label-2">
                <Icons.Close className="h-3 w-3" strokeWidth={2.6} />
              </button>
            </div>

            {busy && (
              <div className="space-y-2 py-1" aria-label="Writing the summary">
                <div className="skeleton h-3 w-full" />
                <div className="skeleton h-3 w-11/12" />
                <div className="skeleton h-3 w-3/5" />
              </div>
            )}

            {state.status === "ready" && (
              <p className="text-[14px] leading-relaxed text-label">
                {state.summary.split(/(\s+)/).map((w, i) =>
                  /\s+/.test(w) ? w : (
                    <span key={i} className="inline-block animate-word-in" style={{ animationDelay: `${Math.min(i, 160) * 12}ms` }}>
                      {w}
                    </span>
                  )
                )}
              </p>
            )}

            {state.status === "unavailable" && <p className="text-[13px] text-label-2">{state.reason}</p>}

            {state.status === "ready" && (
              <p className="mt-3 border-t border-separator pt-2 text-[11px] text-label-3">Written by AI from this version of the document. Check the pages before relying on it.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
