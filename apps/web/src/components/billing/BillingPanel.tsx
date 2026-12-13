"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Checkbox, EmptyRow, GroupedSection, Icons, Spinner, StatusDot, button } from "../ui";
import { ExpenseSheet, FeeSheet, TimeSheet } from "./BillingSheets";
import type { OpenSource } from "../ChatPanel";
import { api } from "@/lib/matter";
import {
  FEE_KIND_LABEL,
  fmtDate,
  fmtMinutes,
  money,
  statusOf,
  type Expense,
  type FeeItem,
  type SpaceBilling,
  type TimeEntry,
  type UnbilledItem,
} from "@/lib/billing";

/* ---------- Timer: start time in localStorage, so it survives navigation and reloads ---------- */

const timerKey = (spaceId: string) => `verbatix:timer:${spaceId}`;
const TIMER_EVENT = "verbatix-timer";
const subscribeTimer = (cb: () => void) => {
  window.addEventListener("storage", cb);
  window.addEventListener(TIMER_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(TIMER_EVENT, cb);
  };
};
function useTimer(spaceId: string) {
  const started = useSyncExternalStore(
    subscribeTimer,
    () => Number(localStorage.getItem(timerKey(spaceId))) || null,
    () => null
  );
  const set = (v: number | null) => {
    if (v) localStorage.setItem(timerKey(spaceId), String(v));
    else localStorage.removeItem(timerKey(spaceId));
    window.dispatchEvent(new Event(TIMER_EVENT));
  };
  return [started, set] as const;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return <span className="tabular-nums">{`${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`}</span>;
}

const keyOf = (u: Pick<UnbilledItem, "sourceType" | "sourceId">) => `${u.sourceType}:${u.sourceId}`;

const SOURCE_ICON: Record<UnbilledItem["sourceType"], string> = {
  reminder: "bg-[#af52de]",
  time: "bg-brand-500",
  expense: "bg-[#ff9500]",
  fee: "bg-[#34c759]",
};

