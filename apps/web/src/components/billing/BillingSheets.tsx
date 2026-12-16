"use client";

import { useEffect, useState } from "react";
import {
  FormError,
  GroupedSection,
  Modal,
  ModalHeader,
  SheetFooter,
  Spinner,
  Toggle,
  btnPrimary,
  btnSecondary,
  button,
  inputClass,
  rowInputClass,
  useConfirm,
} from "../ui";
import { FormRow, SourceNote, selectClass, textareaClass } from "../MatterSheets";
import ClientPicker from "../ClientPicker";
import { api, toYmd, type ClientRef } from "@/lib/matter";
import {
  FEE_KIND_LABEL,
  METHOD_LABEL,
  STATE_OPTIONS,
  money,
  toRupees,
  type BillingProfile,
  type EmailPreview,
  type Expense,
  type FeeItem,
  type FeeKind,
  type PaymentMethod,
  type TimeEntry,
} from "@/lib/billing";

const errText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);
const amountInput = `${rowInputClass} tabular-nums`;

/** A rupee amount field: "₹" prefix, numbers only. */
function Rupees({ id, value, onChange, required, autoFocus }: { id: string; value: string; onChange: (v: string) => void; required?: boolean; autoFocus?: boolean }) {
  return (
    <span className="flex min-w-0 flex-1 items-center justify-end gap-1">
      <span className="text-[15px] text-label-3">₹</span>
      <input
        id={id}
        inputMode="decimal"
        autoFocus={autoFocus}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
        placeholder="0"
        className={`${amountInput} max-w-40`}
      />
    </span>
  );
}

/* ---------- Firm billing profile ---------- */

