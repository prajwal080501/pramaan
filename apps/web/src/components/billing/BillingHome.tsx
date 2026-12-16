"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { EmptyRow, GroupedSection, Icons, SegmentedControl, Spinner, StatusDot, btnIcon, button } from "../ui";
import { useQuickCreate } from "../QuickCreate";
import { BillingProfileSheet, EmailPreviewSheet } from "./BillingSheets";
import { api } from "@/lib/matter";
import {
  fmtDate,
  money,
  statusOf,
  type AgingBucket,
  type BillingProfile,
  type InvoiceSummary,
  type ReceivablesSummary,
} from "@/lib/billing";

type Filter = "unpaid" | "overdue" | "draft" | "paid" | "all";

const AGING: { key: AgingBucket; label: string; color: string }[] = [
  { key: "current", label: "Not yet due", color: "bg-brand-500" },
  { key: "1-30", label: "1–30 days", color: "bg-[#ffcc00]" },
  { key: "31-60", label: "31–60 days", color: "bg-[#ff9500]" },
  { key: "61-90", label: "61–90 days", color: "bg-[#ff6b35]" },
  { key: "90+", label: "90+ days", color: "bg-[#ff3b30]" },
];

function Figure({ label, value, tone, note }: { label: string; value: number; tone?: string; note?: string }) {
  return (
    <div className="rounded-[14px] bg-white px-4 py-3.5 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)]">
      <p className="text-[13px] text-label-2">{label}</p>
      <p className={`mt-0.5 text-[24px] font-semibold tracking-tight tabular-nums ${tone ?? "text-label"}`}>{money(value)}</p>
      {note && <p className="text-[12px] text-label-3">{note}</p>}
    </div>
  );
}

