"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { SUMMARY_EVENT } from "./PdfViewer";
import PaperBookSheet from "./PaperBook";
import { postDocument } from "@/lib/upload";
import { Icons, Spinner, StatusDot, btnIcon, button, panelClass, useConfirm, type Tone } from "./ui";

interface PendingVersion {
  id: string;
  name: string;
  version: number;
  parseStatus: string;
  parseError: string | null;
}

interface Doc {
  id: string;
  groupId: string;
  name: string;
  version: number;
  versionCount: number;
  parseStatus: string;
  parseError: string | null;
  createdAt: string;
  _count?: { chunks: number };
  /** Written at ingestion: what the document is, and questions it can answer. */
  summary: string | null;
  suggestedQuestions: string[];
  pending: PendingVersion | null;
}

interface VersionRow {
  id: string;
  name: string;
  version: number;
  parseStatus: string;
  parseError: string | null;
  createdAt: string;
  active: boolean;
}

const PROCESSING = new Set(["pending", "parsing", "chunking"]);

async function fetchDocs(spaceId: string): Promise<Doc[] | null> {
  const res = await fetch(`/api/spaces/${spaceId}/documents`);
  return res.ok ? res.json() : null;
}

export default function DocumentPanel({
  spaceId,
  onViewDoc,
  onViewChunks,
  onAsk,
}: {
  spaceId: string;
  onViewDoc: (doc: { id: string; name: string }) => void;
  onViewChunks: (doc: { id: string; name: string }) => void;
  onAsk: (question: string) => void;
}) {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const dragDepth = useRef(0);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [history, setHistory] = useState<VersionRow[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const versionFileRef = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<Doc | null>(null);
  const confirm = useConfirm();
  const [paperBook, setPaperBook] = useState(false);

  const loadDocs = useCallback(async () => {
    const loaded = await fetchDocs(spaceId);
    if (loaded) setDocs(loaded);
  }, [spaceId]);

  useEffect(() => {
    let ignore = false;
    fetchDocs(spaceId).then((loaded) => {
      if (!ignore && loaded) setDocs(loaded);
    });
    return () => {
      ignore = true;
    };
  }, [spaceId]);

  // A summary written when a PDF was first opened shows here at once.
  useEffect(() => {
    const onSummary = (e: Event) => {
      const { docId, summary, suggestedQuestions } = (e as CustomEvent<{ docId: string; summary: string; suggestedQuestions: string[] }>).detail;
      setDocs((prev) => prev.map((d) => (d.id === docId && !d.summary ? { ...d, summary, suggestedQuestions } : d)));
    };
    window.addEventListener(SUMMARY_EVENT, onSummary);
    return () => window.removeEventListener(SUMMARY_EVENT, onSummary);
  }, []);

  // Poll while any document or pending new version is still processing
  useEffect(() => {
    const hasProcessing = docs.some(
      (d) => PROCESSING.has(d.parseStatus) || (d.pending && PROCESSING.has(d.pending.parseStatus))
    );
    if (!hasProcessing) return;

    const interval = setInterval(loadDocs, 3000);
    return () => clearInterval(interval);
  }, [docs, loadDocs]);

  async function upload(file: File, replaces?: Doc) {
    setUploading(true);
    setNotice(null);
    try {
      const res = await postDocument(spaceId, file, replaces?.id);
      const data = await res.json();
      if (!res.ok) {
        setNotice({ text: data.error || "Upload failed", tone: "error" });
        return;
      }
      if (data.unchanged) {
        setNotice({
          text: `"${file.name}" is identical to version ${data.version} of "${data.name}", so it was not uploaded again.`,
          tone: "info",
        });
      } else if (data.version > 1) {
        setNotice({
          text: `Uploaded as version ${data.version}. The current version keeps answering until the new one is ready.`,
          tone: "info",
        });
      }
      await loadDocs();
      if (historyFor) await loadHistory(historyFor);
    } catch (err) {
      setNotice({ text: err instanceof Error && err.message ? `Upload failed: ${err.message}` : "Upload failed", tone: "error" });
    } finally {
      setUploading(false);
    }
  }

  async function uploadMany(files: File[]) {
    const pdfs = files.filter((f) => f.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length < files.length) {
      setNotice({ text: "Only PDF files are supported; other files were skipped.", tone: "error" });
    }
    for (const file of pdfs) await upload(file);
  }

  function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    void uploadMany(files);
  }

  // Drag and drop anywhere on the panel. A depth counter avoids flicker when moving over children.
  function onDragEnter(e: React.DragEvent) {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  }
  function onDragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }
  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (!uploading) void uploadMany([...e.dataTransfer.files]);
  }

  function toggleSummary(groupId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function handleNewVersion(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file && replaceTarget.current) upload(file, replaceTarget.current);
  }

  function chooseNewVersion(doc: Doc) {
    replaceTarget.current = doc;
    versionFileRef.current?.click();
  }

  async function loadHistory(docId: string) {
    const res = await fetch(`/api/spaces/${spaceId}/documents/${docId}/versions`);
    if (res.ok) setHistory(await res.json());
  }

  async function toggleHistory(doc: Doc) {
    if (historyFor === doc.id) {
      setHistoryFor(null);
      return;
    }
    setHistoryFor(doc.id);
    setHistory([]);
    await loadHistory(doc.id);
  }

  async function handleDelete(doc: Doc) {
    const what = doc.versionCount > 1 ? `all ${doc.versionCount} versions of "${doc.name}"` : `"${doc.name}"`;
    const ok = await confirm({
      title: `Delete ${what}?`,
      message: "This removes the files, everything extracted from them, and past answers that used them.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    await fetch(`/api/spaces/${spaceId}/documents/${doc.id}`, { method: "DELETE" });
    setDocs((prev) => prev.filter((d) => d.groupId !== doc.groupId));
    if (historyFor === doc.id) setHistoryFor(null);
  }

  return (
    <div
      className={`${panelClass} relative`}
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-separator px-5 py-3.5">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight text-label">Documents</h2>
          <p className="text-[13px] text-label-2">
            {docs.length === 0 ? "PDFs only" : `${docs.length} ${docs.length === 1 ? "document" : "documents"}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {docs.some((d) => d.parseStatus === "done") && (
            <button onClick={() => setPaperBook(true)} className={button("secondary", "sm")} title="Merge documents into a paper book with an index">
              <Icons.Book className="h-4 w-4" /> Paper book
            </button>
          )}
          <label className={`${button("primary", "sm")} cursor-pointer ${uploading ? "pointer-events-none opacity-60" : ""}`}>
            {uploading ? <Spinner /> : <Icons.Plus className="h-4 w-4" strokeWidth={2.4} />}
            {uploading ? "Uploading…" : "Add PDF"}
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              onChange={handleUpload}
              disabled={uploading}
              className="hidden"
            />
          </label>
        </div>
        <input
          ref={versionFileRef}
          type="file"
          accept=".pdf,application/pdf"
          onChange={handleNewVersion}
          disabled={uploading}
          className="hidden"
        />
      </div>

      {paperBook && (
        <PaperBookSheet
          spaceId={spaceId}
          docs={docs.filter((d) => d.parseStatus === "done").map((d) => ({ id: d.id, name: d.name }))}
          onClose={() => setPaperBook(false)}
        />
      )}

      {notice && (
        <div
          className={`mx-3 mt-3 flex shrink-0 animate-slide-up items-start justify-between gap-2 rounded-[10px] px-3 py-2.5 text-[13px] ${
            notice.tone === "error" ? "bg-sys-red-bg text-sys-red" : "bg-brand-50 text-brand-800"
          }`}
          role="status"
        >
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)} className="-m-0.5 rounded-full p-0.5 opacity-70 transition hover:opacity-100" aria-label="Dismiss">
            <Icons.Close className="h-3.5 w-3.5" strokeWidth={2.4} />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {docs.length === 0 ? (
          <div className="flex h-full min-h-60 p-3">
            <button
              onClick={() => fileRef.current?.click()}
              className="flex w-full animate-fade-in flex-col items-center justify-center rounded-[12px] border-[1.5px] border-dashed border-label-4 p-6 text-center transition-colors hover:border-brand-400 hover:bg-brand-50/50"
            >
              <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                <Icons.Upload className="h-6 w-6" />
              </span>
              <span className="text-[15px] font-medium text-label">Drop PDFs here or click to choose</span>
              <span className="mt-1 max-w-xs text-[13px] text-label-2">
                Contracts, reports, manuals: long files and tables are fine. Up to 50 MB each.
              </span>
            </button>
          </div>
        ) : (
          <ul>
            {docs.map((doc, i) => {
              const showSummary = expanded.has(doc.groupId);
              return (
                <li
                  key={doc.groupId}
                  style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}
                  className="relative animate-slide-up px-4 py-3 transition-colors hover:bg-black/[0.015]"
                >
                  {i > 0 && <div className="absolute left-[60px] right-0 top-0 h-px bg-separator" />}
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] ${
                        doc.parseStatus === "failed" ? "bg-sys-red-bg text-sys-red" : "bg-[#fdecea] text-[#e5483b]"
                      }`}
                    >
                      <Icons.File className="h-4.5 w-4.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => onViewDoc({ id: doc.id, name: doc.name })}
                          className="truncate text-left text-[15px] font-medium text-label transition-colors hover:text-brand-600"
                          title={`Open ${doc.name}`}
                        >
                          {doc.name}
                        </button>
                        {doc.versionCount > 1 && (
                          <span className="shrink-0 rounded-full bg-fill px-1.5 text-[11px] font-semibold leading-[18px] text-label-2">
                            v{doc.version}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] text-label-2">
                        <ParseStatus status={doc.parseStatus} />
                        {doc.parseStatus === "done" && doc._count && doc._count.chunks > 0 && (
                          <>
                            <span className="text-label-4">·</span>
                            <button
                              onClick={() => onViewChunks({ id: doc.id, name: doc.name })}
                              className="rounded-sm text-brand-600 transition-colors hover:text-brand-800"
                              title="See exactly what was extracted and indexed"
                            >
                              {doc._count.chunks} chunks
                            </button>
                          </>
                        )}
                        {doc.versionCount > 1 && (
                          <>
                            <span className="text-label-4">·</span>
                            <button
                              onClick={() => toggleHistory(doc)}
                              aria-expanded={historyFor === doc.id}
                              className="inline-flex items-center gap-0.5 rounded-sm text-brand-600 transition-colors hover:text-brand-800"
                            >
                              {doc.versionCount} versions
                              <Icons.ChevronDown
                                className={`h-3.5 w-3.5 transition-transform duration-300 ease-spring ${historyFor === doc.id ? "rotate-180" : ""}`}
                              />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="-mr-1.5 flex shrink-0">
                      <button
                        onClick={() => chooseNewVersion(doc)}
                        disabled={uploading}
                        className={`${btnIcon} text-label-3 hover:bg-brand-50 hover:text-brand-600 disabled:opacity-40`}
                        title="Upload a new version"
                        aria-label={`Upload a new version of ${doc.name}`}
                      >
                        <Icons.Upload className="h-[17px] w-[17px]" />
                      </button>
                      <button
                        onClick={() => handleDelete(doc)}
                        className={`${btnIcon} text-label-3 hover:bg-sys-red-bg hover:text-sys-red`}
                        title="Delete document"
                        aria-label={`Delete ${doc.name}`}
                      >
                        <Icons.Trash className="h-[17px] w-[17px]" />
                      </button>
                    </div>
                  </div>

                  <div className="pl-11">
                    {doc.parseStatus !== "done" && doc.parseStatus !== "failed" && <ProgressBar status={doc.parseStatus} />}

                    {doc.pending && (
                      <p
                        className={`mt-2 flex animate-fade-in items-start gap-1.5 rounded-[10px] px-2.5 py-2 text-[13px] ${
                          doc.pending.parseStatus === "failed" ? "bg-sys-red-bg text-sys-red" : "bg-brand-50 text-brand-800"
                        }`}
                      >
                        {doc.pending.parseStatus !== "failed" && <Spinner className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                        {doc.pending.parseStatus === "failed"
                          ? `Version ${doc.pending.version} failed to process${
                              doc.pending.parseError ? `: ${doc.pending.parseError}` : ""
                            }. Version ${doc.version} is still in use.`
                          : `Processing version ${doc.pending.version}… answers come from version ${doc.version} until it is ready.`}
                      </p>
                    )}

                    {doc.parseStatus === "failed" && doc.parseError && (
                      <p className="mt-2 rounded-[10px] bg-sys-red-bg px-2.5 py-2 text-[13px] text-sys-red">{doc.parseError}</p>
                    )}

                    {doc.parseStatus === "done" && !doc.summary && (
                      <button
                        onClick={() => onViewDoc({ id: doc.id, name: doc.name })}
                        className="mt-1.5 inline-flex items-center gap-1 text-[13px] text-brand-600 transition-opacity hover:opacity-80"
                        title="The summary is written the first time the document is opened"
                      >
                        <Icons.Sparkles className="h-3.5 w-3.5" />
                        Open for a short summary
                      </button>
                    )}

                    {doc.parseStatus === "done" && doc.summary && (
                      <div className="mt-1.5">
                        <button
                          onClick={() => toggleSummary(doc.groupId)}
                          className="text-left text-[13px] leading-snug text-label-2"
                          title={showSummary ? "Show less" : "Show the full summary"}
                        >
                          <span className={showSummary ? "" : "line-clamp-2"}>{doc.summary}</span>
                        </button>
                        {doc.suggestedQuestions.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {(showSummary ? doc.suggestedQuestions : doc.suggestedQuestions.slice(0, 2)).map((q) => (
                              <button
                                key={q}
                                onClick={() => onAsk(q)}
                                className="inline-flex items-start gap-1 rounded-[14px] bg-brand-50 px-2.5 py-1 text-left text-[13px] text-brand-700 transition-[background-color,transform] hover:bg-brand-100 active:scale-[0.97]"
                                title="Ask this in the chat"
                              >
                                <Icons.Sparkles className="mt-[3px] h-3 w-3 shrink-0" />
                                {q}
                              </button>
                            ))}
                            {!showSummary && doc.suggestedQuestions.length > 2 && (
                              <button
                                onClick={() => toggleSummary(doc.groupId)}
                                className="rounded-[14px] px-2 py-1 text-[13px] text-brand-600 transition-colors hover:bg-black/[0.04]"
                              >
                                {doc.suggestedQuestions.length - 2} more
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {historyFor === doc.id && (
                      <ul className="mt-2.5 animate-slide-up overflow-hidden rounded-[10px] bg-fill-2">
                        {history.length === 0 && (
                          <li className="p-2">
                            <div className="skeleton h-5" />
                          </li>
                        )}
                        {history.map((v, vi) => (
                          <li
                            key={v.id}
                            className={`flex items-center gap-2 px-3 py-2 text-[13px] text-label-2 ${vi > 0 ? "border-t border-separator" : ""}`}
                          >
                            <span className="w-6 font-semibold text-label">v{v.version}</span>
                            <span className="min-w-0 truncate" title={v.name}>{v.name}</span>
                            <span className="shrink-0 text-label-3">{new Date(v.createdAt).toLocaleDateString()}</span>
                            <VersionState row={v} />
                            <button
                              onClick={() => onViewDoc({ id: v.id, name: `${v.name} (v${v.version})` })}
                              className="ml-auto shrink-0 font-medium text-brand-600 hover:text-brand-800"
                            >
                              Open
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-10 flex animate-fade-in flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-brand-500 bg-brand-50/90 text-brand-700 backdrop-blur-sm">
          <Icons.Upload className="mb-2 h-8 w-8 animate-bounce" />
          <p className="text-[15px] font-semibold">Drop to upload</p>
          <p className="text-[13px] text-brand-700/80">A file with the same name becomes a new version</p>
        </div>
      )}
    </div>
  );
}

const STEP_PROGRESS: Record<string, { label: string; percent: number }> = {
  pending: { label: "Queued", percent: 8 },
  parsing: { label: "Reading the PDF…", percent: 45 },
  chunking: { label: "Indexing for search…", percent: 85 },
};

/** One thin bar, like iOS's UIProgressView, so a long parse visibly moves. */
function ProgressBar({ status }: { status: string }) {
  const step = STEP_PROGRESS[status] ?? { label: status, percent: 8 };
  return (
    <div className="mt-2 animate-fade-in" role="progressbar" aria-valuenow={step.percent} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-1 overflow-hidden rounded-full bg-fill">
        <div
          className="h-full rounded-full bg-brand-500 transition-[width] duration-700 ease-spring"
          style={{ width: `${step.percent}%` }}
        />
      </div>
      <p className="mt-1 text-[12px] text-label-2">{step.label}</p>
    </div>
  );
}

function VersionState({ row }: { row: VersionRow }) {
  const [tone, label]: [Tone, string] = row.active
    ? ["green", "In use"]
    : row.parseStatus === "failed"
      ? ["red", "Failed"]
      : PROCESSING.has(row.parseStatus)
        ? ["blue", "Processing"]
        : ["gray", "Replaced"];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px]">
      <StatusDot tone={tone} pulse={tone === "blue"} />
      {label}
    </span>
  );
}

function ParseStatus({ status }: { status: string }) {
  const map: Record<string, [Tone, string]> = {
    pending: ["orange", "Queued"],
    parsing: ["blue", "Processing"],
    chunking: ["blue", "Processing"],
    done: ["green", "Ready"],
    failed: ["red", "Failed"],
  };
  const entry = map[status];
  if (!entry) return null;
  const [tone, label] = entry;
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusDot tone={tone} pulse={tone === "blue"} />
      {label}
    </span>
  );
}