export function BillingProfileSheet({ onClose, onSaved }: { onClose: () => void; onSaved?: (p: BillingProfile) => void }) {
  const [profile, setProfile] = useState<BillingProfile | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [registered, setRegistered] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let ignore = false;
    api<BillingProfile>("/billing/profile")
      .then((p) => {
        if (ignore) return;
        setProfile(p);
        setRegistered(p.gstRegistered);
        setForm({
          firmName: p.firmName ?? "",
          address: p.address ?? "",
          stateCode: p.stateCode ?? "",
          gstin: p.gstin ?? "",
          pan: p.pan ?? "",
          invoicePrefix: p.invoicePrefix,
          paymentTermsDays: String(p.paymentTermsDays),
          defaultHourlyRate: p.defaultHourlyRate ? toRupees(p.defaultHourlyRate) : "",
          bankDetails: p.bankDetails ?? "",
          upiId: p.upiId ?? "",
          followUpDays: p.followUpDays.join(", "),
          razorpayKeyId: p.razorpayKeyId ?? "",
          razorpayKeySecret: "",
          razorpayWebhookSecret: "",
        });
      })
      .catch((e) => !ignore && setError(errText(e, "Could not load billing settings")));
    return () => {
      ignore = true;
    };
  }, []);

  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setSaving(true);
    setError("");
    try {
      const days = form.followUpDays.split(/[,\s]+/).filter(Boolean).map(Number);
      const body: Record<string, unknown> = {
        ...form,
        gstRegistered: registered,
        paymentTermsDays: Number(form.paymentTermsDays || 0),
        defaultHourlyRate: form.defaultHourlyRate || 0,
        followUpDays: days,
      };
      // Secrets are write-only: send them only when typed.
      if (!form.razorpayKeySecret) delete body.razorpayKeySecret;
      if (!form.razorpayWebhookSecret) delete body.razorpayWebhookSecret;
      const saved = await api<BillingProfile>("/billing/profile", { method: "PUT", body });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError(errText(err, "Could not save"));
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} className="max-w-lg">
      <ModalHeader title="Billing Settings" subtitle="Your firm's details as they appear on invoices." onClose={onClose} />
      <form onSubmit={save}>
        <div className="max-h-[68vh] overflow-y-auto bg-grouped px-4 py-4">
          <FormError message={error} />
          {!profile ? (
            <div className="flex justify-center py-10 text-label-3">
              <Spinner className="h-5 w-5" />
            </div>
          ) : (
            <div className="space-y-5">
              <GroupedSection title="Firm">
                <FormRow label="Name" htmlFor="b-name">
                  <input id="b-name" autoFocus value={form.firmName} onChange={set("firmName")} placeholder="e.g. Sharma & Associates" className={rowInputClass} />
                </FormRow>
                <FormRow label="State" htmlFor="b-state">
                  <select id="b-state" value={form.stateCode} onChange={set("stateCode")} className={selectClass}>
                    <option value="">Choose</option>
                    {STATE_OPTIONS.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </FormRow>
                <textarea value={form.address} onChange={set("address")} rows={2} placeholder="Address" aria-label="Address" className={textareaClass} />
              </GroupedSection>

              <GroupedSection
                title="GST"
                footer="Defaults only. Legal services to business clients are usually under reverse charge, and to individuals are usually exempt. You can change the tax on each invoice. Confirm your setup with your CA."
              >
                <FormRow label="GST registered">
                  <span className="flex flex-1 justify-end">
                    <Toggle checked={registered} onChange={setRegistered} label="GST registered" />
                  </span>
                </FormRow>
                {registered && (
                  <FormRow label="GSTIN" htmlFor="b-gstin">
                    <input id="b-gstin" value={form.gstin} onChange={set("gstin")} placeholder="27ABCDE1234F1Z5" className={`${rowInputClass} uppercase`} />
                  </FormRow>
                )}
                <FormRow label="PAN" htmlFor="b-pan">
                  <input id="b-pan" value={form.pan} onChange={set("pan")} placeholder="ABCDE1234F" className={`${rowInputClass} uppercase`} />
                </FormRow>
              </GroupedSection>

              <GroupedSection title="Invoices">
                <FormRow label="Number prefix" htmlFor="b-prefix">
                  <input id="b-prefix" value={form.invoicePrefix} onChange={set("invoicePrefix")} maxLength={4} className={`${rowInputClass} uppercase`} />
                </FormRow>
                <FormRow label="Payment terms" htmlFor="b-terms">
                  <span className="flex flex-1 items-center justify-end gap-1.5">
                    <input id="b-terms" inputMode="numeric" value={form.paymentTermsDays} onChange={set("paymentTermsDays")} className={`${amountInput} max-w-16`} />
                    <span className="text-[15px] text-label-3">days</span>
                  </span>
                </FormRow>
                <FormRow label="Hourly rate" htmlFor="b-rate">
                  <Rupees id="b-rate" value={form.defaultHourlyRate} onChange={(v) => setForm((f) => ({ ...f, defaultHourlyRate: v }))} />
                </FormRow>
                <FormRow label="Follow-ups" htmlFor="b-fu">
                  <input id="b-fu" value={form.followUpDays} onChange={set("followUpDays")} placeholder="-3, 0, 7, 14" className={rowInputClass} />
                </FormRow>
              </GroupedSection>
              <p className="-mt-3 px-4 text-[13px] leading-snug text-label-2">
                Follow-ups are days from the due date (−3 is three days before). Each one waits for you to review and send it.
              </p>

              <GroupedSection title="How clients pay">
                <FormRow label="UPI ID" htmlFor="b-upi">
                  <input id="b-upi" value={form.upiId} onChange={set("upiId")} placeholder="firm@okhdfcbank" className={rowInputClass} />
                </FormRow>
                <textarea value={form.bankDetails} onChange={set("bankDetails")} rows={3} placeholder={"Bank details\nA/c 1234567890 · IFSC HDFC0001234"} aria-label="Bank details" className={textareaClass} />
              </GroupedSection>

              <GroupedSection
                title="Razorpay (optional)"
                footer={
                  <>
                    Adds a Pay button to invoices. In Razorpay, add a webhook for <b>payment_link.paid</b> to{" "}
                    <span className="break-all font-mono text-[12px]">{profile.webhookUrl}</span> with the secret below.
                  </>
                }
              >
                <FormRow label="Key ID" htmlFor="b-rk">
                  <input id="b-rk" value={form.razorpayKeyId} onChange={set("razorpayKeyId")} placeholder="rzp_live_…" className={rowInputClass} autoComplete="off" />
                </FormRow>
                <FormRow label="Key secret" htmlFor="b-rs">
                  <input id="b-rs" type="password" value={form.razorpayKeySecret} onChange={set("razorpayKeySecret")} placeholder={profile.razorpayKeySecretSet ? "Saved" : "Not set"} className={rowInputClass} autoComplete="new-password" />
                </FormRow>
                <FormRow label="Webhook secret" htmlFor="b-ws">
                  <input id="b-ws" type="password" value={form.razorpayWebhookSecret} onChange={set("razorpayWebhookSecret")} placeholder={profile.razorpayWebhookSecretSet ? "Saved" : "Not set"} className={rowInputClass} autoComplete="new-password" />
                </FormRow>
              </GroupedSection>
            </div>
          )}
        </div>
        <SheetFooter>
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving || !profile} className={btnPrimary}>
            {saving && <Spinner />} Save
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}

