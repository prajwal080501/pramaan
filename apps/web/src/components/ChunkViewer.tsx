"use client";

import { useEffect, useState } from "react";
import { Modal, ModalHeader } from "./ui";

interface KeyValue {
  key: string;
  value: string;
  source: "field" | "table";
}

interface ChunkData {
  id: string;
  pageNumber: number | null;
  heading: string | null;
  content: string;
  metadata: { kind?: "text" | "table" | "mixed"; kv?: KeyValue[] };
}

export default function ChunkViewer({
  spaceId,
  docId,
  docName,
  onClose,
}: {
  spaceId: string;
  docId: string;
  docName: string;
  onClose: () => void;
}) {
  const [chunks, setChunks] = useState<ChunkData[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/spaces/${spaceId}/documents/${docId}/chunks`)
      .then((res) => (res.ok ? res.json() : []))
      .then(setChunks)
      .finally(() => setLoading(false));
  }, [spaceId, docId]);

  return (
    <Modal onClose={onClose} className="flex h-full max-h-[56rem] max-w-4xl flex-col overflow-hidden">
      <ModalHeader
        title={docName}
        subtitle={loading ? "Loading…" : `${chunks.length} chunks: exactly what search and answers can see`}
        onClose={onClose}
      />
      <div className="flex-1 space-y-3 overflow-y-auto border-t border-separator bg-grouped px-4 py-4 sm:px-6 sm:py-5">
        {loading ? (
          [0, 1, 2].map((i) => (
            <div key={i} className="rounded-[12px] bg-white p-5">
              <div className="skeleton mb-3 h-4 w-1/3" />
              <div className="skeleton mb-2 h-3 w-full" />
              <div className="skeleton h-3 w-5/6" />
            </div>
          ))
        ) : chunks.length === 0 ? (
          <p className="py-8 text-center text-[15px] text-label-2">No chunks found.</p>
        ) : (
          chunks.map((chunk, idx) => (
            <section
              key={chunk.id}
              style={{ animationDelay: `${Math.min(idx, 10) * 30}ms` }}
              className="animate-slide-up rounded-[12px] bg-white p-5 shadow-[0_0_0_0.5px_rgb(0_0_0/0.05)]"
            >
              <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[12px]">
                <span className="rounded-full bg-fill px-2 py-0.5 font-mono text-label-2">#{idx + 1}</span>
                {chunk.pageNumber && (
                  <span className="rounded-full bg-brand-50 px-2 py-0.5 font-medium text-brand-700">Page {chunk.pageNumber}</span>
                )}
                {chunk.metadata?.kind && chunk.metadata.kind !== "text" && (
                  <span className="rounded-full bg-[#f3ecfb] px-2 py-0.5 font-medium text-[#7b3fb4]">
                    {chunk.metadata.kind === "table" ? "Table" : "Text + table"}
                  </span>
                )}
                {chunk.heading && <span className="ml-1 truncate text-[15px] font-semibold text-label">{chunk.heading}</span>}
              </div>

              {chunk.metadata?.kv && chunk.metadata.kv.length > 0 && (
                <dl className="mb-4 overflow-hidden rounded-[10px] bg-fill-2 text-[13px]">
                  {chunk.metadata.kv.map((kv, i) => (
                    <div
                      key={`${kv.key}-${i}`}
                      className={`grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 px-3 py-2 ${i > 0 ? "border-t border-separator" : ""}`}
                    >
                      <dt className="break-words text-label-2">{kv.key}</dt>
                      <dd className="break-words text-label">{kv.value}</dd>
                    </div>
                  ))}
                </dl>
              )}

              <pre className="whitespace-pre-wrap font-sans text-[14px] leading-7 text-label">{chunk.content}</pre>
            </section>
          ))
        )}
      </div>
    </Modal>
  );
}
