"use client";

import { useState } from "react";
import { Icons, Modal, ModalHeader, SheetFooter, button } from "./ui";

interface Item {
  id: string;
  name: string;
  include: boolean;
  label: string;
}

const inputClass =
  "h-9 rounded-[8px] bg-fill-2 px-3 text-[15px] text-label placeholder:text-label-3 focus:outline-none focus:ring-2 focus:ring-brand-500/40";

/** URL of the merged PDF: index pages, then each document stamped with continuous page numbers. */
export function paperBookUrl(
  spaceId: string,
  items: { id: string; label: string }[],
  title: string,
  start: number,
) {
  const q = new URLSearchParams({
    items: JSON.stringify(
      items.map((i) => ({ id: i.id, label: i.label.trim() })),
    ),
    title: title.trim(),
    start: String(start),
  });
  return `/api/spaces/${spaceId}/documents/paper-book.pdf?${q}`;
}

/**
 * Paper book builder: pick documents, put them in filing order, label annexures, and get one
 * PDF with an index and page numbers running through. Built on the server from the stored files.
 */
export default function PaperBookSheet({
  spaceId,
  docs,
  onClose,
}: {
  spaceId: string;
  docs: { id: string; name: string }[];
  onClose: () => void;
}) {
  const [items, setItems] = useState<Item[]>(() =>
    docs.map((d, i) => ({
      id: d.id,
      name: d.name,
      include: true,
      label: i === 0 ? "" : `Annexure P-${i}`,
    })),
  );
  const [title, setTitle] = useState("Paper Book");
  const [prefix, setPrefix] = useState("Annexure P-");
  const [start, setStart] = useState(1);

  const chosen = items.filter((i) => i.include);
  const patch = (id: string, p: Partial<Item>) =>
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const move = (idx: number, by: -1 | 1) =>
    setItems((xs) => {
      const j = idx + by;
      if (j < 0 || j >= xs.length) return xs;
      const next = [...xs];
      [next[idx], next[j]] = [next[j]!, next[idx]!];
      return next;
    });
  /** Number the chosen documents after the first (usually the petition or application itself). */
  const renumber = () => {
    let n = 0;
    setItems((xs) =>
      xs.map((x) =>
        !x.include
          ? x
          : n++ === 0
            ? { ...x, label: "" }
            : { ...x, label: prefix ? `${prefix}${n - 1}` : "" },
      ),
    );
  };

  return (
    <Modal onClose={onClose} className="max-w-xl">
      <ModalHeader
        title="Paper book"
        subtitle="One PDF with an index, page numbers running through, and annexure labels."
        onClose={onClose}
      />
      <div className="max-h-[60vh] space-y-4 overflow-y-auto px-5 pb-4">
        <div className="grid grid-cols-[1fr_96px] gap-2">
          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-label-2">
              Title on the index
            </span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              className={`${inputClass} w-full`}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-label-2">
              First page no.
            </span>
            <input
              type="number"
              min={1}
              max={9999}
              value={start}
              onChange={(e) =>
                setStart(
                  Math.max(1, Math.min(9999, Number(e.target.value) || 1)),
                )
              }
              className={`${inputClass} w-full tabular-nums`}
            />
          </label>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-label-2">
              Documents, in filing order
            </span>
            <span className="flex items-center gap-1.5">
              <input
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                aria-label="Label prefix"
                className={`${inputClass} h-7 w-32 text-[13px]`}
              />
              <button
                onClick={renumber}
                className="text-[13px] font-medium text-brand-600 hover:text-brand-800"
              >
                Renumber
              </button>
            </span>
          </div>
          <ol className="divide-y divide-separator overflow-hidden rounded-[10px] bg-fill-2">
            {items.map((it, idx) => (
              <li
                key={it.id}
                className={`flex items-center gap-2 px-3 py-2 ${it.include ? "" : "opacity-50"}`}
              >
                <input
                  type="checkbox"
                  checked={it.include}
                  onChange={(e) => patch(it.id, { include: e.target.checked })}
                  aria-label={`Include ${it.name}`}
                  className="h-4 w-4 accent-brand-600"
                />
                <span
                  className="min-w-0 flex-1 truncate text-[14px] text-label"
                  title={it.name}
                >
                  {it.name}
                </span>
                <input
                  value={it.label}
                  onChange={(e) => patch(it.id, { label: e.target.value })}
                  placeholder="No label"
                  maxLength={40}
                  disabled={!it.include}
                  aria-label={`Label for ${it.name}`}
                  className="h-7 w-32 rounded-[6px] bg-white px-2 text-[13px] text-label placeholder:text-label-4 focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                />
                <span className="flex flex-col">
                  <button
                    onClick={() => move(idx, -1)}
                    disabled={idx === 0}
                    className="rounded p-0.5 text-label-3 hover:text-label disabled:opacity-30"
                    aria-label="Move up"
                  >
                    <Icons.ChevronDown className="h-3.5 w-3.5 rotate-180" />
                  </button>
                  <button
                    onClick={() => move(idx, 1)}
                    disabled={idx === items.length - 1}
                    className="rounded p-0.5 text-label-3 hover:text-label disabled:opacity-30"
                    aria-label="Move down"
                  >
                    <Icons.ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-1.5 text-[12px] text-label-3">
            The label is stamped on the first page of each document and listed
            in the index.
          </p>
        </div>
      </div>
      <SheetFooter>
        <button onClick={onClose} className={button("secondary", "sm")}>
          Cancel
        </button>
        <a
          href={
            chosen.length ? paperBookUrl(spaceId, chosen, title, start) : "#"
          }
          target="_blank"
          rel="noopener"
          aria-disabled={!chosen.length}
          className={`${button("primary", "sm")} ${chosen.length ? "" : "pointer-events-none opacity-50"}`}
        >
          <Icons.Book className="h-4 w-4" /> Build PDF ({chosen.length})
        </a>
      </SheetFooter>
    </Modal>
  );
}
