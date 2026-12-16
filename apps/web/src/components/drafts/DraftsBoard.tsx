"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { FormError, Icons, Modal, ModalHeader, SegmentedControl, SheetFooter, Spinner, Toggle, btnIcon, button, panelClass, useConfirm, usePresence } from "../ui";
import { useMe } from "../MeProvider";
import { api } from "@/lib/matter";
import { money, type InvoiceSummary } from "@/lib/billing";
import {
  ATTACH_ACCEPT, KIND_LABEL, MAX_FILE_BYTES, ago, fileSize, isNew,
  type Draft, type DraftAttachment, type DraftKind, type DraftList, type DraftListItem,
} from "@/lib/drafts";

/*
 * Drafts: a list on the left, the open draft on the right (one at a time on small screens).
 * Used for all drafts (/drafts) and inside a matter (its Drafts tab, with spaceId).
 * Edits save as you type; only the author's Send emails anything.
 */

/** Fired when the count of new AI drafts may have changed (the toolbar's Drafts tab listens). */
export const DRAFTS_SEEN = "pramaan:drafts-seen";

const errText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/* ---------- Small pieces ---------- */

export function AiBadge({ name, size = "sm" }: { name?: string | null; size?: "sm" | "md" }) {
  return (
    <span
      title={name ? `Written by ${name}` : "Written by an AI assistant"}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#6e5bff] via-[#9b5cf6] to-[#d16ad8] font-semibold text-white shadow-[0_1px_2px_rgb(110_91_255/0.35)] ${
        size === "sm" ? "h-[18px] px-1.5 text-[10.5px]" : "h-6 px-2.5 text-[12px]"
      }`}
    >
      <Icons.Sparkles className={size === "sm" ? "h-2.5 w-2.5" : "h-3.5 w-3.5"} strokeWidth={2.4} />
      {size === "md" && name ? name : "AI"}
    </span>
  );
}

const KIND_STYLE: Record<DraftKind, { icon: ReactNode; tint: string }> = {
  email: { icon: <Icons.Mail className="h-4 w-4" />, tint: "bg-[#e8f1ff] text-brand-600" },
  letter: { icon: <Icons.File className="h-4 w-4" />, tint: "bg-[#f1ebff] text-[#7b4fe0]" },
  note: { icon: <Icons.Pencil className="h-4 w-4" />, tint: "bg-[#fff3e0] text-[#c96a00]" },
};

function KindIcon({ kind, className = "h-9 w-9" }: { kind: DraftKind; className?: string }) {
  const s = KIND_STYLE[kind];
  return <span className={`flex shrink-0 items-center justify-center rounded-[10px] ${s.tint} ${className}`}>{s.icon}</span>;
}

/** A button that opens a small menu (macOS-style). */
function Menu({ label, trigger, children, align = "right" }: { label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = usePresence(open);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={label} className="contents">
        {trigger}
      </button>
      {menu.mounted && (
        <div
          role="menu"
          data-closing={menu.closing || undefined}
          className={`mac-menu absolute top-full z-50 mt-1.5 max-h-80 w-72 overflow-y-auto rounded-[12px] bg-white/95 p-1 shadow-[0_10px_30px_rgb(0_0_0/0.15),0_0_0_0.5px_rgb(0_0_0/0.1)] backdrop-blur-xl ${
            align === "right" ? "right-0 origin-top-right" : "left-0 origin-top-left"
          }`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon, children, onClick, disabled, hint }: { icon?: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean; hint?: string }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left text-[14px] text-label outline-none hover:bg-brand-600 hover:text-white focus-visible:bg-brand-600 focus-visible:text-white disabled:pointer-events-none disabled:opacity-40 [&:hover_small]:text-white/75"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <small className="shrink-0 text-[12px] text-label-3">{hint}</small>}
    </button>
  );
}

const MenuNote = ({ children }: { children: ReactNode }) => <p className="px-2.5 py-1.5 text-[13px] text-label-3">{children}</p>;

/* ---------- The board ---------- */

type Status = "draft" | "sent";
type Who = "all" | "ai" | "mine" | "shared";

export default function DraftsBoard({
  spaceId,
  initialId,
  onOpen,
}: {
  /** Only this matter's drafts; new drafts are created in it. */
  spaceId?: string;
  initialId?: string | null;
  /** The open draft changed (for the URL). */
  onOpen?: (id: string | null) => void;
}) {
  const [status, setStatus] = useState<Status>("draft");
  const [who, setWho] = useState<Who>("all");
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<DraftList | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(initialId ?? null);
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let ignore = false;
    const params = new URLSearchParams({ status });
    if (who === "ai") params.set("origin", "ai");
    if (who === "mine" || who === "shared") params.set("who", who);
    if (q) params.set("q", q);
    if (spaceId) params.set("spaceId", spaceId);
    api<DraftList>(`/drafts?${params}`)
      .then((d) => {
        if (ignore) return;
        setData(d);
        setError("");
      })
      .catch((e) => !ignore && setError(errText(e, "Could not load drafts")));
    return () => {
      ignore = true;
    };
  }, [status, who, q, spaceId, version]);

  const open = (id: string | null) => {
    setOpenId(id);
    onOpen?.(id);
  };
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  async function create(kind: DraftKind) {
    setCreating(true);
    try {
      const d = await api<Draft>("/drafts", { method: "POST", body: { kind, body: "", title: `New ${KIND_LABEL[kind].toLowerCase()}`, ...(spaceId ? { spaceId } : {}) } });
      setStatus("draft");
      reload();
      open(d.id);
    } catch (e) {
      setError(errText(e, "Could not create a draft"));
    } finally {
      setCreating(false);
    }
  }

  /** Keep the list row in step with the editor without refetching. */
  const patchRow = useCallback((d: Draft) => {
    setData((cur) => {
      if (!cur) return cur;
      const row = cur.drafts.find((r) => r.id === d.id);
      if (!row) return cur;
      const next: DraftListItem = { ...row, ...d, excerpt: d.body.replace(/\s+/g, " ").trim().slice(0, 180), attachmentCount: d.attachments.length };
      const moved = d.status === "sent" && status === "draft";
      return {
        ...cur,
        drafts: moved ? cur.drafts.filter((r) => r.id !== d.id) : cur.drafts.map((r) => (r.id === d.id ? next : r)),
        counts: moved ? { drafts: cur.counts.drafts - 1, sent: cur.counts.sent + 1 } : cur.counts,
      };
    });
  }, [status]);

  const list = data?.drafts;
  const filters: { value: Who; label: string }[] = [
    { value: "all", label: "All" },
    { value: "ai", label: "By AI" },
    { value: "mine", label: "Mine" },
    { value: "shared", label: "Shared with me" },
  ];

  return (
    <div className={`grid gap-3 lg:grid-cols-[minmax(19rem,24rem)_1fr] ${spaceId ? "lg:h-[calc(100dvh-10.5rem)]" : "lg:h-[calc(100dvh-6.75rem)]"}`}>
      {/* List */}
      <div className={`${panelClass} min-h-[24rem] ${openId ? "max-lg:hidden" : ""}`}>
        <div className="space-y-2.5 border-b border-separator px-3.5 pb-3 pt-3.5">
          <div className="flex items-center justify-between gap-2">
            {spaceId ? (
              <h2 className="text-[17px] font-semibold tracking-tight text-label">Drafts</h2>
            ) : (
              <h1 className="text-[22px] font-bold tracking-tight text-label">Drafts</h1>
            )}
            <Menu
              label="New draft"
              trigger={
                <span className={button("primary", "sm")}>
                  {creating ? <Spinner /> : <Icons.Plus className="h-4 w-4" strokeWidth={2.4} />} New
                </span>
              }
            >
              {(close) =>
                (["email", "letter", "note"] as const).map((k) => (
                  <MenuItem
                    key={k}
                    icon={KIND_STYLE[k].icon}
                    onClick={() => {
                      close();
                      create(k);
                    }}
                  >
                    {KIND_LABEL[k]}
                  </MenuItem>
                ))
              }
            </Menu>
          </div>
          <SegmentedControl
            label="Drafts or sent"
            value={status}
            onChange={setStatus}
            className="w-full"
            options={[
              { value: "draft", label: <>Drafts {data ? <span className="text-label-3">{data.counts.drafts}</span> : null}</> },
              { value: "sent", label: <>Sent {data ? <span className="text-label-3">{data.counts.sent}</span> : null}</> },
            ]}
          />
          <div className="relative">
            <Icons.Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-label-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={spaceId ? "Search this matter's drafts" : "Search title, recipient, matter"}
              className="h-9 w-full rounded-[10px] bg-fill-2 pl-8 pr-3 text-[14px] text-label placeholder:text-label-3 focus:bg-white focus:outline-none focus:ring-[3px] focus:ring-brand-500/30"
            />
          </div>
          <div className="-mx-0.5 flex gap-1.5 overflow-x-auto px-0.5 pb-0.5">
            {filters.map((f) => (
              <button
                key={f.value}
                onClick={() => setWho(f.value)}
                className={`flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] font-medium transition-colors ${
                  who === f.value ? "bg-label text-white" : "bg-fill text-label-2 hover:text-label"
                }`}
              >
                {f.value === "ai" && <Icons.Sparkles className="h-3 w-3" />}
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          <FormError message={error} />
          {!list && !error ? (
            <div className="flex justify-center py-12 text-label-3">
              <Spinner className="h-5 w-5" />
            </div>
          ) : list && !list.length ? (
            <EmptyDrafts status={status} filtered={who !== "all" || !!q} />
          ) : (
            list?.map((d) => <DraftRow key={d.id} d={d} active={d.id === openId} showMatter={!spaceId} onClick={() => open(d.id)} />)
          )}
        </div>
      </div>

      {/* Editor */}
      <div className={`${panelClass} min-h-[32rem] ${openId ? "" : "max-lg:hidden"}`}>
        {openId ? (
          <DraftEditor
            key={openId}
            id={openId}
            onBack={() => open(null)}
            onChange={patchRow}
            onDeleted={() => {
              open(null);
              reload();
            }}
            onMissing={() => {
              open(null);
              reload();
            }}
          />
        ) : (
          <NothingOpen />
        )}
      </div>
    </div>
  );
}

function DraftRow({ d, active, showMatter, onClick }: { d: DraftListItem; active: boolean; showMatter: boolean; onClick: () => void }) {
  const fresh = isNew(d);
  const who = d.to.length ? `To ${d.to[0]}${d.to.length > 1 ? ` +${d.to.length - 1}` : ""}` : KIND_LABEL[d.kind];
  return (
    <button
      onClick={onClick}
      className={`group relative flex w-full gap-3 rounded-[11px] px-2.5 py-2.5 text-left transition-colors ${
        active ? "bg-[#e8f1ff] shadow-[inset_0_0_0_1px_rgb(0_113_227/0.18)]" : "hover:bg-black/[0.03]"
      }`}
    >
      {fresh && <span className="absolute left-0.5 top-[1.35rem] h-2 w-2 rounded-full bg-brand-500" aria-label="New" />}
      <KindIcon kind={d.kind} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className={`min-w-0 flex-1 truncate text-[15px] ${fresh ? "font-semibold" : "font-medium"} text-label`}>{d.title}</span>
          <span className="shrink-0 text-[12px] text-label-3">{ago(d.status === "sent" && d.sentAt ? d.sentAt : d.updatedAt)}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-label-2">
          {d.origin === "ai" && <AiBadge name={d.assistant} />}
          {d.shared && (
            <span title={d.mine ? "Shared with the matter's team" : `Shared by ${d.author?.name ?? "a colleague"}`} className="shrink-0 text-label-3">
              <Icons.Users className="h-3.5 w-3.5" />
            </span>
          )}
          <span className="truncate">{who}</span>
          {d.attachmentCount > 0 && (
            <span className="flex shrink-0 items-center gap-0.5 text-label-3">
              <Icons.Layers className="h-3 w-3" />
              {d.attachmentCount}
            </span>
          )}
        </span>
        {d.excerpt && <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-label-3">{d.excerpt}</span>}
        {(showMatter && d.space) || !d.mine ? (
          <span className="mt-1.5 flex flex-wrap gap-1">
            {showMatter && d.space && (
              <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-fill px-2 py-[1px] text-[11.5px] text-label-2">
                <Icons.Briefcase className="h-3 w-3 shrink-0" />
                <span className="truncate">{d.space.name}</span>
              </span>
            )}
            {!d.mine && d.author && <span className="rounded-full bg-fill px-2 py-[1px] text-[11.5px] text-label-2">by {d.author.name}</span>}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function EmptyDrafts({ status, filtered }: { status: Status; filtered: boolean }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-[14px] bg-gradient-to-br from-[#efeaff] to-[#e5f0ff] text-[#7b5cf0]">
        <Icons.Sparkles className="h-5 w-5" />
      </span>
      <p className="mt-3 text-[15px] font-medium text-label">{filtered ? "Nothing matches" : status === "sent" ? "Nothing sent yet" : "No drafts yet"}</p>
      {!filtered && status === "draft" && (
        <p className="mt-1 max-w-[17rem] text-[13px] leading-snug text-label-2">
          Start one with New, or ask Claude to draft a letter or email with the Pramaan connector. It lands here for you to review and send.
        </p>
      )}
    </div>
  );
}

function NothingOpen() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-8 py-16 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-fill text-label-3">
        <Icons.Mail className="h-6 w-6" />
      </span>
      <p className="text-[15px] font-medium text-label">Select a draft</p>
      <p className="max-w-xs text-[13px] text-label-2">Drafts save as you type. Nothing is emailed until you press Send.</p>
    </div>
  );
}

/* ---------- Editor ---------- */

type Form = { kind: DraftKind; title: string; to: string; cc: string; subject: string; body: string };
const toForm = (d: Draft): Form => ({ kind: d.kind, title: d.title, to: d.to.join(", "), cc: d.cc.join(", "), subject: d.subject ?? "", body: d.body });
const splitList = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

function DraftEditor({
  id,
  onBack,
  onChange,
  onDeleted,
  onMissing,
}: {
  id: string;
  onBack: () => void;
  onChange: (d: Draft) => void;
  onDeleted: () => void;
  onMissing: () => void;
}) {
  const confirm = useConfirm();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [dirty, setDirty] = useState(false);
  const [save, setSave] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const saved = useRef<Form | null>(null);

  useEffect(() => {
    let ignore = false;
    api<Draft>(`/drafts/${id}`)
      .then((d) => {
        if (ignore) return;
        setDraft(d);
        setForm(toForm(d));
        saved.current = toForm(d);
        setShowCc(d.cc.length > 0);
        onChange(d);
        // Opening an assistant's draft clears its "new" mark: let the Drafts tab recount.
        if (d.origin === "ai") window.dispatchEvent(new Event(DRAFTS_SEEN));
      })
      .catch(() => !ignore && onMissing());
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per draft (the editor is keyed by id)
  }, [id]);

  const editable = draft?.status === "draft";

  /** Save what changed since the last save. Returns false if the server refused it. */
  const flush = useCallback(async (): Promise<boolean> => {
    if (!form || !saved.current || !editable) return true;
    const before = saved.current;
    const patch: Record<string, unknown> = {};
    if (form.kind !== before.kind) patch.kind = form.kind;
    if (form.title !== before.title && form.title.trim()) patch.title = form.title;
    if (form.subject !== before.subject) patch.subject = form.subject;
    if (form.body !== before.body) patch.body = form.body;
    if (form.to !== before.to) patch.to = splitList(form.to);
    if (form.cc !== before.cc) patch.cc = splitList(form.cc);
    if (!Object.keys(patch).length) {
      setDirty(false);
      return true;
    }
    setSave("saving");
    try {
      const d = await api<Draft>(`/drafts/${id}`, { method: "PATCH", body: patch });
      saved.current = { ...form };
      setDraft(d);
      setDirty(false);
      setSave("saved");
      setError("");
      onChange({ ...d, body: form.body });
      return true;
    } catch (e) {
      setSave("error");
      setError(errText(e, "Could not save"));
      return false;
    }
  }, [form, editable, id, onChange]);

  // Save a moment after typing stops.
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void flush(), 800);
    return () => clearTimeout(t);
  }, [dirty, flush]);

  const set = (k: keyof Form) => (v: string) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    setDirty(true);
  };

  /** Changes that aren't typing (matter, sharing, attachments) save at once. */
  async function patchNow(body: Record<string, unknown>) {
    if (!(await flush())) return;
    setSave("saving");
    try {
      const d = await api<Draft>(`/drafts/${id}`, { method: "PATCH", body });
      setDraft(d);
      setSave("saved");
      setError("");
      onChange(d);
    } catch (e) {
      setSave("error");
      setError(errText(e, "Could not save"));
    }
  }

  async function uploadFile(file: File) {
    if (file.size > MAX_FILE_BYTES) {
      setError(`"${file.name}" is ${fileSize(file.size)}. Files can be up to 4 MB; attach large PDFs from the matter instead.`);
      return;
    }
    if (!(await flush())) return;
    setSave("saving");
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/drafts/${id}/files`, { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setSave("error");
      setError((data as { error?: string }).error || "Could not attach the file");
      return;
    }
    setDraft(data as Draft);
    setSave("saved");
    setError("");
    onChange(data as Draft);
  }

  async function remove() {
    if (!(await confirm({ title: "Delete this draft?", message: "It can't be recovered.", confirmLabel: "Delete", destructive: true }))) return;
    try {
      await api(`/drafts/${id}`, { method: "DELETE" });
      onDeleted();
    } catch (e) {
      setError(errText(e, "Could not delete"));
    }
  }

  async function copy() {
    if (!form) return;
    await navigator.clipboard.writeText(form.subject && form.kind === "email" ? `${form.subject}\n\n${form.body}` : form.body);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function print() {
    if (!form) return;
    const w = window.open("", "_blank");
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
    w.document.write(
      `<!doctype html><title>${esc(form.title)}</title><style>body{font:12pt/1.6 Georgia,serif;max-width:40em;margin:3em auto;padding:0 1em;color:#111;white-space:pre-wrap}</style><body>${esc(form.body)}</body>`
    );
    w.document.close();
    w.focus();
    w.print();
  }

  if (!draft || !form) {
    return (
      <div className="flex flex-1 items-center justify-center py-20 text-label-3">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  const isEmail = form.kind === "email";
  const author = draft.mine;
  const saveLabel = dirty || save === "saving" ? "Saving…" : save === "error" ? "Not saved" : save === "saved" ? "Saved" : `Edited ${ago(draft.updatedAt)}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div className="flex items-center gap-2 border-b border-separator px-3 py-2.5 sm:px-4">
        <button onClick={onBack} className={`${btnIcon} text-brand-600 hover:bg-black/[0.04] lg:hidden`} aria-label="Back to drafts">
          <Icons.ChevronLeft className="h-5 w-5" />
        </button>
        {editable ? (
          <SegmentedControl
            label="Kind of draft"
            value={form.kind}
            onChange={(k) => set("kind")(k)}
            options={(["email", "letter", "note"] as const).map((k) => ({ value: k, label: KIND_LABEL[k] }))}
            className="[&>button]:min-w-0 [&>button]:px-2.5 sm:[&>button]:px-3.5"
          />
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e5f7ea] px-2.5 py-1 text-[13px] font-medium text-[#1f8a3b]">
            <Icons.Check className="h-3.5 w-3.5" strokeWidth={2.6} /> Sent
          </span>
        )}
        <span className={`ml-auto hidden text-[12px] sm:inline ${save === "error" ? "text-sys-red" : "text-label-3"}`} aria-live="polite">
          {editable ? saveLabel : ""}
        </span>
        <button onClick={copy} className={`${btnIcon} text-label-2 hover:bg-black/[0.04] hover:text-label`} title="Copy text" aria-label="Copy text">
          {copied ? <Icons.Check className="h-4 w-4 text-[#34c759]" strokeWidth={2.6} /> : <Icons.Copy className="h-4 w-4" />}
        </button>
        {form.kind !== "email" && (
          <button onClick={print} className={`${btnIcon} text-label-2 hover:bg-black/[0.04] hover:text-label`} title="Print or save as PDF" aria-label="Print">
            <Icons.Printer className="h-4 w-4" />
          </button>
        )}
        {author && draft.status !== "sending" && (
          <button onClick={remove} className={`${btnIcon} text-label-2 hover:bg-sys-red-bg hover:text-sys-red`} title="Delete draft" aria-label="Delete draft">
            <Icons.Trash className="h-4 w-4" />
          </button>
        )}
        {isEmail && editable && author && (
          <button
            onClick={async () => {
              if (await flush()) setSending(true);
            }}
            className={button("primary", "sm")}
          >
            <Icons.Send className="h-3.5 w-3.5" /> Send
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 py-4 sm:px-6">
          <FormError message={error} />

          {draft.origin === "ai" && (
            <div className="mb-4 flex items-start gap-3 rounded-[12px] bg-gradient-to-r from-[#f3efff] via-[#f5f0ff] to-[#fbefff] px-3.5 py-3 shadow-[inset_0_0_0_0.5px_rgb(123_92_240/0.25)]">
              <AiBadge name={draft.assistant ?? "AI"} size="md" />
              <p className="text-[13px] leading-snug text-[#5b4a8a]">
                Written by {draft.assistant ?? "an AI assistant"} {ago(draft.createdAt) === "just now" ? "just now" : `${ago(draft.createdAt)} ago`}
                {!draft.mine && draft.author ? ` for ${draft.author.name}` : ""}.{draft.status === "sent" ? "" : " Check facts, names and dates before sending."}
              </p>
            </div>
          )}
          {draft.status === "sent" && (
            <div className="mb-4 rounded-[12px] bg-[#f0faf2] px-3.5 py-2.5 text-[13px] text-[#1f6b33]">
              Sent {draft.sentAt ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(draft.sentAt)) : ""}
              {draft.sentFrom ? ` from ${draft.sentFrom}` : ""}.
            </div>
          )}

          <input
            value={form.title}
            onChange={(e) => set("title")(e.target.value)}
            readOnly={!editable}
            aria-label="Title"
            placeholder="Title"
            className="w-full bg-transparent text-[22px] font-bold tracking-tight text-label placeholder:text-label-4 focus:outline-none"
          />

          <MatterLine draft={draft} editable={!!editable && author} onChange={(spaceId) => patchNow({ spaceId })} onShare={(shared) => patchNow({ shared })} />

          {isEmail && (
            <div className="mt-4 overflow-hidden rounded-[12px] bg-fill-2/70 shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.06)] [&>*+*]:border-t [&>*+*]:border-separator">
              <AddressRow label="To" value={form.to} onChange={set("to")} readOnly={!editable} placeholder="name@example.com, …">
                {!showCc && editable && (
                  <button onClick={() => setShowCc(true)} className="shrink-0 text-[13px] font-medium text-brand-600 hover:underline">
                    Cc
                  </button>
                )}
              </AddressRow>
              {showCc && <AddressRow label="Cc" value={form.cc} onChange={set("cc")} readOnly={!editable} placeholder="Optional" />}
              <AddressRow label="Subject" value={form.subject} onChange={set("subject")} readOnly={!editable} placeholder={form.title} plain />
            </div>
          )}

          <AutoTextarea
            value={form.body}
            onChange={set("body")}
            readOnly={!editable}
            placeholder={isEmail ? "Write your email…" : form.kind === "letter" ? "Write your letter…" : "Write a note…"}
            className={`mt-4 w-full resize-none bg-transparent text-label placeholder:text-label-3 focus:outline-none ${
              form.kind === "letter" ? "font-serif text-[16px] leading-[1.75]" : "text-[15px] leading-relaxed"
            }`}
          />

          <Attachments
            draft={draft}
            editable={!!editable}
            onAdd={(body) => patchNow(body)}
            onRemove={(attId) => patchNow({ removeAttachmentIds: [attId] })}
            onUpload={uploadFile}
          />
        </div>
      </div>

      {sending && (
        <SendSheet
          draft={draft}
          onClose={() => setSending(false)}
          onSent={(d) => {
            setSending(false);
            setDraft(d);
            onChange(d);
          }}
        />
      )}
    </div>
  );
}

function AddressRow({
  label,
  value,
  onChange,
  readOnly,
  placeholder,
  plain,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  readOnly: boolean;
  placeholder?: string;
  plain?: boolean;
  children?: ReactNode;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 px-3.5">
      <span className="w-14 shrink-0 text-[14px] text-label-2">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        readOnly={readOnly}
        placeholder={placeholder}
        inputMode={plain ? undefined : "email"}
        autoComplete="off"
        spellCheck={plain}
        className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] text-label placeholder:text-label-3 focus:outline-none"
      />
      {children}
    </label>
  );
}

/** A textarea that grows with its text, like a page. */
function AutoTextarea({ value, onChange, readOnly, placeholder, className }: { value: string; onChange: (v: string) => void; readOnly: boolean; placeholder: string; className: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 280)}px`;
  }, [value]);
  return <textarea ref={ref} value={value} onChange={(e) => onChange(e.target.value)} readOnly={readOnly} placeholder={placeholder} className={className} aria-label="Text" />;
}

