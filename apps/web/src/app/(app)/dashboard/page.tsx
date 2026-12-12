"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CreateSpaceModal from "@/components/CreateSpaceModal";
import { Icons, btnIcon, btnPrimary, useConfirm } from "@/components/ui";

interface Space {
  id: string;
  name: string;
  createdAt: string;
  _count: { documents: number; messages: number };
}

async function fetchSpaces(): Promise<Space[] | null> {
  const res = await fetch("/api/spaces");
  return res.ok ? res.json() : null;
}

/** App-icon style tiles in Apple system colours, picked per space so each keeps its colour. */
const ACCENTS = [
  "from-[#5ac8fa] to-[#0a84ff]",
  "from-[#5fd47a] to-[#28a745]",
  "from-[#ffb340] to-[#ff8a00]",
  "from-[#ff7a85] to-[#ff375f]",
  "from-[#a78bfa] to-[#7d5cf0]",
  "from-[#4fd1c5] to-[#14a39a]",
];
const accentFor = (id: string) => ACCENTS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % ACCENTS.length];

export default function DashboardPage() {
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const confirm = useConfirm();

  async function loadSpaces() {
    const loaded = await fetchSpaces();
    if (loaded) setSpaces(loaded);
    setLoading(false);
  }

  useEffect(() => {
    let ignore = false;
    fetchSpaces().then((loaded) => {
      if (ignore) return;
      if (loaded) setSpaces(loaded);
      setLoading(false);
    });
    return () => {
      ignore = true;
    };
  }, []);

  async function handleDelete(space: Space) {
    const ok = await confirm({
      title: `Delete "${space.name}"?`,
      message: "All of its documents and chats will be permanently deleted.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    await fetch(`/api/spaces/${space.id}`, { method: "DELETE" });
    setSpaces((prev) => prev.filter((s) => s.id !== space.id));
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-[34px] font-bold leading-tight tracking-tight text-label">Spaces</h1>
          <p className="mt-0.5 text-[15px] text-label-2">A space is a private set of documents with its own chat.</p>
        </div>
        <button onClick={() => setShowModal(true)} className={btnPrimary}>
          <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> New Space
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-[14px] bg-white p-4 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
              <div className="flex items-center gap-3">
                <div className="skeleton h-11 w-11 rounded-[11px]" />
                <div className="flex-1">
                  <div className="skeleton mb-2 h-4 w-2/3" />
                  <div className="skeleton h-3 w-1/2" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : spaces.length === 0 ? (
        <div className="flex animate-slide-up flex-col items-center rounded-[14px] bg-white px-6 py-16 text-center shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-brand-50 text-brand-600">
            <Icons.Layers className="h-8 w-8" />
          </span>
          <h2 className="text-[20px] font-semibold text-label">No Spaces</h2>
          <p className="mb-6 mt-1 max-w-sm text-[15px] text-label-2">
            Create a space, add a few PDFs, and ask questions. Every answer links back to the page it came from.
          </p>
          <button onClick={() => setShowModal(true)} className={btnPrimary}>
            <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> Create Your First Space
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {spaces.map((space, i) => (
            <div
              key={space.id}
              style={{ animationDelay: `${i * 40}ms` }}
              className="group relative animate-slide-up rounded-[14px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)] transition-[box-shadow,transform] duration-300 ease-spring hover:shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_24px_rgb(0_0_0/0.08)] active:scale-[0.99]"
            >
              <Link href={`/space/${space.id}`} className="flex items-center gap-3 rounded-[14px] p-4 pr-12">
                <span
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-b text-white shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.06)] ${accentFor(space.id)}`}
                >
                  <Icons.Layers className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[17px] font-semibold text-label">{space.name}</span>
                  <span className="mt-0.5 block truncate text-[13px] text-label-2">
                    {space._count.documents} {space._count.documents === 1 ? "document" : "documents"} ·{" "}
                    {space._count.messages} {space._count.messages === 1 ? "message" : "messages"} ·{" "}
                    {new Date(space.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
                  </span>
                </span>
              </Link>
              <button
                onClick={() => handleDelete(space)}
                className={`${btnIcon} absolute right-3 top-1/2 -translate-y-1/2 text-label-3 hover:bg-sys-red-bg hover:text-sys-red`}
                aria-label={`Delete ${space.name}`}
                title="Delete space"
              >
                <Icons.Trash className="h-[17px] w-[17px]" />
              </button>
            </div>
          ))}
        </div>
      )}

      {showModal && (
        <CreateSpaceModal
          onClose={() => setShowModal(false)}
          onCreated={() => {
            setShowModal(false);
            loadSpaces();
          }}
        />
      )}
    </div>
  );
}