/* ---------- Record a payment ---------- */

const METHODS: PaymentMethod[] = ["bank", "upi", "cash", "cheque", "other"];

export function PaymentSheet({
  invoice,
  client: initialClient = null,
  onClose,
  onSaved,
}: {
  /** Pay this invoice; without it the payment is a retainer for the chosen client. */
  invoice?: { id: string; number: string | null; balance: number; clientName: string | null };
  client?: ClientRef | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [client, setClient] = useState<ClientRef | null>(initialClient);
  const [amount, setAmount] = useState(invoice ? toRupees(invoice.balance) : "");
  const [date, setDate] = useState(() => toYmd(new Date()));
  const [method, setMethod] = useState<PaymentMethod>("bank");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Retries of the same submission are recorded once (see the API's Idempotency-Key handling).
  const [key] = useState(() => crypto.randomUUID());

  async function save(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/billing/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ invoiceId: invoice?.id, clientId: invoice ? undefined : client?.id ?? null, amount, date, method, reference }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not record the payment");
      onSaved();
    } catch (err) {
      setError(errText(err, "Could not record the payment"));
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} className="max-w-md">
      <ModalHeader
        title="Record Payment"
        subtitle={invoice ? `${invoice.number ?? "Invoice"} · ${money(invoice.balance)} due` : "Money received in advance stays as the client's retainer."}
        onClose={onClose}
      />
      <form onSubmit={save}>
        <div className="bg-grouped px-4 py-4">
          <FormError message={error} />
          {!invoice && (
            <div className="mb-5">
              <ClientPicker value={client} onChange={setClient} id="pay-client" />
            </div>
          )}
          <GroupedSection>
            <FormRow label="Amount" htmlFor="pay-amount">
              <Rupees id="pay-amount" value={amount} onChange={setAmount} required autoFocus />
            </FormRow>
            <FormRow label="Date" htmlFor="pay-date">
              <input id="pay-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={rowInputClass} />
            </FormRow>
            <FormRow label="Method" htmlFor="pay-method">
              <select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} className={selectClass}>
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {METHOD_LABEL[m]}
                  </option>
                ))}
              </select>
            </FormRow>
            <FormRow label="Reference" htmlFor="pay-ref">
              <input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / cheque no." className={rowInputClass} />
            </FormRow>
          </GroupedSection>
          {invoice && (
            <p className="mt-2 px-4 text-[13px] text-label-2">Anything above the amount due is kept as the client&apos;s retainer.</p>
          )}
        </div>
        <SheetFooter>
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving || (!invoice && !client) || !amount} className={btnPrimary}>
            {saving && <Spinner />} Record
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}

/* ---------- Email preview: nothing reaches a client without this ---------- */

