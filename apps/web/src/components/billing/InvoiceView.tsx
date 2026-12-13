"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GroupedSection, Icons, SegmentedControl, Spinner, StatusDot, btnIcon, button, useConfirm } from "../ui";
import ClientPicker from "../ClientPicker";
import { EmailPreviewSheet, PaymentSheet } from "./BillingSheets";
import { api, type ClientRef } from "@/lib/matter";
import {
  GST_STATES,
  METHOD_LABEL,
  STATE_OPTIONS,
  TAX_MODE_LABEL,
  fmtDate,
  fmtQty,
  isoDay,
  money,
  statusOf,
  type InvoiceDetail,
  type TaxMode,
} from "@/lib/billing";

interface DraftLine {
  key: string;
  id?: string;
  kind: "fee" | "time" | "expense";
  description: string;
  quantity: string;
  rate: string;
  /** Set when this line bills tracked work (a hearing, time entry, expense or fixed fee). */
  linked: boolean;
}

const toDraftLines = (inv: InvoiceDetail): DraftLine[] =>
  inv.lines.map((l) => ({
    key: l.id,
    id: l.id,
    kind: l.kind,
    description: l.description,
    quantity: fmtQty(l.quantity),
    rate: String(l.rate / 100),
    linked: !!l.sourceType,
  }));

const num = (s: string) => Number(s.replace(/,/g, "")) || 0;
const cell = "w-full rounded-[6px] bg-transparent px-1.5 py-1 text-[14px] text-label outline-none ring-brand-500/35 focus:bg-white focus:ring-[3px]";

