"use client";

import { useEffect, useState } from "react";
import { GroupedSection, Icons, Spinner, button, useConfirm } from "./ui";
import { ShareWithClient } from "./ClientUpdate";
import { api } from "@/lib/matter";
import type { OpenSource } from "./ChatPanel";

interface Row {
  id: string;
  date: string;
  time: string | null;
  kind: "hearing" | "deadline" | "followup" | "other" | "event";
  event: string;
  status: "open" | "done" | null;
  noteId: string | null;
  source: {
    documentId: string;
    documentName: string;
    page: number | null;
  } | null;
}

const KIND: Record<Row["kind"], string> = {
  hearing: "Hearing",
  deadline: "Deadline",
  followup: "Follow-up",
  other: "Reminder",
  event: "Event",
};

const fmt = (ymd: string) =>
  new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

/**
 * The matter's List of Dates: hearings, deadlines and dated events in order, ready to file.
 * Events the user adds are matter diary notes, so they show in the diary too.
 */
export default function ListOfDates({
  spaceId,
  onOpenSource,
  canEdit,
}: {
  spaceId: string;
  onOpenSource: OpenSource;
  canEdit: boolean;
}) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [version, setVersion] = useState(0);
  const [adding, setAdding] = useState(false);
  const [date, setDate] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let ignore = false;
    api<{ rows: Row[] }>(`/spaces/${spaceId}/matter/list-of-dates`)
      .then((d) => !ignore && setRows(d.rows))
      .catch(() => !ignore && setRows([]));
    return () => {
      ignore = true;
    };
  }, [spaceId, version]);

  async function add() {
    setBusy(true);
    setError("");
    try {
      await api(`/diary/notes`, {
        method: "POST",
        body: { date, spaceId, text: text.trim() },
      });
      setText("");
      setAdding(false);
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add");
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: Row) {
    if (
      !(await confirm({
        title: "Remove this event?",
        message: r.event,
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    try {
      await api(`/diary/notes/${r.noteId}`, { method: "DELETE" });
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove");
    }
  }

  const today = new Date().toLocaleDateString("en-CA");

  return (
    <GroupedSection
      title={
        <span className="inline-flex items-center gap-1.5">
          <Icons.Calendar className="h-3.5 w-3.5" /> List of dates
        </span>
      }
      action={
        <span className="flex items-center gap-3">
          {canEdit && (
            <button
              onClick={() => (setAdding((a) => !a), setDate((d) => d || today))}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:text-brand-800"
            >
              <Icons.Plus className="h-3.5 w-3.5" strokeWidth={2.4} /> Add event
            </button>
          )}
          <a
            href={`/api/spaces/${spaceId}/matter/list-of-dates.pdf`}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:text-brand-800"
          >
            <Icons.Printer className="h-3.5 w-3.5" /> PDF
          </a>
        </span>
      }
      footer="Hearings, deadlines and events you add, oldest first. Events from documents link to their page; the PDF lists the source, never the text."
    >
      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (date && text.trim()) void add();
          }}
          className="flex animate-slide-up flex-wrap items-center gap-2 border-b border-separator px-4 py-3"
        >
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Date"
            className="h-9 rounded-[8px] bg-fill-2 px-2.5 text-[15px] text-label focus:outline-none focus:ring-2 focus:ring-brand-500/40"
          />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. Plaint filed; notice served on respondent"
            aria-label="Event"
            maxLength={4000}
            autoFocus
            className="h-9 min-w-[200px] flex-1 rounded-[8px] bg-fill-2 px-3 text-[15px] text-label placeholder:text-label-3 focus:outline-none focus:ring-2 focus:ring-brand-500/40"
          />
          <button
            type="submit"
            disabled={busy || !date || !text.trim()}
            className={button("primary", "sm")}
          >
            {busy && <Spinner />} Add
          </button>
        </form>
      )}
      {error && <p className="px-4 py-2 text-[13px] text-sys-red">{error}</p>}

      {rows === null ? (
        <div className="space-y-2 p-4">
          <div className="skeleton h-4 w-2/3" />
          <div className="skeleton h-4 w-1/2" />
        </div>
      ) : rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-[13px] text-label-2">
          No dates yet. Add hearings, or events like filing and service.
        </p>
      ) : (
        <ol className="divide-y divide-separator">
          {rows.map((r) => (
            <li key={r.id} className="group flex items-start gap-3 px-4 py-2.5">
              <div className="w-[92px] shrink-0 pt-px text-[13px] font-semibold tabular-nums text-label">
                {fmt(r.date)}
                {r.time && (
                  <span className="block text-[11px] font-normal text-label-3">
                    {r.time}
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p
                  className={`text-[15px] leading-snug ${r.date > today ? "text-label-2" : "text-label"}`}
                >
                  {r.event}
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-label-3">
                  <span>{KIND[r.kind]}</span>
                  {r.status === "open" && r.date >= today && (
                    <span className="text-sys-orange">Upcoming</span>
                  )}
                  {r.source && (
                    <button
                      onClick={() =>
                        onOpenSource({
                          id: r.source!.documentId,
                          name: r.source!.documentName,
                          page: r.source!.page,
                        })
                      }
                      className="truncate text-brand-600 hover:text-brand-800"
                    >
                      {r.source.documentName}
                      {r.source.page ? `, p.${r.source.page}` : ""}
                    </button>
                  )}
                </p>
                {r.kind === "hearing" && r.status === "done" && canEdit && (
                  <div className="mt-1.5">
                    <ShareWithClient spaceId={spaceId} hearingId={r.id} />
                  </div>
                )}
              </div>
              {r.noteId && canEdit && (
                <button
                  onClick={() => void remove(r)}
                  className="rounded-full p-1.5 text-label-3 opacity-0 transition-opacity hover:bg-fill hover:text-sys-red focus:opacity-100 group-hover:opacity-100"
                  aria-label="Remove event"
                >
                  <Icons.Trash className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </GroupedSection>
  );
}
