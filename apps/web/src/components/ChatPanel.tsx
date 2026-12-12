"use client";

import { Fragment, useEffect, useImperativeHandle, useState, useRef, type ReactNode, type Ref } from "react";
import { Icons, panelClass } from "./ui";

interface Citation {
  sourceId: string;
  chunkId: string;
  documentId: string;
  docName: string;
  page: number | null;
  snippet: string;
  /** From chat history: whether the cited version is still the one in use. */
  status?: "current" | "outdated" | "deleted";
  version?: number | null;
  currentVersion?: number | null;
}

interface Message {
  id: string;
  role: string;
  content: string;
  citations?: Citation[];
  /** Some cited sources were replaced by a newer version or deleted since this answer. */
  sourcesChanged?: boolean;
  /** Removed because a document it was based on was deleted. */
  redacted?: boolean;
  createdAt: string;
}

async function fetchMessages(spaceId: string): Promise<Message[] | null> {
  const res = await fetch(`/api/spaces/${spaceId}/chat`);
  if (!res.ok) return null;
  const data: Record<string, unknown>[] = await res.json();
  return data.map((m) => ({ ...m, citations: parseCitations(m.citations) }) as Message);
}

export type OpenSource = (doc: { id: string; name: string; page: number | null }) => void;

/** Lets the documents panel send a suggested question. */
export interface ChatHandle {
  ask: (question: string) => void;
}