export default function BillingHome() {
  const { newInvoice, recordPayment } = useQuickCreate();
  const [summary, setSummary] = useState<ReceivablesSummary | null>(null);
  const [profile, setProfile] = useState<BillingProfile | null>(null);
  const [filter, setFilter] = useState<Filter>("unpaid");
  const [invoices, setInvoices] = useState<InvoiceSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [settings, setSettings] = useState(false);
  const [email, setEmail] = useState<{ title: string; path: string } | null>(null);

  useEffect(() => {
    let ignore = false;
    Promise.all([api<ReceivablesSummary>("/billing/summary"), api<BillingProfile>("/billing/profile")])
      .then(([s, p]) => {
        if (ignore) return;
        setSummary(s);
        setProfile(p);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [version]);

  useEffect(() => {
    let ignore = false;
    api<{ invoices: InvoiceSummary[]; nextCursor: string | null }>(`/billing/invoices?status=${filter}`)
      .then((r) => {
        if (ignore) return;
        setInvoices(r.invoices);
        setCursor(r.nextCursor);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [filter, version]);

  const reload = () => {
    setEmail(null);
    setVersion((v) => v + 1);
  };

  async function more() {
    if (!cursor) return;
    const r = await api<{ invoices: InvoiceSummary[]; nextCursor: string | null }>(`/billing/invoices?status=${filter}&cursor=${cursor}`);
    setInvoices((cur) => [...(cur ?? []), ...r.invoices]);
    setCursor(r.nextCursor);
  }

  const agingTotal = summary ? AGING.reduce((s, a) => s + summary.aging[a.key], 0) : 0;

  return (
    <div className="animate-fade-in pb-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-[34px] font-bold leading-tight tracking-tight text-label">Billing</h1>
          <p className="mt-0.5 text-[15px] text-label-2">What you&apos;re owed, what&apos;s ready to bill, and who to chase.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setSettings(true)} className={button("secondary")} aria-label="Billing settings">
            <Icons.Settings className="h-4 w-4" /> Settings
          </button>
          <button onClick={() => recordPayment()} className={button("secondary")}>
            Record Payment
          </button>
          <button onClick={() => newInvoice()} className={button("primary")}>
            <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> New Invoice
          </button>
        </div>
      </div>

      {profile && !profile.firmName && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-[14px] bg-brand-50 px-4 py-3.5 text-[15px] text-brand-800">
          <Icons.Receipt className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1">Add your firm&apos;s name, GST and bank details once. They appear on every invoice.</span>
          <button onClick={() => setSettings(true)} className={button("primary", "sm")}>
            Set Up Billing
          </button>
        </div>
      )}

      {!summary ? (
        <div className="flex justify-center py-16 text-label-3">
          <Spinner className="h-5 w-5" />
        </div>
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Figure label="Outstanding" value={summary.outstanding} note={`${summary.openInvoices} unpaid ${summary.openInvoices === 1 ? "invoice" : "invoices"}`} />
            <Figure label="Overdue" value={summary.overdue} tone={summary.overdue > 0 ? "text-sys-red" : undefined} note={summary.dso !== null ? `About ${summary.dso} days to collect (DSO)` : undefined} />
            <Figure label="Collected this month" value={summary.collectedThisMonth} tone="text-sys-green" />
            <Figure label="Ready to bill" value={summary.unbilled} note={`${summary.unbilledMatters.length} ${summary.unbilledMatters.length === 1 ? "matter" : "matters"}`} />
          </div>

          {agingTotal > 0 && (
            <section aria-label="Outstanding by age">
              <h3 className="mb-1.5 px-4 text-[13px] uppercase tracking-wide text-label-2">By age</h3>
              <div className="rounded-[12px] bg-white px-4 py-3.5 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
                <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
                  {AGING.filter((a) => summary.aging[a.key] > 0).map((a) => (
                    <div key={a.key} className={a.color} style={{ width: `${(summary.aging[a.key] / agingTotal) * 100}%` }} title={`${a.label}: ${money(summary.aging[a.key])}`} />
                  ))}
                </div>
                <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
                  {AGING.map((a) => (
                    <li key={a.key} className="flex items-center gap-1.5 text-label-2">
                      <span className={`h-2 w-2 rounded-full ${a.color}`} /> {a.label}
                      <span className="tabular-nums text-label">{money(summary.aging[a.key])}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {summary.readyFollowUps.length > 0 && (
            <GroupedSection title="Reminders ready to send" footer="Drafted from your follow-up schedule. Each one goes out only when you send it.">
              {summary.readyFollowUps.map((f) => (
                <div key={f.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Icons.Bell className="h-4 w-4 shrink-0 text-brand-600" />
                  <Link href={`/billing/invoices/${f.invoiceId}`} className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] text-label">{f.clientName ?? "Client"} · {money(f.balance)}</span>
                    <span className="block truncate text-[13px] text-label-2">
                      {f.number} · due {fmtDate(f.dueDate)}
                      {!f.clientEmail && " · no email on file"}
                    </span>
                  </Link>
                  <button
                    onClick={() => api(`/billing/follow-ups/${f.id}/skip`, { method: "POST" }).then(reload, reload)}
                    className={button("ghost", "sm")}
                  >
                    Skip
                  </button>
                  <button
                    onClick={() => setEmail({ title: "Send Reminder", path: `/billing/follow-ups/${f.id}/send` })}
                    disabled={!f.clientEmail}
                    className={button("secondary", "sm")}
                  >
                    Review & Send
                  </button>
                </div>
              ))}
            </GroupedSection>
          )}

          <div className="grid gap-8 lg:grid-cols-2">
            <GroupedSection title="Chase first" footer="Ordered by amount and days overdue. “Later than usual” compares with how fast this client has paid before.">
              {summary.attention.length === 0 ? (
                <EmptyRow>Nothing overdue.</EmptyRow>
              ) : (
                summary.attention.map((a) => (
                  <Link key={a.id} href={`/billing/invoices/${a.id}`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-label">{a.clientName ?? "Client"}</span>
                      <span className="block truncate text-[13px] text-label-2">
                        {a.number}
                        {a.daysOverdue > 0 && <span className="font-medium text-sys-red"> · {a.daysOverdue} days overdue</span>}
                        {a.laterThanUsual && <span className="text-sys-orange"> · later than usual</span>}
                        {a.usualDaysToPay !== null && <> · usually pays in {a.usualDaysToPay} days</>}
                      </span>
                    </span>
                    <span className="shrink-0 text-[15px] tabular-nums text-label">{money(a.balance)}</span>
                    <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
                  </Link>
                ))
              )}
            </GroupedSection>

            <GroupedSection title="Ready to bill" footer="Completed hearings, time, fixed fees and disbursements not yet invoiced.">
              {summary.unbilledMatters.length === 0 ? (
                <EmptyRow>All work is billed.</EmptyRow>
              ) : (
                summary.unbilledMatters.map((m) => (
                  <Link key={m.spaceId} href={`/space/${m.spaceId}?tab=billing`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-label">{m.name}</span>
                      <span className="block truncate text-[13px] text-label-2">
                        {m.clientName ?? "No client"} · {m.items} {m.items === 1 ? "item" : "items"}
                        {m.needsRate > 0 && <span className="text-sys-orange"> · {m.needsRate} need a rate</span>}
                      </span>
                    </span>
                    <span className="shrink-0 text-[15px] tabular-nums text-label">{money(m.amount)}</span>
                    <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
                  </Link>
                ))
              )}
            </GroupedSection>
          </div>

          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[22px] font-bold tracking-tight text-label">Invoices</h2>
              <SegmentedControl<Filter>
                label="Filter invoices"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "unpaid", label: "Unpaid" },
                  { value: "overdue", label: "Overdue" },
                  { value: "draft", label: "Drafts" },
                  { value: "paid", label: "Paid" },
                  { value: "all", label: "All" },
                ]}
              />
            </div>
            <GroupedSection>
              {!invoices ? (
                <EmptyRow>Loading…</EmptyRow>
              ) : invoices.length === 0 ? (
                <EmptyRow>No invoices here.</EmptyRow>
              ) : (
                invoices.map((inv) => {
                  const st = statusOf(inv);
                  const sendable = inv.status !== "draft" && inv.status !== "void";
                  return (
                    <div key={inv.id} className="flex items-center transition-colors hover:bg-black/[0.02]">
                    <Link href={`/billing/invoices/${inv.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 pr-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] text-label">
                          {inv.client?.name ?? "No client"}
                          {inv.space && <span className="text-label-2"> · {inv.space.name}</span>}
                        </span>
                        <span className="flex items-center gap-1.5 truncate text-[13px] text-label-2">
                          <StatusDot tone={st.tone} /> {st.label} · {inv.number ?? "Draft"}
                          {inv.dueDate && inv.status !== "draft" && <> · due {fmtDate(inv.dueDate)}</>}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-[15px] tabular-nums text-label">{money(inv.total)}</span>
                        {inv.status === "partially_paid" && <span className="block text-[12px] tabular-nums text-label-2">{money(inv.balance)} due</span>}
                      </span>
                    </Link>
                    {sendable && (
                      <button
                        onClick={() => setEmail({ title: inv.sentAt ? "Send Invoice Again" : "Send Invoice", path: `/billing/invoices/${inv.id}/send` })}
                        className={`${btnIcon} ${inv.sentAt ? "text-label-3" : "text-brand-600"} hover:bg-black/[0.05]`}
                        title={inv.sentAt ? `Emailed ${fmtDate(inv.sentAt)}. Send again` : "Email to client"}
                        aria-label={`Email invoice ${inv.number ?? ""}`}
                      >
                        <Icons.Mail className="h-4 w-4" />
                      </button>
                    )}
                    <Link href={`/billing/invoices/${inv.id}`} tabIndex={-1} aria-hidden="true" className="py-3 pl-1 pr-3">
                      <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
                    </Link>
                    </div>
                  );
                })
              )}
            </GroupedSection>
            {cursor && (
              <div className="mt-3 flex justify-center">
                <button onClick={more} className={button("secondary")}>
                  Show More
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {settings && <BillingProfileSheet onClose={() => setSettings(false)} onSaved={reload} />}
      {email && <EmailPreviewSheet title={email.title} path={email.path} onClose={() => setEmail(null)} onSent={reload} />}
    </div>
  );
}