/* ---------- Matter, client and sharing ---------- */

function MatterLine({ draft, editable, onChange, onShare }: { draft: Draft; editable: boolean; onChange: (spaceId: string | null) => void; onShare: (shared: boolean) => void }) {
  const [matters, setMatters] = useState<{ id: string; name: string }[] | null>(null);

  function load() {
    if (matters) return;
    api<{ id: string; name: string }[]>("/spaces")
      .then((s) => setMatters(s.map((m) => ({ id: m.id, name: m.name }))))
      .catch(() => setMatters([]));
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
      {editable ? (
        <Menu
          label="Matter"
          align="left"
          trigger={
            <span onMouseEnter={load} onFocus={load} onClick={load} className="inline-flex h-7 max-w-[18rem] items-center gap-1.5 rounded-full bg-fill px-2.5 text-label-2 transition-colors hover:text-label">
              <Icons.Briefcase className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{draft.space?.name ?? "No matter"}</span>
              <Icons.ChevronDown className="h-3 w-3 shrink-0" />
            </span>
          }
        >
          {(close) => (
            <>
              {!matters && (
                <div className="flex justify-center py-3 text-label-3">
                  <Spinner />
                </div>
              )}
              {matters && (
                <MenuItem
                  onClick={() => {
                    close();
                    onChange(null);
                  }}
                >
                  No matter
                </MenuItem>
              )}
              {matters?.map((m) => (
                <MenuItem
                  key={m.id}
                  icon={m.id === draft.spaceId ? <Icons.Check className="h-4 w-4" /> : <span className="w-4" />}
                  onClick={() => {
                    close();
                    if (m.id !== draft.spaceId) onChange(m.id);
                  }}
                >
                  {m.name}
                </MenuItem>
              ))}
            </>
          )}
        </Menu>
      ) : (
        draft.space && (
          <Link href={`/space/${draft.space.id}?tab=drafts`} className="inline-flex h-7 max-w-[18rem] items-center gap-1.5 rounded-full bg-fill px-2.5 text-label-2 hover:text-label">
            <Icons.Briefcase className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{draft.space.name}</span>
          </Link>
        )
      )}
      {draft.client && (
        <Link href={`/clients/${draft.client.id}`} className="inline-flex h-7 max-w-[14rem] items-center gap-1.5 rounded-full bg-fill px-2.5 text-label-2 hover:text-label">
          <Icons.Person className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{draft.client.name}</span>
        </Link>
      )}
      {!draft.mine && draft.author && <span className="text-label-3">Shared by {draft.author.name}</span>}
      {draft.mine && draft.spaceId && (
        <label className={`ml-auto flex items-center gap-2 ${editable ? "" : "opacity-60"}`} title="Everyone who can see this matter can read and edit it. Only you can send or delete it.">
          <Icons.Users className="h-4 w-4 text-label-3" />
          <span className="text-label-2">Share with matter team</span>
          <span className="origin-right scale-[0.8]">
            <Toggle checked={draft.shared} onChange={onShare} label="Share with everyone on this matter" disabled={!editable} />
          </span>
        </label>
      )}
    </div>
  );
}