export function EmailPreviewSheet({
  title,
  path,
  onClose,
  onSent,
}: {
  title: string;
  /** POST endpoint; "?dryRun=1" is appended for the preview. */
  path: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const [preview, setPreview] = useState<EmailPreview | null>(null);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let ignore = false;
    api<EmailPreview>(`${path}?dryRun=1`, { method: "POST" })
      .then((p) => {
        if (ignore) return;
        setPreview(p);
        setTo(p.email.to.join(", "));
        setCc(p.email.cc.join(", "));
        setSubject(p.email.subject);
        setText(p.email.text);
      })
      .catch((e) => !ignore && setError(errText(e, "Could not prepare the email")));
    return () => {
      ignore = true;
    };
  }, [path]);

  async function send() {
    setSending(true);
    setError("");
    const list = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    try {
      await api(path, { method: "POST", body: { edits: { to: list(to), cc: list(cc), subject, text } } });
      onSent();
    } catch (e) {
      setError(errText(e, "Could not send"));
      setSending(false);
    }
  }

  const field = "min-w-0 flex-1 bg-transparent text-right text-[15px] text-label placeholder:text-label-3 focus:outline-none";
  return (
    <Modal onClose={onClose} className="max-w-lg">
      <ModalHeader title={title} subtitle="Edit anything you like. It goes out only when you press Send." onClose={onClose} />
      <div className="max-h-[65vh] overflow-y-auto bg-grouped px-4 py-4">
        <FormError message={error} />
        {!preview && !error ? (
          <div className="flex justify-center py-10 text-label-3">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          preview && (
            <div className="space-y-3">
              <GroupedSection>
                <FormRow label="From">
                  <span className="min-w-0 flex-1 truncate text-right text-[15px] text-label-2">
                    {preview.from?.gmail ?? "Pramaan (replies come to you)"}
                  </span>
                </FormRow>
                <FormRow label="To" htmlFor="em-to">
                  <input id="em-to" value={to} onChange={(e) => setTo(e.target.value)} inputMode="email" className={field} />
                </FormRow>
                <FormRow label="Cc" htmlFor="em-cc">
                  <input id="em-cc" value={cc} onChange={(e) => setCc(e.target.value)} inputMode="email" placeholder="Optional" className={field} />
                </FormRow>
                <FormRow label="Subject" htmlFor="em-subject">
                  <input id="em-subject" value={subject} onChange={(e) => setSubject(e.target.value)} className={field} />
                </FormRow>
              </GroupedSection>
              <GroupedSection footer={preview.attachment ? `${preview.attachment} is attached.${preview.from?.gmail ? "" : " Connect Gmail in Settings → Team to send from your own address."}` : undefined}>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={10}
                  aria-label="Message"
                  className={`${textareaClass} leading-relaxed`}
                />
              </GroupedSection>
            </div>
          )
        )}
      </div>
      <SheetFooter>
        <button type="button" onClick={onClose} className={btnSecondary}>
          Cancel
        </button>
        <button onClick={send} disabled={!preview || sending || !to.trim()} className={btnPrimary}>
          {sending && <Spinner />} Send
        </button>
      </SheetFooter>
    </Modal>
  );
}

/* ---------- Matter work: fee term, time, expense ---------- */