export default function ChatPanel({
  spaceId,
  onOpenSource,
  ref,
}: {
  spaceId: string;
  onOpenSource: OpenSource;
  ref?: Ref<ChatHandle>;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let ignore = false;
    fetchMessages(spaceId).then((loaded) => {
      if (!ignore && loaded) setMessages(loaded);
    });
    return () => {
      ignore = true;
    };
  }, [spaceId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streamingText, sending]);

  // Grow the input with its content, up to a few lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  async function sendMessage(text: string) {
    if (!text.trim() || sending) return;

    const userMessage = text.trim();
    setInput("");
    setSending(true);
    setStreamingText("");

    // Optimistically add user message
    const tempId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: tempId, role: "user", content: userMessage, createdAt: new Date().toISOString() },
    ]);

    try {
      const res = await fetch(`/api/spaces/${spaceId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: userMessage }),
      });

      if (!res.ok || !res.body) {
        throw new Error("Stream failed");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";
      let sourcesData: Citation[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // SSE messages are separated by double newlines
        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);

          let eventType = "";
          let dataStr = "";

          for (const line of block.split("\n")) {
            if (line.startsWith("event: ")) eventType = line.slice(7);
            else if (line.startsWith("data: ")) dataStr = line.slice(6);
          }

          if (!eventType || !dataStr) continue;

          const data = JSON.parse(dataStr);

          if (eventType === "token") {
            accumulated += data.text;
            setStreamingText(accumulated);
          } else if (eventType === "sources") {
            sourcesData = data.map((s: Record<string, unknown>) => ({
              sourceId: s.id,
              chunkId: s.chunkId,
              documentId: s.documentId,
              docName: s.docName,
              page: s.page,
              snippet: "",
            }));
          } else if (eventType === "done") {
            const finalCitations = data.citations || sourcesData;
            setMessages((prev) => [
              ...prev,
              {
                id: data.id || `msg-${Date.now()}`,
                role: "assistant",
                content: accumulated,
                citations: finalCitations,
                createdAt: new Date().toISOString(),
              },
            ]);
            setStreamingText("");
          } else if (eventType === "error") {
            setMessages((prev) => [
              ...prev,
              {
                id: `error-${Date.now()}`,
                role: "assistant",
                content: data.message || "Something went wrong.",
                createdAt: new Date().toISOString(),
              },
            ]);
            setStreamingText("");
          }
        }
      }
    } catch {
      setStreamingText("");
      setMessages((prev) => [
        ...prev,
        {
          id: `error-${Date.now()}`,
          role: "assistant",
          content: "Sorry, something went wrong. Please try again.",
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  useImperativeHandle(ref, () => ({ ask: (question: string) => void sendMessage(question) }));

  return (
    <div className={panelClass}>
      <div className="shrink-0 border-b border-separator px-5 py-3.5">
        <h2 className="text-[17px] font-semibold tracking-tight text-label">Chat</h2>
        <p className="text-[13px] text-label-2">Answers come only from your documents, with page citations</p>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-5">
        {messages.length === 0 && !streamingText && !sending && (
          <div className="flex h-full animate-fade-in flex-col items-center justify-center px-6 text-center">
            <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand-600">
              <Icons.Sparkles className="h-7 w-7" />
            </span>
            <h3 className="text-[17px] font-semibold text-label">Ask anything about your documents</h3>
            <p className="mt-1 max-w-sm text-[15px] text-label-2">
              Upload a PDF, then ask in plain language or tap a suggested question. Tap any citation to open the
              page it came from.
            </p>
          </div>
        )}

        {messages.map((msg) =>
          msg.role === "user" ? (
            <div key={msg.id} className="flex animate-slide-up justify-end pl-10">
              <div className="max-w-[80%] whitespace-pre-wrap rounded-[18px] rounded-br-[6px] bg-brand-600 px-3.5 py-2 text-[15px] leading-snug text-white">
                {msg.content}
              </div>
            </div>
          ) : (
            <AssistantRow key={msg.id}>
              <div
                className={`rounded-[18px] rounded-bl-[6px] px-3.5 py-2.5 text-[15px] leading-relaxed ${
                  msg.redacted
                    ? "bg-fill-2 italic text-label-2 ring-1 ring-inset ring-separator"
                    : isRefusal(msg.content)
                      ? "bg-sys-orange-bg text-[#7a3a00]"
                      : "bg-fill text-label"
                }`}
              >
                <CitedContent text={msg.content} citations={msg.citations ?? []} onOpenSource={onOpenSource} />
              </div>
              {msg.citations && msg.citations.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {groupCitations(msg.citations).map((group) => (
                    <CitationBadge key={group.key} group={group} onOpenSource={onOpenSource} />
                  ))}
                </div>
              )}
              {msg.sourcesChanged && (
                <p className="mt-1.5 px-1 text-[12px] text-sys-orange">
                  Some sources of this answer have since been replaced or deleted. Ask again for an answer from
                  the current documents.
                </p>
              )}
            </AssistantRow>
          )
        )}

        {streamingText && (
          <AssistantRow>
            <div className="rounded-[18px] rounded-bl-[6px] bg-fill px-3.5 py-2.5 text-[15px] leading-relaxed text-label">
              <CitedContent text={streamingText} citations={[]} onOpenSource={onOpenSource} />
              <span className="ml-0.5 inline-block h-4 w-0.5 animate-blink bg-brand-500 align-text-bottom" />
            </div>
          </AssistantRow>
        )}
        {sending && !streamingText && (
          <AssistantRow>
            <div
              className="inline-flex items-center gap-1 rounded-[18px] rounded-bl-[6px] bg-fill px-4 py-3.5"
              role="status"
              aria-label="Searching your documents"
            >
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="h-2 w-2 animate-bounce-dot rounded-full bg-label-3"
                  style={{ animationDelay: `${i * 150}ms` }}
                />
              ))}
            </div>
          </AssistantRow>
        )}
        <div ref={messagesEndRef} />
      </div>

      <form onSubmit={handleSend} className="shrink-0 border-t border-separator px-3 pb-3 pt-2.5">
        <div className="flex items-end gap-2 rounded-[20px] bg-white py-1 pl-4 pr-1 ring-1 ring-label-4 transition focus-within:ring-[1.5px] focus-within:ring-brand-500">
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder="Ask about your documents"
            aria-label="Message"
            disabled={sending}
            className="max-h-40 flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-snug text-label placeholder:text-label-3 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white transition-[transform,opacity,background-color] hover:bg-brand-700 active:scale-90 disabled:cursor-not-allowed disabled:bg-label-4 disabled:active:scale-100"
            aria-label="Send"
            title="Send (Return)"
          >
            <Icons.ArrowUp className="h-4 w-4" strokeWidth={2.6} />
          </button>
        </div>
        <p className="mt-1.5 hidden px-3 text-[11px] text-label-3 sm:block">Return to send · Shift + Return for a new line</p>
      </form>
    </div>
  );
}

function AssistantRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex animate-slide-up pr-10">
      <div className="min-w-0 max-w-[88%]">{children}</div>
    </div>
  );
}

const isRefusal = (text: string) =>
  /^(I couldn't find this in your documents|Not found in your documents)/.test(text.trim());

/**
 * Light formatting for answers: **bold**, bullet lines, and the [S#] markers as clickable chips.
 * Parser artifacts like <sub> are unwrapped. Everything stays plain React text (no HTML injection).
 */
function CitedContent({
  text,
  citations,
  onOpenSource,
}: {
  text: string;
  citations: Citation[];
  onOpenSource: OpenSource;
}) {
  const lines = text.replace(/<\/?(sub|sup)>/g, "").split("\n");
  return (
    <div className="space-y-1">
      {lines.map((line, li) => {
        if (!line.trim()) return <div key={li} className="h-1" />;
        const bullet = /^(\s*)[*-]\s+(.*)$/.exec(line);
        const body = bullet ? bullet[2] : line;
        const content = renderInline(body, citations, onOpenSource);
        return bullet ? (
          <div key={li} className="flex gap-2" style={{ paddingLeft: `${Math.min(bullet[1].length, 6) * 6}px` }}>
            <span className="mt-[0.6em] h-1 w-1 shrink-0 rounded-full bg-current opacity-50" />
            <div>{content}</div>
          </div>
        ) : (
          <p key={li}>{content}</p>
        );
      })}
    </div>
  );
}

function renderInline(text: string, citations: Citation[], onOpenSource: OpenSource): ReactNode[] {
  return text.split(/(\[S\d+\]|\*\*[^*]+\*\*)/g).map((part, i) => {
    const match = part.match(/^\[S(\d+)\]$/);
    if (match) {
      const c = citations.find((x) => x.sourceId === `S${match[1]}`);
      const openable = c && c.status !== "deleted";
      return (
        <button
          key={i}
          type="button"
          disabled={!openable}
          onClick={() => c && openCitation(c, onOpenSource)}
          title={c ? `${c.docName}${c.page ? `, page ${c.page}` : ""}` : undefined}
          className="mx-0.5 inline-flex h-[18px] min-w-[18px] -translate-y-px items-center justify-center rounded-full bg-white px-1 align-middle text-[11px] font-semibold not-italic text-brand-600 shadow-[0_0_0_0.5px_rgb(0_0_0/0.08)] transition enabled:cursor-pointer enabled:hover:bg-brand-600 enabled:hover:text-white disabled:cursor-default"
        >
          {match[1]}
        </button>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

interface CitationGroup {
  key: string;
  first: Citation;
  ids: string[];
}

/** One chip per document page, listing every [S#] that points at it. */
function groupCitations(citations: Citation[]): CitationGroup[] {
  const groups = new Map<string, CitationGroup>();
  for (const c of citations) {
    const key = `${c.documentId}:${c.page ?? ""}:${c.status ?? ""}`;
    const g = groups.get(key);
    if (g) g.ids.push(c.sourceId);
    else groups.set(key, { key, first: c, ids: [c.sourceId] });
  }
  return [...groups.values()];
}

function openCitation(c: Citation, onOpenSource: OpenSource) {
  const name =
    c.status === "outdated" && c.version ? `${c.docName} (v${c.version}, replaced)` : c.docName;
  onOpenSource({ id: c.documentId, name, page: c.page });
}

function CitationBadge({ group, onOpenSource }: { group: CitationGroup; onOpenSource: OpenSource }) {
  const c = group.first;
  const ids = group.ids.map((id) => id.replace(/^S/, "")).join(", ");
  const location = `${c.docName}${c.page ? `, page ${c.page}` : ""}`;
  const name = c.docName.replace(/\.pdf$/i, "");
  const base =
    "inline-flex h-7 max-w-full items-center gap-1.5 rounded-full pl-1 pr-2.5 text-[12px] transition-colors";

  if (c.status === "deleted") {
    return (
      <span className={`${base} cursor-default bg-fill-2 pl-2.5 text-label-3 line-through`} title="This source document has been deleted.">
        <Icons.File className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{name}</span>
      </span>
    );
  }

  const outdated = c.status === "outdated";
  const replacedBy = c.currentVersion ? ` by v${c.currentVersion}` : "";
  return (
    <button
      type="button"
      onClick={() => openCitation(c, onOpenSource)}
      className={`${base} active:scale-[0.97] ${
        outdated
          ? "bg-sys-orange-bg text-sys-orange hover:bg-[#ffead0]"
          : "bg-white text-label-2 shadow-[0_0_0_0.5px_rgb(0_0_0/0.12)] hover:bg-brand-50 hover:text-brand-700"
      }`}
      title={
        outdated
          ? `${location}\nFrom version ${c.version ?? "?"}, which has since been replaced${replacedBy}.\n${c.snippet}\n\nClick to open the old version.`
          : `${location}\n${c.snippet}\n\nClick to open${c.page ? ` at page ${c.page}` : ""}.`
      }
    >
      <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">{ids}</span>
      <span className="max-w-[14rem] truncate">{name}</span>
      {c.page ? <span className="shrink-0 text-label-3">p.{c.page}</span> : null}
      {outdated && (
        <span className="shrink-0 font-medium">
          · v{c.version ?? "?"} replaced{replacedBy}
        </span>
      )}
    </button>
  );
}

function parseCitations(raw: unknown): Citation[] {
  if (!raw) return [];
  try {
    const arr = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