export default function InvoiceView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const confirm = useConfirm();
  const [inv, setInv] = useState<InvoiceDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [edits, setEdits] = useState(0);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<{ kind: "pay" } | { kind: "email"; title: string; path: string } | null>(null);
  const [version, setVersion] = useState(0);
  const saved = useRef(0);

  useEffect(() => {
    let ignore = false;
    api<InvoiceDetail>(`/billing/invoices/${id}`)
      .then((d) => {
        if (ignore) return;
        setInv(d);
        setLines(toDraftLines(d));
      })
      .catch(() => !ignore && setMissing(true));
    return () => {
      ignore = true;
    };
  }, [id, version]);

  const reload = () => {
    setSheet(null);
    setVersion((v) => v + 1);
  };

  /** PATCH the draft; returns the saved invoice. Lines get the ids the server gave them. */
  async function save(extra: Record<string, unknown> = {}) {
    if (!inv) return null;
    setSaving(true);
    setError("");
    try {
      const body = {
        ...extra,
        lines: lines.map((l) => ({
          id: l.id,
          kind: l.kind,
          description: l.description.trim() || "Professional services",
          quantity: num(l.quantity) || 1,
          rate: num(l.rate),
          taxable: l.kind !== "expense",
        })),
      };
      const d = await api<InvoiceDetail>(`/billing/invoices/${id}`, { method: "PATCH", body });
      setInv(d);
      setLines((cur) => (cur.length === d.lines.length ? cur.map((l, i) => ({ ...l, id: d.lines[i].id })) : cur));
      saved.current = edits;
      return d;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      return null;
    } finally {
      setSaving(false);
    }
  }

  // Autosave line edits shortly after typing stops.
  useEffect(() => {
    if (!edits || edits === saved.current) return;
    const t = setTimeout(() => void save(), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edits]);

  const editLine = (key: string, patch: Partial<DraftLine>) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setEdits((n) => n + 1);
  };
  const removeLine = (key: string) => {
    setLines((ls) => ls.filter((l) => l.key !== key));
    setEdits((n) => n + 1);
  };
  const addLine = (kind: DraftLine["kind"]) => {
    setLines((ls) => [
      ...ls,
      { key: crypto.randomUUID(), kind, description: kind === "expense" ? "Court fee" : "", quantity: "1", rate: "", linked: false },
    ]);
    setEdits((n) => n + 1);
  };

  async function setField(field: Record<string, unknown>) {
    await save(field);
  }

  async function act(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setError("");
    try {
      await fn();
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy("");
    }
  }

  async function issue() {
    if (!inv) return;
    const ok = await confirm({
      title: "Issue this invoice?",
      message: "It gets the next invoice number and can't be edited afterwards. Follow-ups are scheduled from the due date.",
      confirmLabel: "Issue",
    });
    if (!ok) return;
    if (edits !== saved.current && !(await save())) return;
    await act("issue", () => api(`/billing/invoices/${id}/issue`, { method: "POST" }));
  }

  async function remove() {
    if (!(await confirm({ title: "Delete this draft?", confirmLabel: "Delete", destructive: true }))) return;
    await api(`/billing/invoices/${id}`, { method: "DELETE" });
    router.push("/billing");
  }

  async function voidIt() {
    if (!inv) return;
    const ok = await confirm({
      title: `Void ${inv.number}?`,
      message: "The number stays used. Payments on it go back to the client's retainer, and its work can be billed again.",
      confirmLabel: "Void",
      destructive: true,
    });
    if (ok) await act("void", () => api(`/billing/invoices/${id}/void`, { method: "POST", body: { reason: "Voided" } }));
  }

  if (missing) {
    return (
      <div className="mx-auto max-w-3xl rounded-[14px] bg-white px-6 py-16 text-center shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
        <h1 className="text-[20px] font-semibold text-label">Invoice Not Found</h1>
        <Link href="/billing" className={`${button("secondary")} mt-6`}>
          Back to Billing
        </Link>
      </div>
    );
  }
  if (!inv) {
    return (
      <div className="flex justify-center py-16 text-label-3">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  const draft = inv.status === "draft";
  const open = inv.status === "issued" || inv.status === "partially_paid";
  const st = statusOf(inv);
  const { firm, client, matter } = inv.snapshot;
  const readyFollowUps = inv.followUps.filter((f) => f.status === "ready");

  return (
    <div className="mx-auto max-w-4xl animate-fade-in pb-10">
      <Link href="/billing" className="mb-4 inline-flex items-center gap-0.5 text-[15px] text-brand-600 hover:text-brand-800">
        <Icons.ChevronLeft className="h-4 w-4" /> Billing
      </Link>

      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight text-label">{inv.number ?? "Draft Invoice"}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-[15px] text-label-2">
            <StatusDot tone={st.tone} /> {st.label}
            {open && <> · {money(inv.balance)} due {fmtDate(inv.dueDate)}</>}
            {inv.sentAt && <> · Sent</>}
            {saving && <span className="ml-2 text-[13px] text-label-3">Saving…</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/api/billing/invoices/${id}/pdf`} target="_blank" rel="noreferrer" className={button("secondary", "sm")}>
            <Icons.File className="h-4 w-4" /> PDF
          </a>
          {draft && (
            <>
              <button onClick={remove} className={button("destructive", "sm")}>
                Delete
              </button>
              <button onClick={issue} disabled={!!busy || lines.length === 0} className={button("primary", "sm")}>
                {busy === "issue" && <Spinner />} Issue Invoice
              </button>
            </>
          )}
          {!draft && inv.status !== "void" && (
            <button onClick={voidIt} disabled={!!busy} className={button("destructive", "sm")}>
              Void
            </button>
          )}
          {(open || inv.status === "paid") && (
            <button onClick={() => setSheet({ kind: "email", title: "Send Invoice", path: `/billing/invoices/${id}/send` })} className={button("secondary", "sm")}>
              <Icons.Mail className="h-4 w-4" /> {inv.sentAt ? "Send Again" : "Send"}
            </button>
          )}
          {open && (
            <button onClick={() => setSheet({ kind: "pay" })} className={button("primary", "sm")}>
              Record Payment
            </button>
          )}
        </div>
      </div>

      {error && <p className="mb-4 rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red" role="alert">{error}</p>}

      {open && (inv.retainerAvailable > 0 || inv.razorpayConfigured || readyFollowUps.length > 0) && (
        <div className="mb-5 space-y-2">
          {readyFollowUps.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center gap-3 rounded-[12px] bg-brand-50 px-4 py-3 text-[15px] text-brand-800">
              <Icons.Bell className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">A payment reminder is ready to send.</span>
              <button onClick={() => act("skip", () => api(`/billing/follow-ups/${f.id}/skip`, { method: "POST" }))} className={button("ghost", "sm")}>
                Skip
              </button>
              <button onClick={() => setSheet({ kind: "email", title: "Send Reminder", path: `/billing/follow-ups/${f.id}/send` })} className={button("primary", "sm")}>
                Review & Send
              </button>
            </div>
          ))}
          {inv.retainerAvailable > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-[12px] bg-white px-4 py-3 text-[15px] shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
              <span className="min-w-0 flex-1 text-label">
                {client?.name} has <b className="font-semibold">{money(inv.retainerAvailable)}</b> retainer available.
              </span>
              <button onClick={() => act("retainer", () => api(`/billing/invoices/${id}/apply-retainer`, { method: "POST", body: {} }))} disabled={!!busy} className={button("secondary", "sm")}>
                {busy === "retainer" && <Spinner />} Apply {money(Math.min(inv.retainerAvailable, inv.balance))}
              </button>
            </div>
          )}
          {inv.razorpayConfigured && (
            <div className="flex flex-wrap items-center gap-3 rounded-[12px] bg-white px-4 py-3 text-[15px] shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
              {inv.razorpayLinkUrl ? (
                <>
                  <span className="min-w-0 flex-1 truncate text-label">
                    Pay link: <a href={inv.razorpayLinkUrl} target="_blank" rel="noreferrer" className="text-brand-600">{inv.razorpayLinkUrl}</a>
                  </span>
                  <button onClick={() => navigator.clipboard.writeText(inv.razorpayLinkUrl!)} className={button("secondary", "sm")}>
                    Copy
                  </button>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 text-label-2">Let the client pay online by UPI, card or netbanking.</span>
                  <button onClick={() => act("link", () => api(`/billing/invoices/${id}/payment-link`, { method: "POST" }))} disabled={!!busy} className={button("secondary", "sm")}>
                    {busy === "link" && <Spinner />} Create Pay Link
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {draft && (
        <GroupedSection className="mb-5" footer={inv.taxMode === "reverse_charge" ? "The invoice states that GST is payable by the client under reverse charge." : undefined}>
          <div className="flex min-h-11 flex-wrap items-center gap-4 px-4 py-1.5">
            <span className="w-28 shrink-0 text-[15px] text-label">Client</span>
            <ClientPicker
              compact
              value={inv.client ? { id: inv.client.id, name: inv.client.name, type: inv.client.type } : null}
              onChange={(c: ClientRef | null) => setField({ clientId: c?.id ?? null })}
            />
          </div>
          <div className="flex min-h-11 items-center gap-4 px-4 py-1.5">
            <label htmlFor="inv-issue" className="w-28 shrink-0 text-[15px] text-label">Invoice date</label>
            <input id="inv-issue" type="date" value={isoDay(inv.issueDate)} onChange={(e) => setField({ issueDate: e.target.value || null })} className="min-w-0 flex-1 bg-transparent text-right text-[15px] text-label outline-none" />
          </div>
          <div className="flex min-h-11 items-center gap-4 px-4 py-1.5">
            <label htmlFor="inv-due" className="w-28 shrink-0 text-[15px] text-label">Due date</label>
            <input id="inv-due" type="date" value={isoDay(inv.dueDate)} onChange={(e) => setField({ dueDate: e.target.value || null })} className="min-w-0 flex-1 bg-transparent text-right text-[15px] text-label outline-none" />
          </div>
          <div className="flex min-h-11 flex-wrap items-center gap-4 px-4 py-2">
            <span className="w-28 shrink-0 text-[15px] text-label">GST</span>
            <SegmentedControl<TaxMode>
              label="GST"
              value={inv.taxMode}
              onChange={(t) => setField({ taxMode: t })}
              className="ml-auto"
              options={(Object.keys(TAX_MODE_LABEL) as TaxMode[]).map((t) => ({ value: t, label: TAX_MODE_LABEL[t] }))}
            />
          </div>
          {inv.taxMode === "forward" && (
            <div className="flex min-h-11 items-center gap-4 px-4 py-1.5">
              <label htmlFor="inv-pos" className="w-28 shrink-0 text-[15px] text-label">Place of supply</label>
              <select id="inv-pos" value={inv.placeOfSupply ?? ""} onChange={(e) => setField({ placeOfSupply: e.target.value || null })} className="min-w-0 flex-1 cursor-pointer appearance-none bg-transparent text-[15px] text-brand-600 outline-none [text-align-last:right]">
                <option value="">Choose</option>
                {STATE_OPTIONS.map(([code, name]) => (
                  <option key={code} value={code}>{name}</option>
                ))}
              </select>
            </div>
          )}
          {!firm.name && (
            <div className="px-4 py-2.5 text-[13px] text-sys-orange">Add your firm&apos;s name and details in Billing Settings before issuing.</div>
          )}
        </GroupedSection>
      )}

      {/* The invoice as the client sees it. */}
      <article className="overflow-hidden rounded-[14px] bg-white p-6 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_24px_rgb(0_0_0/0.05)] sm:p-8">
        <header className="flex flex-wrap justify-between gap-6">
          <div className="min-w-0">
            <p className="text-[20px] font-semibold text-label">{firm.name || "Your firm"}</p>
            {firm.address && <p className="mt-0.5 whitespace-pre-line text-[13px] text-label-2">{firm.address}</p>}
            <p className="text-[13px] text-label-2">{[firm.gstin && `GSTIN ${firm.gstin}`, firm.pan && `PAN ${firm.pan}`].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="text-right text-[13px] text-label-2">
            <p className="text-[15px] font-semibold tracking-wide text-label">{firm.gstRegistered ? "TAX INVOICE" : "INVOICE"}</p>
            <p>No. {inv.number ?? "assigned on issue"}</p>
            <p>Date {inv.issueDate ? fmtDate(inv.issueDate) : "on issue"}</p>
            <p>Due {inv.dueDate ? fmtDate(inv.dueDate) : "per payment terms"}</p>
            {inv.placeOfSupply && <p>Place of supply {GST_STATES[inv.placeOfSupply]}</p>}
          </div>
        </header>

        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-label-3">Bill to</p>
            <p className="mt-0.5 text-[15px] font-semibold text-label">{client?.name ?? "No client yet"}</p>
            {client?.contactPerson && <p className="text-[13px] text-label-2">Attn: {client.contactPerson}</p>}
            {client?.address && <p className="whitespace-pre-line text-[13px] text-label-2">{client.address}</p>}
            {client?.gstin && <p className="text-[13px] text-label-2">GSTIN {client.gstin}</p>}
          </div>
          {matter && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-label-3">Matter</p>
              <p className="mt-0.5 text-[15px] font-semibold text-label">{matter.name}</p>
              <p className="text-[13px] text-label-2">{[matter.matterNumber, matter.caseNumber, matter.court].filter(Boolean).join(" · ")}</p>
            </div>
          )}
        </div>

        <div className="mt-6 overflow-x-auto">
          <table className={`w-full text-[14px] ${draft ? "min-w-[520px]" : ""}`}>
            <thead>
              <tr className="border-b border-separator text-left text-[12px] text-label-3">
                <th className="py-2 pr-2 font-medium">Description</th>
                <th className={`w-16 py-2 text-right font-medium ${draft ? "" : "max-sm:hidden"}`}>Qty</th>
                <th className={`w-28 py-2 text-right font-medium ${draft ? "" : "max-sm:hidden"}`}>Rate</th>
                <th className="w-28 py-2 text-right font-medium">Amount</th>
                {draft && <th className="w-8" />}
              </tr>
            </thead>
            <tbody>
              {draft
                ? lines.map((l) => (
                    <tr key={l.key} className="border-b border-separator/60 align-top">
                      <td className="py-1 pr-2">
                        <div className="flex items-center gap-1.5">
                          {l.linked && <span title="Bills tracked work" className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />}
                          <input value={l.description} onChange={(e) => editLine(l.key, { description: e.target.value })} placeholder="Description" aria-label="Description" className={cell} />
                        </div>
                        {l.kind === "expense" && <p className="px-1.5 text-[12px] text-label-3">Disbursement · no GST</p>}
                      </td>
                      <td className="py-1">
                        <input value={l.quantity} inputMode="decimal" onChange={(e) => editLine(l.key, { quantity: e.target.value.replace(/[^\d.]/g, "") })} aria-label="Quantity" className={`${cell} text-right tabular-nums`} />
                      </td>
                      <td className="py-1">
                        <input value={l.rate} inputMode="decimal" onChange={(e) => editLine(l.key, { rate: e.target.value.replace(/[^\d.,]/g, "") })} aria-label="Rate" className={`${cell} text-right tabular-nums`} />
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-label">{money(Math.round(num(l.quantity) * num(l.rate) * 100))}</td>
                      <td className="py-1.5 pl-1">
                        <button onClick={() => removeLine(l.key)} aria-label="Remove line" className={`${btnIcon} h-7 w-7 text-label-3 hover:bg-sys-red-bg hover:text-sys-red`}>
                          <Icons.Close className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                : inv.lines.map((l) => (
                    <tr key={l.id} className="border-b border-separator/60">
                      <td className="py-2.5 pr-2 text-label">
                        {l.description}
                        {l.kind === "expense" && <span className="text-label-3"> (disbursement)</span>}
                        <span className="block text-[12px] tabular-nums text-label-3 sm:hidden">
                          {fmtQty(l.quantity)}{l.kind === "time" ? " h" : ""} × {money(l.rate)}
                        </span>
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-label-2 max-sm:hidden">{fmtQty(l.quantity)}{l.kind === "time" ? " h" : ""}</td>
                      <td className="py-2.5 text-right tabular-nums text-label-2 max-sm:hidden">{money(l.rate)}</td>
                      <td className="py-2.5 pl-2 text-right align-top tabular-nums text-label">{money(l.amount)}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
          {draft && (
            <div className="mt-2 flex gap-2">
              <button onClick={() => addLine("fee")} className={button("ghost", "sm")}>
                <Icons.Plus className="h-4 w-4" /> Add Line
              </button>
              <button onClick={() => addLine("expense")} className={button("ghost", "sm")}>
                <Icons.Plus className="h-4 w-4" /> Add Disbursement
              </button>
            </div>
          )}
        </div>

        <dl className="ml-auto mt-4 w-full max-w-xs space-y-1 text-[14px]">
          <div className="flex justify-between text-label-2"><dt>Subtotal</dt><dd className="tabular-nums">{money(inv.subtotal)}</dd></div>
          {inv.cgst > 0 && <div className="flex justify-between text-label-2"><dt>CGST 9%</dt><dd className="tabular-nums">{money(inv.cgst)}</dd></div>}
          {inv.sgst > 0 && <div className="flex justify-between text-label-2"><dt>SGST 9%</dt><dd className="tabular-nums">{money(inv.sgst)}</dd></div>}
          {inv.igst > 0 && <div className="flex justify-between text-label-2"><dt>IGST 18%</dt><dd className="tabular-nums">{money(inv.igst)}</dd></div>}
          <div className="flex justify-between border-t border-separator pt-1.5 text-[17px] font-semibold text-label"><dt>Total</dt><dd className="tabular-nums">{money(inv.total)}</dd></div>
          {inv.amountPaid > 0 && (
            <>
              <div className="flex justify-between text-label-2"><dt>Paid</dt><dd className="tabular-nums">− {money(inv.amountPaid)}</dd></div>
              <div className="flex justify-between font-semibold text-label"><dt>Balance due</dt><dd className="tabular-nums">{money(inv.balance)}</dd></div>
            </>
          )}
        </dl>
        {inv.taxMode === "reverse_charge" && (
          <p className="mt-4 text-[13px] text-label-2"><b className="font-semibold text-label">Tax payable on reverse charge basis: Yes.</b> GST on these legal services is payable by the recipient.</p>
        )}
        {(firm.upiId || firm.bankDetails) && (
          <div className="mt-5 text-[13px] text-label-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-label-3">Payment details</p>
            {firm.upiId && <p>UPI: {firm.upiId}</p>}
            {firm.bankDetails && <p className="whitespace-pre-line">{firm.bankDetails}</p>}
          </div>
        )}
      </article>

      {inv.allocations.length > 0 && (
        <GroupedSection title="Payments" className="mt-6">
          {inv.allocations.map((a) => (
            <div key={a.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] text-label">{METHOD_LABEL[a.payment.method]}{a.payment.reference ? ` · ${a.payment.reference}` : ""}</span>
                <span className="block text-[13px] text-label-2">{fmtDate(a.payment.date)}{a.amount < a.payment.amount ? ` · of ${money(a.payment.amount)} received` : ""}</span>
              </span>
              <span className="shrink-0 text-[15px] tabular-nums text-label">{money(a.amount)}</span>
            </div>
          ))}
        </GroupedSection>
      )}

      {inv.followUps.length > 0 && (
        <GroupedSection title="Payment reminders" className="mt-6" footer="Drafted on these dates. Nothing is emailed until you review and send it.">
          {inv.followUps.map((f) => (
            <div key={f.id} className="flex items-center gap-3 px-4 py-2.5 text-[15px]">
              <span className="min-w-0 flex-1 text-label">{fmtDate(f.dueAt)}</span>
              <span className="text-label-2">{{ pending: "Scheduled", ready: "Ready to send", sent: "Sent", skipped: "Skipped" }[f.status]}</span>
            </div>
          ))}
        </GroupedSection>
      )}

      {sheet?.kind === "pay" && (
        <PaymentSheet invoice={{ id, number: inv.number, balance: inv.balance, clientName: client?.name ?? null }} onClose={() => setSheet(null)} onSaved={reload} />
      )}
      {sheet?.kind === "email" && <EmailPreviewSheet title={sheet.title} path={sheet.path} onClose={() => setSheet(null)} onSent={reload} />}
    </div>
  );
}