export default function BillingPanel({ spaceId, onOpenSource }: { spaceId: string; onOpenSource: OpenSource }) {
  const router = useRouter();
  const [data, setData] = useState<SpaceBilling | null>(null);
  const [version, setVersion] = useState(0);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<
    | { kind: "fee"; fee?: FeeItem }
    | { kind: "time"; entry?: TimeEntry; minutes?: number }
    | { kind: "expense"; expense?: Expense }
    | null
  >(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [timer, setTimer] = useTimer(spaceId);

  useEffect(() => {
    let ignore = false;
    api<SpaceBilling>(`/spaces/${spaceId}/billing`)
      .then((d) => !ignore && setData(d))
      .catch((e) => !ignore && setError(e instanceof Error ? e.message : "Could not load billing"));
    return () => {
      ignore = true;
    };
  }, [spaceId, version]);

  const reload = () => {
    setSheet(null);
    setVersion((v) => v + 1);
  };

  async function dismiss(path: string) {
    await api(path, { method: "POST" }).catch(() => {});
    reload();
  }

  function stopTimer() {
    if (!timer) return;
    const minutes = Math.max(1, Math.round((Date.now() - timer) / 60_000));
    setTimer(null);
    setSheet({ kind: "time", minutes });
  }

  if (!data) {
    return error ? (
      <p className="mx-auto max-w-3xl rounded-[12px] bg-white p-4 text-[15px] text-sys-red">{error}</p>
    ) : (
      <div className="mx-auto max-w-3xl space-y-2 rounded-[12px] bg-white p-4">
        <div className="skeleton h-4 w-1/3" />
        <div className="skeleton h-4 w-2/3" />
      </div>
    );
  }

  const suggestedFees = data.fees.filter((f) => f.status === "suggested");
  const fees = data.fees.filter((f) => f.status === "active");
  const suggestedExpenses = data.expenses.filter((e) => e.status === "suggested");
  const expenses = data.expenses.filter((e) => e.status === "active");
  const selected = data.unbilled.filter((u) => !excluded.has(keyOf(u)));
  const selectedTotal = selected.reduce((s, u) => s + u.amount, 0);
  const hasAppearanceFee = fees.some((f) => f.kind === "per_appearance");

  async function createInvoice() {
    setCreating(true);
    setError("");
    try {
      const inv = await api<{ id: string }>("/billing/invoices", {
        method: "POST",
        body: { spaceId, sources: selected.map((u) => ({ type: u.sourceType, id: u.sourceId })) },
      });
      router.push(`/billing/invoices/${inv.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the invoice");
      setCreating(false);
      reload();
    }
  }

  const source = (item: { sourceDocumentId: string | null; sourceDocumentName?: string | null; sourcePage: number | null; sourceQuote: string | null }) =>
    item.sourceDocumentId && (
      <>
        {" · "}
        <button
          onClick={() => onOpenSource({ id: item.sourceDocumentId!, name: item.sourceDocumentName ?? "Document", page: item.sourcePage })}
          title={item.sourceQuote ?? undefined}
          className="text-brand-600 hover:text-brand-800"
        >
          {item.sourceDocumentName ?? "source"}
          {item.sourcePage ? `, p.${item.sourcePage}` : ""}
        </button>
      </>
    );

  return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {timer ? (
          <button onClick={stopTimer} className={`${button("secondary", "sm")} text-sys-red`}>
            <span className="h-2 w-2 animate-pulse rounded-full bg-sys-red" /> <Elapsed since={timer} /> · Stop
          </button>
        ) : (
          <button onClick={() => setTimer(Date.now())} className={button("secondary", "sm")}>
            <Icons.Clock className="h-4 w-4" /> Start Timer
          </button>
        )}
        <button onClick={() => setSheet({ kind: "time" })} className={button("secondary", "sm")}>
          Log Time
        </button>
        {!data.limited && (
          <button onClick={() => setSheet({ kind: "expense" })} className={button("secondary", "sm")}>
            Add Disbursement
          </button>
        )}
      </div>

      {error && <p className="rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red">{error}</p>}

      {(suggestedFees.length > 0 || suggestedExpenses.length > 0) && (
        <GroupedSection
          title={
            <span className="inline-flex items-center gap-1.5">
              <Icons.Sparkles className="h-3.5 w-3.5 text-brand-600" /> Found in documents
            </span>
          }
          footer="Fee terms and receipts with an amount, read from this matter's documents. Check each against the page before using it."
        >
          {suggestedFees.map((f) => (
            <div key={f.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] text-label">
                  {f.label} · <span className="tabular-nums">{money(f.amount)}</span>
                </p>
                <p className="truncate text-[13px] text-label-2">
                  {FEE_KIND_LABEL[f.kind]}
                  {source(f)}
                </p>
              </div>
              <button onClick={() => dismiss(`/spaces/${spaceId}/billing/fees/${f.id}/dismiss`)} className={button("ghost", "sm")}>
                Dismiss
              </button>
              <button onClick={() => setSheet({ kind: "fee", fee: f })} className={button("secondary", "sm")}>
                Use
              </button>
            </div>
          ))}
          {suggestedExpenses.map((e) => (
            <div key={e.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] text-label">
                  {e.description} · <span className="tabular-nums">{money(e.amount)}</span>
                </p>
                <p className="truncate text-[13px] text-label-2">
                  Disbursement
                  {source(e)}
                </p>
              </div>
              <button onClick={() => dismiss(`/spaces/${spaceId}/billing/expenses/${e.id}/dismiss`)} className={button("ghost", "sm")}>
                Dismiss
              </button>
              <button onClick={() => setSheet({ kind: "expense", expense: e })} className={button("secondary", "sm")}>
                Add
              </button>
            </div>
          ))}
        </GroupedSection>
      )}

      {!data.limited && (
        <>
      <GroupedSection
        title="Ready to bill"
        footer={
          data.unbilled.some((u) => u.needsRate) && !hasAppearanceFee
            ? "Completed hearings are billed at the matter's per-hearing fee. Add one under Fee terms."
            : "Completed hearings, fixed fees, time and disbursements not yet on an invoice."
        }
      >
        {data.unbilled.length === 0 ? (
          <EmptyRow>Nothing to bill. Complete a hearing, log time or add a fee.</EmptyRow>
        ) : (
          <>
            {data.unbilled.map((u) => {
              const k = keyOf(u);
              const on = !excluded.has(k);
              return (
                <div key={k} className="flex items-center gap-3 px-4 py-2.5">
                  <Checkbox
                    checked={on}
                    onChange={(c) =>
                      setExcluded((s) => {
                        const n = new Set(s);
                        if (c) n.delete(k);
                        else n.add(k);
                        return n;
                      })
                    }
                    label={`Include ${u.description}`}
                  />
                  <span className={`h-2 w-2 shrink-0 rounded-full ${SOURCE_ICON[u.sourceType]}`} />
                  <p className={`min-w-0 flex-1 truncate text-[15px] ${on ? "text-label" : "text-label-3"}`}>{u.description}</p>
                  <span className={`shrink-0 text-[15px] tabular-nums ${u.needsRate ? "text-sys-orange" : "text-label-2"}`}>
                    {u.needsRate ? "No rate" : money(u.amount)}
                  </span>
                </div>
              );
            })}
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <span className="text-[15px] text-label-2">
                {selected.length} of {data.unbilled.length} · <b className="font-semibold text-label tabular-nums">{money(selectedTotal)}</b>
              </span>
              <button onClick={createInvoice} disabled={creating || selected.length === 0} className={button("primary", "sm")}>
                {creating && <Spinner />} Create Invoice
              </button>
            </div>
          </>
        )}
      </GroupedSection>

      <GroupedSection
        title="Fee terms"
        action={
          <button onClick={() => setSheet({ kind: "fee" })} className="text-[15px] text-brand-600 hover:text-brand-800">
            Add
          </button>
        }
      >
        {fees.length === 0 ? (
          <EmptyRow>No fee terms. Add the per-hearing fee, hourly rate or a fixed fee agreed for this matter.</EmptyRow>
        ) : (
          fees.map((f) => (
            <button key={f.id} onClick={() => setSheet({ kind: "fee", fee: f })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-black/[0.02]">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] text-label">{f.label}</span>
                <span className="block truncate text-[13px] text-label-2">
                  {FEE_KIND_LABEL[f.kind]}
                  {f.billed && " · Billed"}
                </span>
              </span>
              <span className="shrink-0 text-[15px] tabular-nums text-label-2">{money(f.amount)}</span>
              <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
            </button>
          ))
        )}
      </GroupedSection>
        </>
      )}

      {data.time.length > 0 && (
        <GroupedSection title="Time">
          {data.time.slice(0, 20).map((t) => (
            <button
              key={t.id}
              onClick={() => !t.billed && setSheet({ kind: "time", entry: t })}
              disabled={t.billed}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors enabled:hover:bg-black/[0.02]"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] text-label">{t.description}</span>
                <span className="block truncate text-[13px] text-label-2">
                  {fmtDate(t.date)} · {fmtMinutes(t.minutes)}
                  {!t.billable ? " · Not billable" : t.billed ? " · Billed" : ""}
                </span>
              </span>
              <span className="shrink-0 text-[15px] tabular-nums text-label-2">{money(Math.round((t.rate * t.minutes) / 60))}</span>
            </button>
          ))}
        </GroupedSection>
      )}

      {expenses.length > 0 && (
        <GroupedSection title="Disbursements">
          {expenses.map((e) => (
            <button
              key={e.id}
              onClick={() => !e.billed && setSheet({ kind: "expense", expense: e })}
              disabled={e.billed}
              className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors enabled:hover:bg-black/[0.02]"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] text-label">{e.description}</span>
                <span className="block truncate text-[13px] text-label-2">
                  {fmtDate(e.date)}
                  {e.billed ? " · Billed" : ""}
                </span>
              </span>
              <span className="shrink-0 text-[15px] tabular-nums text-label-2">{money(e.amount)}</span>
            </button>
          ))}
        </GroupedSection>
      )}

      {data.invoices.length > 0 && (
        <GroupedSection title="Invoices">
          {data.invoices.map((inv) => {
            const st = statusOf(inv);
            return (
              <Link key={inv.id} href={`/billing/invoices/${inv.id}`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] text-label">{inv.number ?? "Draft"}</span>
                  <span className="flex items-center gap-1.5 truncate text-[13px] text-label-2">
                    <StatusDot tone={st.tone} /> {st.label}
                    {inv.issueDate && <> · {fmtDate(inv.issueDate)}</>}
                  </span>
                </span>
                <span className="shrink-0 text-[15px] tabular-nums text-label-2">{money(inv.total)}</span>
                <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
              </Link>
            );
          })}
        </GroupedSection>
      )}

      {sheet?.kind === "fee" && <FeeSheet spaceId={spaceId} fee={sheet.fee} onClose={() => setSheet(null)} onSaved={reload} />}
      {sheet?.kind === "time" && (
        <TimeSheet
          spaceId={spaceId}
          entry={sheet.entry}
          initialMinutes={sheet.minutes}
          defaultRate={data.hourlyRate}
          onClose={() => setSheet(null)}
          onSaved={reload}
        />
      )}
      {sheet?.kind === "expense" && <ExpenseSheet spaceId={spaceId} expense={sheet.expense} onClose={() => setSheet(null)} onSaved={reload} />}
    </div>
  );
}
