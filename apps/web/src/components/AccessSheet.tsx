"use client";

import { useState } from "react";
import { Checkbox, FormError, GroupedSection, Icons, Modal, ModalHeader, SegmentedControl, SheetFooter, Spinner, btnPrimary, btnSecondary } from "./ui";
import { Avatar } from "./TeamSheet";
import { useMembers } from "./useMembers";
import { useMe } from "./MeProvider";
import { api, type Matter } from "@/lib/matter";
import { personName } from "@/lib/team";

/** One row on the Matter tab: who can see this matter, and (admins, creator) a way to change it. */
export function AccessRow({ matter, onChanged }: { matter: Matter; onChanged: () => void }) {
  const { me } = useMe();
  const [open, setOpen] = useState(false);
  const canChange = !!me && (me.role === "admin" || matter.userId === me.id);
  const label = matter.restricted
    ? `Restricted · ${matter.members.length} ${matter.members.length === 1 ? "person" : "people"} and admins`
    : `Everyone at ${me?.firm?.name ?? "the firm"}`;
  return (
    <>
      <GroupedSection title="Access">
        <div className="flex min-h-11 items-center gap-3 px-4 py-2">
          {matter.restricted ? <Icons.Lock className="h-[18px] w-[18px] text-[#ff9500]" /> : <Icons.Users className="h-[18px] w-[18px] text-label-2" />}
          <span className="min-w-0 flex-1 truncate text-[15px] text-label">{label}</span>
          {canChange && (
            <button onClick={() => setOpen(true)} className="text-[15px] text-brand-600 hover:text-brand-800">
              Change
            </button>
          )}
        </div>
      </GroupedSection>
      {open && (
        <AccessSheet
          matter={matter}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function AccessSheet({ matter, onClose, onSaved }: { matter: Matter; onClose: () => void; onSaved: () => void }) {
  const members = useMembers();
  const [restricted, setRestricted] = useState(matter.restricted);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(matter.members.map((m) => m.user.id)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pickable = members.filter((m) => m.role !== "admin" && m.id !== matter.userId);

  async function save() {
    setSaving(true);
    setError("");
    try {
      await api(`/spaces/${matter.id}/access`, { method: "PUT", body: { restricted, memberIds: restricted ? [...chosen] : [] } });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} className="max-w-md">
      <ModalHeader title="Who Can See This Matter" subtitle={matter.name} onClose={onClose} />
      <div className="max-h-[65vh] space-y-5 overflow-y-auto bg-grouped px-4 py-4">
        <FormError message={error} />
        <SegmentedControl
          label="Access"
          value={restricted ? "restricted" : "everyone"}
          onChange={(v) => setRestricted(v === "restricted")}
          className="w-full"
          options={[
            { value: "everyone", label: "Everyone at the firm" },
            { value: "restricted", label: "Restricted" },
          ]}
        />
        {restricted && (
          <GroupedSection
            title="People on this matter"
            footer="Admins and the person who opened the matter always see it. Everyone else gets “not found”, including in search, the diary and billing."
          >
            {pickable.length === 0 ? (
              <p className="px-4 py-3 text-[13px] text-label-2">No one else to add yet. Invite people from Settings → Team.</p>
            ) : (
              pickable.map((m) => (
                <label key={m.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-1.5">
                  <Avatar person={m} />
                  <span className="min-w-0 flex-1 truncate text-[15px] text-label">{personName(m)}</span>
                  <Checkbox
                    checked={chosen.has(m.id)}
                    label={personName(m)}
                    onChange={() =>
                      setChosen((s) => {
                        const n = new Set(s);
                        if (n.has(m.id)) n.delete(m.id);
                        else n.add(m.id);
                        return n;
                      })
                    }
                  />
                </label>
              ))
            )}
          </GroupedSection>
        )}
      </div>
      <SheetFooter>
        <button type="button" onClick={onClose} className={btnSecondary}>
          Cancel
        </button>
        <button type="button" onClick={save} disabled={saving} className={btnPrimary}>
          {saving && <Spinner />}
          Save
        </button>
      </SheetFooter>
    </Modal>
  );
}