export function FeeSheet({ spaceId, fee, onClose, onSaved }: { spaceId: string; fee?: FeeItem; onClose: () => void; onSaved: () => void }) {
  const confirming = fee?.status === "suggested";
  const [kind, setKind] = useState<FeeKind>(fee?.kind ?? "per_appearance");
  const [label, setLabel] = useState(fee?.label ?? "Appearance fee (per hearing)");
  const [amount, setAmount] = useState(fee ? toRupees(fee.amount) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();
  const DEFAULT_LABEL: Record<FeeKind, string> = {
    per_appearance: "Appearance fee (per hearing)",
    hourly: "Hourly rate",
    fixed: "Professional fee",
    retainer: "Retainer (advance)",
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const base = `/spaces/${spaceId}/billing/fees`;
    try {
      const body = { kind, label, amount };
      if (!fee) await api(base, { method: "POST", body });
      else if (confirming) await api(`${base}/${fee.id}/confirm`, { method: "POST", body });
      else await api(`${base}/${fee.id}`, { method: "PATCH", body });
      onSaved();
    } catch (err) {
      setError(errText(err, "Could not save"));
      setSaving(false);
    }
  }

  async function remove() {
    if (!fee) return;
    if (!(await confirm({ title: `Delete "${fee.label}"?`, confirmLabel: "Delete", destructive: true }))) return;
    try {
      await api(`/spaces/${spaceId}/billing/fees/${fee.id}`, { method: "DELETE" });
      onSaved();
    } catch (err) {
      setError(errText(err, "Could not delete"));
    }
  }

  return (
    <Modal onClose={onClose} className="max-w-md">
      <ModalHeader title={!fee ? "New Fee Term" : confirming ? "Use Fee Term" : "Edit Fee Term"} onClose={onClose} />
      <form onSubmit={save}>
        <div className="bg-grouped px-4 py-4">
          <FormError message={error} />
          <GroupedSection>
            <FormRow label="Type" htmlFor="f-kind">
              <select
                id="f-kind"
                value={kind}
                onChange={(e) => {
                  const k = e.target.value as FeeKind;
                  if (label === DEFAULT_LABEL[kind]) setLabel(DEFAULT_LABEL[k]);
                  setKind(k);
                }}
                className={selectClass}
              >
                {(Object.keys(FEE_KIND_LABEL) as FeeKind[]).map((k) => (
                  <option key={k} value={k}>
                    {FEE_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </FormRow>
            <FormRow label="Label" htmlFor="f-label">
              <input id="f-label" required value={label} onChange={(e) => setLabel(e.target.value)} className={rowInputClass} />
            </FormRow>
            <FormRow label="Amount" htmlFor="f-amount">
              <Rupees id="f-amount" value={amount} onChange={setAmount} required autoFocus={!fee} />
            </FormRow>
          </GroupedSection>
          <p className="mt-2 px-4 text-[13px] leading-snug text-label-2">
            {kind === "per_appearance"
              ? "Each completed hearing on this matter is billed at this amount."
              : kind === "hourly"
                ? "New time entries on this matter start at this rate."
                : kind === "fixed"
                  ? "Billed once, on the next invoice."
                  : "For reference. Record the advance as a payment when it arrives."}
          </p>
          {fee && <SourceNote item={fee} />}
        </div>
        <SheetFooter>
          {fee && !confirming && (
            <button type="button" onClick={remove} className={`${button("destructive")} mr-auto`}>
              Delete
            </button>
          )}
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving && <Spinner />} {confirming ? "Use" : "Save"}
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}

export function TimeSheet({
  spaceId,
  entry,
  initialMinutes,
  defaultRate,
  onClose,
  onSaved,
}: {
  spaceId: string;
  entry?: TimeEntry;
  initialMinutes?: number;
  defaultRate: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const start = entry?.minutes ?? initialMinutes ?? 30;
  const [hours, setHours] = useState(String(Math.floor(start / 60)));
  const [mins, setMins] = useState(String(start % 60));
  const [description, setDescription] = useState(entry?.description ?? "");
  const [date, setDate] = useState(entry ? entry.date.slice(0, 10) : toYmd(new Date()));
  const [rate, setRate] = useState(toRupees(entry?.rate ?? defaultRate));
  const [billable, setBillable] = useState(entry?.billable ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setSaving(true);
    setError("");
    const minutes = Number(hours || 0) * 60 + Number(mins || 0);
    try {
      const body = { minutes, description, date, rate: rate || 0, billable };
      const base = `/spaces/${spaceId}/billing/time`;
      if (entry) await api(`${base}/${entry.id}`, { method: "PATCH", body });
      else await api(base, { method: "POST", body });
      onSaved();
    } catch (err) {
      setError(errText(err, "Could not save"));
      setSaving(false);
    }
  }

  async function remove() {
    if (!entry) return;
    if (!(await confirm({ title: "Delete this time entry?", confirmLabel: "Delete", destructive: true }))) return;
    try {
      await api(`/spaces/${spaceId}/billing/time/${entry.id}`, { method: "DELETE" });
      onSaved();
    } catch (err) {
      setError(errText(err, "Could not delete"));
    }
  }

  return (
    <Modal onClose={onClose} className="max-w-md">
      <ModalHeader title={entry ? "Edit Time" : "Log Time"} onClose={onClose} />
      <form onSubmit={save}>
        <div className="bg-grouped px-4 py-4">
          <FormError message={error} />
          <input
            autoFocus
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What did you work on?"
            aria-label="Description"
            className={`${inputClass} mb-4 bg-white`}
          />
          <GroupedSection>
            <FormRow label="Time">
              <span className="flex flex-1 items-center justify-end gap-1.5">
                <input inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, ""))} aria-label="Hours" className={`${amountInput} max-w-10`} />
                <span className="text-[15px] text-label-3">h</span>
                <input inputMode="numeric" value={mins} onChange={(e) => setMins(e.target.value.replace(/\D/g, ""))} aria-label="Minutes" className={`${amountInput} max-w-10`} />
                <span className="text-[15px] text-label-3">min</span>
              </span>
            </FormRow>
            <FormRow label="Date" htmlFor="t-date">
              <input id="t-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={rowInputClass} />
            </FormRow>
            <FormRow label="Rate / hour" htmlFor="t-rate">
              <Rupees id="t-rate" value={rate} onChange={setRate} />
            </FormRow>
            <FormRow label="Billable">
              <span className="flex flex-1 justify-end">
                <Toggle checked={billable} onChange={setBillable} label="Billable" />
              </span>
            </FormRow>
          </GroupedSection>
        </div>
        <SheetFooter>
          {entry && (
            <button type="button" onClick={remove} className={`${button("destructive")} mr-auto`}>
              Delete
            </button>
          )}
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving && <Spinner />} Save
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}

export function ExpenseSheet({ spaceId, expense, onClose, onSaved }: { spaceId: string; expense?: Expense; onClose: () => void; onSaved: () => void }) {
  const confirming = expense?.status === "suggested";
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount, setAmount] = useState(expense ? toRupees(expense.amount) : "");
  const [date, setDate] = useState(expense ? expense.date.slice(0, 10) : toYmd(new Date()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const base = `/spaces/${spaceId}/billing/expenses`;
    try {
      const body = { description, amount, date };
      if (!expense) await api(base, { method: "POST", body });
      else if (confirming) await api(`${base}/${expense.id}/confirm`, { method: "POST", body });
      else await api(`${base}/${expense.id}`, { method: "PATCH", body });
      onSaved();
    } catch (err) {
      setError(errText(err, "Could not save"));
      setSaving(false);
    }
  }

  async function remove() {
    if (!expense) return;
    if (!(await confirm({ title: `Delete "${expense.description}"?`, confirmLabel: "Delete", destructive: true }))) return;
    try {
      await api(`/spaces/${spaceId}/billing/expenses/${expense.id}`, { method: "DELETE" });
      onSaved();
    } catch (err) {
      setError(errText(err, "Could not delete"));
    }
  }

  return (
    <Modal onClose={onClose} className="max-w-md">
      <ModalHeader
        title={!expense ? "New Disbursement" : confirming ? "Add Disbursement" : "Edit Disbursement"}
        subtitle="Court fees, stamp duty, travel: billed at cost, without GST."
        onClose={onClose}
      />
      <form onSubmit={save}>
        <div className="bg-grouped px-4 py-4">
          <FormError message={error} />
          <GroupedSection>
            <FormRow label="Description" htmlFor="e-desc">
              <input id="e-desc" autoFocus={!expense} required value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Court fee" className={rowInputClass} />
            </FormRow>
            <FormRow label="Amount" htmlFor="e-amount">
              <Rupees id="e-amount" value={amount} onChange={setAmount} required />
            </FormRow>
            <FormRow label="Date" htmlFor="e-date">
              <input id="e-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={rowInputClass} />
            </FormRow>
          </GroupedSection>
          {expense && <SourceNote item={expense} />}
        </div>
        <SheetFooter>
          {expense && !confirming && (
            <button type="button" onClick={remove} className={`${button("destructive")} mr-auto`}>
              Delete
            </button>
          )}
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving && <Spinner />} {confirming ? "Add" : "Save"}
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}
