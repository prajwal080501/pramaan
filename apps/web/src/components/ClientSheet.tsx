"use client";

import { useState, type ReactNode } from "react";
import {
  FormError,
  GroupedSection,
  Icons,
  Modal,
  ModalHeader,
  SegmentedControl,
  SheetFooter,
  Spinner,
  btnPrimary,
  btnSecondary,
  button,
  rowInputClass,
  useConfirm,
} from "./ui";
import { CLIENT_TYPE_LABEL, api, type Client, type ClientType } from "@/lib/matter";
import { GST_STATES, STATE_OPTIONS } from "@/lib/billing";

function Row({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-4 px-4 py-1.5">
      <label htmlFor={htmlFor} className="w-28 shrink-0 text-[15px] text-label">
        {label}
      </label>
      {children}
    </div>
  );
}

/**
 * Create or edit a client. Creating asks only for name and type; the rest is under
 * "More details" so adding a client from the picker takes two fields.
 */
export default function ClientSheet({
  client,
  initialName = "",
  matterCount = 0,
  onClose,
  onSaved,
  onDeleted,
}: {
  client?: Client;
  initialName?: string;
  /** Shown in the delete warning. */
  matterCount?: number;
  onClose: () => void;
  onSaved: (client: Client) => void;
  onDeleted?: () => void;
}) {
  const [form, setForm] = useState({
    name: client?.name ?? initialName,
    type: (client?.type ?? "individual") as ClientType,
    contactPerson: client?.contactPerson ?? "",
    email: client?.email ?? "",
    phone: client?.phone ?? "",
    address: client?.address ?? "",
    taxId: client?.taxId ?? "",
    gstin: client?.gstin ?? "",
    stateCode: client?.stateCode ?? "",
    notes: client?.notes ?? "",
  });
  const [more, setMore] = useState(!!client);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation(); // this sheet can sit on top of another form (New Space)
    setSaving(true);
    setError("");
    try {
      const saved = client
        ? await api<Client>(`/clients/${client.id}`, { method: "PATCH", body: form })
        : await api<Client>("/clients", { method: "POST", body: form });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  }

  async function remove() {
    if (!client) return;
    const ok = await confirm({
      title: `Delete ${client.name}?`,
      message: matterCount
        ? `${matterCount} ${matterCount === 1 ? "matter" : "matters"} will be unlinked, not deleted.`
        : "This client has no matters.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    await api(`/clients/${client.id}`, { method: "DELETE" });
    onDeleted?.();
  }

  const org = form.type === "organisation";

  return (
    <Modal onClose={onClose} className="max-w-lg">
      <ModalHeader title={client ? "Edit Client" : "New Client"} onClose={onClose} />
      <form onSubmit={save}>
        <div className="max-h-[65vh] overflow-y-auto bg-grouped px-4 py-4">
          <FormError message={error} />
          <GroupedSection>
            <div className="px-4 py-2.5">
              <SegmentedControl
                label="Client type"
                value={form.type}
                onChange={(type) => setForm((f) => ({ ...f, type }))}
                className="w-full"
                options={(Object.keys(CLIENT_TYPE_LABEL) as ClientType[]).map((t) => ({ value: t, label: CLIENT_TYPE_LABEL[t] }))}
              />
            </div>
            <Row label="Name" htmlFor="c-name">
              <input
                id="c-name"
                autoFocus
                required
                value={form.name}
                onChange={set("name")}
                placeholder={org ? "Company name" : "Full name"}
                maxLength={160}
                className={rowInputClass}
              />
            </Row>
          </GroupedSection>

          {!more ? (
            <button type="button" onClick={() => setMore(true)} className="mt-3 flex items-center gap-1 px-4 text-[15px] text-brand-600 hover:text-brand-800">
              More details
              <Icons.ChevronDown className="h-4 w-4" />
            </button>
          ) : (
            <>
              <GroupedSection className="mt-5" title="Contact">
                {org && (
                  <Row label="Contact person" htmlFor="c-contact">
                    <input id="c-contact" value={form.contactPerson} onChange={set("contactPerson")} placeholder="Who you deal with" className={rowInputClass} />
                  </Row>
                )}
                <Row label="Email" htmlFor="c-email">
                  <input id="c-email" type="email" value={form.email} onChange={set("email")} placeholder="name@example.com" className={rowInputClass} />
                </Row>
                <Row label="Phone" htmlFor="c-phone">
                  <input id="c-phone" type="tel" value={form.phone} onChange={set("phone")} placeholder="+91 98765 43210" className={rowInputClass} />
                </Row>
                <Row label="Address" htmlFor="c-address">
                  <input id="c-address" value={form.address} onChange={set("address")} placeholder="Optional" className={rowInputClass} />
                </Row>
              </GroupedSection>
              <GroupedSection className="mt-5" title="Billing" footer="The state decides CGST + SGST or IGST. A GSTIN fills it in.">
                {org && (
                  <Row label="GSTIN" htmlFor="c-gstin">
                    <input
                      id="c-gstin"
                      value={form.gstin}
                      onChange={(e) => {
                        const g = e.target.value.toUpperCase();
                        setForm((f) => ({ ...f, gstin: g, stateCode: /^\d{2}/.test(g) && GST_STATES[g.slice(0, 2)] ? g.slice(0, 2) : f.stateCode }));
                      }}
                      placeholder="27ABCDE1234F1Z5"
                      maxLength={15}
                      className={`${rowInputClass} uppercase`}
                    />
                  </Row>
                )}
                <Row label="PAN / ID" htmlFor="c-tax">
                  <input id="c-tax" value={form.taxId} onChange={set("taxId")} placeholder="Optional" maxLength={40} className={`${rowInputClass} uppercase`} />
                </Row>
                <Row label="State" htmlFor="c-state">
                  <select id="c-state" value={form.stateCode} onChange={set("stateCode")} className={`${rowInputClass} cursor-pointer appearance-none text-brand-600 [text-align-last:right]`}>
                    <option value="">Choose</option>
                    {STATE_OPTIONS.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Row>
              </GroupedSection>
              <GroupedSection className="mt-5" title="Notes">
                <textarea
                  value={form.notes}
                  onChange={set("notes")}
                  rows={3}
                  placeholder="Anything worth remembering"
                  aria-label="Notes"
                  className="block w-full resize-none bg-transparent px-4 py-3 text-[15px] text-label placeholder:text-label-3 focus:outline-none"
                />
              </GroupedSection>
            </>
          )}
        </div>
        <SheetFooter>
          {client && (
            <button type="button" onClick={remove} className={`${button("destructive")} mr-auto`}>
              Delete
            </button>
          )}
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving || !form.name.trim()} className={btnPrimary}>
            {saving && <Spinner />}
            {client ? "Save" : "Add Client"}
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}