/* ---------- Attachments ---------- */

const ATT_ICON = { document: Icons.File, invoice: Icons.Receipt, file: Icons.Layers } as const;

function attachmentHref(draft: Draft, a: DraftAttachment) {
  if (a.missing) return null;
  if (a.type === "document" && draft.spaceId && a.targetId) return `/api/spaces/${draft.spaceId}/documents/${a.targetId}`;
  if (a.type === "invoice" && a.targetId) return `/api/billing/invoices/${a.targetId}/pdf`;
  if (a.type === "file") return `/api/drafts/${draft.id}/files/${a.id}`;
  return null;
}

function Attachments({
  draft,
  editable,
  onAdd,
  onRemove,
  onUpload,
}: {
  draft: Draft;
  editable: boolean;
  onAdd: (body: { documentIds?: string[]; invoiceIds?: string[] }) => void;
  onRemove: (id: string) => void;
  onUpload: (file: File) => Promise<void>;
}) {
  const { can } = useMe();
  const fileInput = useRef<HTMLInputElement>(null);
  const [docs, setDocs] = useState<{ id: string; name: string; parseStatus: string }[] | null>(null);
  const [invoices, setInvoices] = useState<InvoiceSummary[] | null>(null);
  const [uploading, setUploading] = useState(false);

  function loadChoices() {
    if (draft.spaceId && can("documents") && !docs) {
      api<{ id: string; name: string; parseStatus: string }[]>(`/spaces/${draft.spaceId}/documents`).then(setDocs).catch(() => setDocs([]));
    }
    if (can("billing") && !invoices) {
      const by = draft.spaceId ? `&spaceId=${draft.spaceId}` : draft.clientId ? `&clientId=${draft.clientId}` : "";
      api<{ invoices: InvoiceSummary[] }>(`/billing/invoices?status=all${by}`)
        .then((r) => setInvoices(r.invoices.filter((i) => i.status !== "draft" && i.status !== "void")))
        .catch(() => setInvoices([]));
    }
  }

  const attached = new Set(draft.attachments.map((a) => a.targetId));
  if (!editable && !draft.attachments.length) return null;

  return (
    <div className="mt-6 border-t border-separator pt-4">
      <div className="mb-2.5 flex items-center justify-between">
        <h3 className="text-[13px] font-medium uppercase tracking-wide text-label-2">Attachments</h3>
        {editable && (
          <Menu
            label="Add attachment"
            trigger={
              <span onMouseEnter={loadChoices} onFocus={loadChoices} onClick={loadChoices} className={button("ghost", "sm")}>
                {uploading ? <Spinner /> : <Icons.Plus className="h-4 w-4" strokeWidth={2.4} />} Add
              </span>
            }
          >
            {(close) => (
              <>
                <MenuItem
                  icon={<Icons.Upload className="h-4 w-4" />}
                  hint="up to 4 MB"
                  onClick={() => {
                    close();
                    fileInput.current?.click();
                  }}
                >
                  From this device…
                </MenuItem>
                {can("documents") && (
                  <>
                    <p className="mt-1 border-t border-separator px-2.5 pb-0.5 pt-2 text-[12px] font-medium uppercase tracking-wide text-label-3">Matter documents</p>
                    {!draft.spaceId ? (
                      <MenuNote>Link a matter to attach its documents.</MenuNote>
                    ) : !docs ? (
                      <div className="flex justify-center py-2 text-label-3"><Spinner /></div>
                    ) : !docs.length ? (
                      <MenuNote>No documents in this matter.</MenuNote>
                    ) : (
                      docs.map((d) => (
                        <MenuItem
                          key={d.id}
                          icon={<Icons.File className="h-4 w-4" />}
                          disabled={attached.has(d.id)}
                          hint={attached.has(d.id) ? "added" : undefined}
                          onClick={() => {
                            close();
                            onAdd({ documentIds: [d.id] });
                          }}
                        >
                          {d.name}
                        </MenuItem>
                      ))
                    )}
                  </>
                )}
                {can("billing") && (
                  <>
                    <p className="mt-1 border-t border-separator px-2.5 pb-0.5 pt-2 text-[12px] font-medium uppercase tracking-wide text-label-3">Invoices</p>
                    {!invoices ? (
                      <div className="flex justify-center py-2 text-label-3"><Spinner /></div>
                    ) : !invoices.length ? (
                      <MenuNote>No issued invoices{draft.spaceId || draft.clientId ? " here" : ""}.</MenuNote>
                    ) : (
                      invoices.slice(0, 20).map((i) => (
                        <MenuItem
                          key={i.id}
                          icon={<Icons.Receipt className="h-4 w-4" />}
                          disabled={attached.has(i.id)}
                          hint={money(i.total)}
                          onClick={() => {
                            close();
                            onAdd({ invoiceIds: [i.id] });
                          }}
                        >
                          {i.number} {i.client ? `· ${i.client.name}` : ""}
                        </MenuItem>
                      ))
                    )}
                  </>
                )}
              </>
            )}
          </Menu>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={ATTACH_ACCEPT}
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            setUploading(true);
            await onUpload(f);
            setUploading(false);
          }}
        />
      </div>
      {draft.attachments.length ? (
        <div className="flex flex-wrap gap-2">
          {draft.attachments.map((a) => {
            const Icon = ATT_ICON[a.type];
            const href = attachmentHref(draft, a);
            const name = (
              <>
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] ${a.missing ? "bg-sys-red-bg text-sys-red" : a.type === "invoice" ? "bg-[#e5f7ea] text-[#1f8a3b]" : "bg-[#e8f1ff] text-brand-600"}`}>
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className={`block max-w-[13rem] truncate text-[13px] font-medium ${a.missing ? "text-sys-red line-through" : "text-label"}`}>{a.name}</span>
                  <span className="block text-[11.5px] text-label-3">
                    {a.type === "document" ? "Matter document" : a.type === "invoice" ? "Invoice PDF" : a.size ? fileSize(a.size) : "File"}
                  </span>
                </span>
              </>
            );
            return (
              <div key={a.id} className="group flex items-center gap-2 rounded-[11px] bg-white py-1.5 pl-1.5 pr-2 shadow-[0_0_0_0.5px_rgb(0_0_0/0.1),0_1px_2px_rgb(0_0_0/0.04)]">
                {href ? (
                  <a href={href} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2">
                    {name}
                  </a>
                ) : (
                  <span className="flex min-w-0 items-center gap-2">{name}</span>
                )}
                {editable && (
                  <button onClick={() => onRemove(a.id)} className="ml-1 rounded-full p-1 text-label-3 hover:bg-black/[0.05] hover:text-label" aria-label={`Remove ${a.name}`}>
                    <Icons.Close className="h-3 w-3" strokeWidth={2.6} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[13px] text-label-3">Matter documents, invoices or files from your device.</p>
      )}
    </div>
  );
}

/* ---------- Send ---------- */

function SendSheet({ draft, onClose, onSent }: { draft: Draft; onClose: () => void; onSent: (d: Draft) => void }) {
  const [from, setFrom] = useState<{ gmail: string | null; fallback: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let ignore = false;
    api<{ from: { gmail: string | null; fallback: string } }>(`/drafts/${draft.id}/send?dryRun=1`, { method: "POST" })
      .then((r) => !ignore && setFrom(r.from))
      .catch((e) => !ignore && setError(errText(e, "Can't send yet")));
    return () => {
      ignore = true;
    };
  }, [draft.id]);

  async function send() {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ draft: Draft }>(`/drafts/${draft.id}/send`, { method: "POST" });
      onSent(r.draft);
    } catch (e) {
      setError(errText(e, "Could not send"));
      setBusy(false);
    }
  }

  const missing = draft.attachments.some((a) => a.missing);
  return (
    <Modal onClose={onClose} className="max-w-md">
      <ModalHeader title="Send email?" subtitle="It goes out now, with these details." onClose={onClose} />
      <div className="space-y-3 bg-grouped px-5 py-4">
        <FormError message={error} />
        <div className="overflow-hidden rounded-[12px] bg-white text-[14px] shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)] [&>*+*]:border-t [&>*+*]:border-separator">
          <SendRow label="From">
            {!from && !error ? <Spinner /> : from?.gmail ? from.gmail : <>Pramaan <span className="text-label-3">· replies come to you</span></>}
          </SendRow>
          <SendRow label="To">{draft.to.join(", ")}</SendRow>
          {draft.cc.length > 0 && <SendRow label="Cc">{draft.cc.join(", ")}</SendRow>}
          <SendRow label="Subject">{draft.subject || draft.title}</SendRow>
          {draft.attachments.length > 0 && <SendRow label="Files">{draft.attachments.map((a) => a.name).join(", ")}</SendRow>}
        </div>
        {draft.origin === "ai" && (
          <p className="flex items-start gap-2 text-[13px] text-label-2">
            <Icons.Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8a5cf0]" /> An AI assistant wrote this. Make sure you&apos;ve read it through.
          </p>
        )}
        {from && !from.gmail && (
          <p className="text-[12.5px] text-label-3">Connect Gmail in Settings → Team to send from your own address.</p>
        )}
      </div>
      <SheetFooter>
        <button onClick={onClose} className={button("secondary")}>
          Cancel
        </button>
        <button onClick={send} disabled={!from || busy || missing} className={button("primary")}>
          {busy ? <Spinner /> : <Icons.Send className="h-3.5 w-3.5" />} Send now
        </button>
      </SheetFooter>
    </Modal>
  );
}

function SendRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 px-3.5 py-2.5">
      <span className="w-16 shrink-0 text-label-2">{label}</span>
      <span className="min-w-0 flex-1 break-words text-label">{children}</span>
    </div>
  );
}
