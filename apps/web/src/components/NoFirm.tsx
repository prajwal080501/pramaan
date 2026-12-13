"use client";

import { useState } from "react";
import { FormError, GroupedSection, Spinner, btnPrimary, rowInputClass } from "./ui";
import { api } from "@/lib/matter";
import type { Me } from "@/lib/team";

/** Shown when the user belongs to no firm (e.g. they were removed): start one, or wait for an invitation. */
export function NoFirm({ onCreated }: { onCreated: (me: Me) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onCreated(await api<Me>("/auth/firms", { method: "POST", body: { name } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the firm");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md py-16 animate-fade-in">
      <h1 className="text-[28px] font-bold tracking-tight text-label">You&apos;re not part of a firm</h1>
      <p className="mt-2 text-[15px] text-label-2">
        Matters, clients and billing belong to a firm. Open the invitation link a colleague sent you, or start your own firm.
      </p>
      <form onSubmit={create} className="mt-6 space-y-3">
        <FormError message={error} />
        <GroupedSection>
          <label className="flex min-h-11 items-center gap-4 px-4 py-1.5">
            <span className="w-24 shrink-0 text-[15px] text-label">Firm name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Sharma & Associates" className={rowInputClass} />
          </label>
        </GroupedSection>
        <button type="submit" disabled={busy || !name.trim()} className={`${btnPrimary} w-full`}>
          {busy && <Spinner />}
          Start a Firm
        </button>
      </form>
    </div>
  );
}
