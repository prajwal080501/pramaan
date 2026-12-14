"use client";

import { useEffect, useState } from "react";
import { Modal, ModalHeader, SheetFooter, Spinner, button } from "./ui";
import { api } from "@/lib/matter";

interface ClientUpdate {
  text: string;
  phone: string | null;
  clientName: string | null;
}

export const WhatsAppIcon = ({
  className = "h-4 w-4",
}: {
  className?: string;
}) => (
  <svg
    viewBox="0 0 24 24"
    className={className}
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z" />
  </svg>
);

/** "Update client" chip: opens a sheet with the drafted WhatsApp message; the user edits it and sends from WhatsApp. */
export function ShareWithClient({
  spaceId,
  hearingId,
  label = "Update client",
}: {
  spaceId: string;
  hearingId: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[#e7f8ee] px-3 text-[13px] font-medium text-[#128c4b] transition-colors hover:bg-[#d3f2df]"
      >
        <WhatsAppIcon className="h-3.5 w-3.5" />
        {label}
      </button>
      {open && (
        <ClientUpdateSheet
          spaceId={spaceId}
          hearingId={hearingId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ClientUpdateSheet({
  spaceId,
  hearingId,
  onClose,
}: {
  spaceId: string;
  hearingId: string;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ClientUpdate | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let ignore = false;
    api<ClientUpdate>(
      `/spaces/${spaceId}/matter/hearings/${hearingId}/client-update`,
    )
      .then((d) => {
        if (ignore) return;
        setDraft(d);
        setText(d.text);
      })
      .catch(
        (err: unknown) =>
          !ignore &&
          setError(
            err instanceof Error ? err.message : "Could not draft the update",
          ),
      );
    return () => {
      ignore = true;
    };
  }, [spaceId, hearingId]);

  const href = draft
    ? `https://wa.me/${draft.phone ?? ""}?text=${encodeURIComponent(text.trim())}`
    : "#";

  return (
    <Modal onClose={onClose}>
      <ModalHeader
        title="Update the client"
        subtitle={
          draft
            ? draft.phone
              ? `WhatsApp to ${draft.clientName ?? "the client"} (+${draft.phone})`
              : `${draft.clientName ?? "This matter"} has no phone number saved; you'll pick the chat in WhatsApp.`
            : "Drafting from the hearing details…"
        }
        onClose={onClose}
      />
      <div className="px-5 pb-4">
        {error ? (
          <p className="rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red">
            {error}
          </p>
        ) : draft ? (
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            aria-label="Message"
            className="block w-full resize-none rounded-[10px] bg-fill-2 px-3.5 py-3 text-[15px] leading-relaxed text-label focus:outline-none focus:ring-2 focus:ring-brand-500/40"
          />
        ) : (
          <div className="space-y-2 rounded-[10px] bg-fill-2 p-3.5">
            <div className="skeleton h-4 w-4/5" />
            <div className="skeleton h-4 w-2/3" />
            <div className="skeleton h-4 w-1/2" />
          </div>
        )}
        <p className="mt-2 text-[12px] text-label-3">
          Built from the matter and the outcome you recorded; no document text.
          Nothing is sent until you press send in WhatsApp.
        </p>
      </div>
      <SheetFooter>
        <button onClick={onClose} className={button("secondary", "sm")}>
          Cancel
        </button>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={!draft || !text.trim()}
          onClick={(e) => {
            if (!draft || !text.trim()) return e.preventDefault();
            onClose();
          }}
          className={`${button("primary", "sm")} ${!draft || !text.trim() ? "pointer-events-none opacity-50" : ""}`}
        >
          {!draft && !error ? <Spinner /> : <WhatsAppIcon />}
          Open WhatsApp
        </a>
      </SheetFooter>
    </Modal>
  );
}
