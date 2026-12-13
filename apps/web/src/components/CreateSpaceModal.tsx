"use client";

import { useState } from "react";
import { Modal, ModalHeader, Spinner, btnPrimary, btnSecondary, inputClass } from "./ui";

export default function CreateSpaceModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [matterNumber, setMatterNumber] = useState("");
  const [clientName, setClientName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/spaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, matterNumber, clientName }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to create space");
        return;
      }

      onCreated();
    } catch {
      setError("Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <ModalHeader title="New Space" subtitle="One space per matter. Add court details and parties later." onClose={onClose} />
      <form onSubmit={handleSubmit} className="px-5 pb-5 pt-2">
        {error && (
          <div className="mb-4 animate-slide-up rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red" role="alert">
            {error}
          </div>
        )}
        <label htmlFor="spaceName" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
          Name
        </label>
        <input
          id="spaceName"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          autoFocus
          className={inputClass}
          placeholder="e.g. Sharma v. Mehta"
        />
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="matterNumber" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
              Matter no. <span className="font-normal text-label-3">(optional)</span>
            </label>
            <input
              id="matterNumber"
              value={matterNumber}
              onChange={(e) => setMatterNumber(e.target.value)}
              className={inputClass}
              placeholder="2026/CIV/014"
              maxLength={60}
            />
          </div>
          <div>
            <label htmlFor="clientName" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
              Client <span className="font-normal text-label-3">(optional)</span>
            </label>
            <input
              id="clientName"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              className={inputClass}
              placeholder="Client name"
              maxLength={160}
            />
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={loading || !name.trim()} className={btnPrimary}>
            {loading ? <Spinner className="h-4 w-4" /> : null}
            {loading ? "Creating…" : "Create"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
