"use client";

import { useEffect, useState } from "react";
import { EmptyRow, FormError, GroupedSection, Icons, Modal, ModalHeader, Spinner, Toggle, button, useConfirm } from "./ui";
import { api } from "@/lib/matter";
import { personName } from "@/lib/team";
import { AssistantArt } from "./AssistantArt";

/*
 * Settings → AI assistants (MCP). Admins turn assistants on for the firm (off by default, since
 * passages an assistant reads leave Pramaan), and separately let them make changes (add clients,
 * open matters, draft invoices). Drafts of letters and emails only need assistants on. People connect Claude by signing in (OAuth) or with
 * a token for Claude Code, see and disconnect their connections, and see what was read. Admins
 * see and can disconnect everyone's, and see the whole firm's activity.
 */

type Person = { id: string; name: string | null; email: string };
type Connection = {
  id: string;
  label: string;
  kind: "oauth" | "token";
  clientHost: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  mine: boolean;
  /** False for connections made before assistants could save drafts: reconnect to allow it. */
  canWrite: boolean;
  user: Person;
};
type Activity = {
  id: string;
  at: string;
  tool: string;
  user: Person;
  assistant: string | null;
  matter: { id: string; name: string | null } | null;
  documents: { id: string; name: string | null; pages: number[] }[];
};
type Info = { firm: { name: string; enabled: boolean; actions: boolean }; canManage: boolean; connections: Connection[]; activity: Activity[] };

const TOOL_LABEL: Record<string, string> = {
  list_matters: "Listed matters",
  get_matter: "Opened a matter",
  search_documents: "Searched documents",
  read_page: "Read a page",
  list_of_dates: "Read the list of dates",
  diary: "Read the diary",
  list_clients: "Listed clients",
  list_drafts: "Listed drafts",
  get_draft: "Opened a draft",
  create_draft: "Saved a draft",
  update_draft: "Revised a draft",
  add_client: "Added a client",
  create_matter: "Opened a matter",
  create_invoice: "Drafted an invoice",
};

/** Guided steps that appear in Claude (prompts). */
const PROMPTS: [string, string][] = [
  ["Draft an email", "draft_email"],
  ["Draft a letter or notice", "draft_letter"],
  ["Add a client", "new_client"],
  ["Open a matter", "new_matter"],
  ["Draft an invoice", "new_invoice"],
];

const when = (iso: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const day = (iso: string) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
const pages = (p: number[]) => (p.length ? ` p. ${p.join(", ")}` : "");

export function AssistantsSheet({ onClose }: { onClose: () => void }) {
  const confirm = useConfirm();
  const [info, setInfo] = useState<Info | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [command, setCommand] = useState<{ text: string; days: number } | null>(null);
  const [copied, setCopied] = useState<"url" | "command" | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [mcpUrl] = useState(() => new URL("/api/mcp", window.location.origin).toString());

  useEffect(() => {
    let ignore = false;
    api<Info>("/assistants")
      .then((d) => !ignore && setInfo(d))
      .catch((e) => !ignore && setError(e.message));
    return () => {
      ignore = true;
    };
  }, [version]);

  const reload = () => setVersion((v) => v + 1);

  async function run(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  }

  async function setEnabled(enabled: boolean) {
    if (!enabled) {
      const ok = await confirm({
        title: "Turn off AI assistants?",
        message: "Every assistant connected in this firm is disconnected now. What they already read stays with them.",
        confirmLabel: "Turn Off",
        destructive: true,
      });
      if (!ok) return;
    }
    await run(() => api("/assistants/settings", { method: "PUT", body: { enabled } }));
    if (!enabled) setCommand(null);
  }

  async function setActions(actions: boolean) {
    if (actions) {
      const ok = await confirm({
        title: "Let assistants make changes?",
        message: "Connected assistants can then add clients, open matters and draft invoices, as the person who connected them. They can't delete anything, issue invoices or send email.",
        confirmLabel: "Allow",
      });
      if (!ok) return;
    }
    await run(() => api("/assistants/settings", { method: "PUT", body: { actions } }));
  }

  async function createToken() {
    setBusy(true);
    await run(async () => {
      const { token, expiresInDays } = await api<{ token: string; expiresInDays: number }>("/assistants/tokens", { method: "POST" });
      setCommand({ text: `claude mcp add --transport http pramaan ${mcpUrl} --header "Authorization: Bearer ${token}"`, days: expiresInDays });
      setCopied(null);
    });
    setBusy(false);
  }

  async function copy(what: "url" | "command", text: string) {
    await navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(what);
  }

  async function disconnect(c: Connection) {
    const ok = await confirm({
      title: `Disconnect ${c.label}?`,
      message: c.mine ? "It stops working at once." : `${personName(c.user)}'s assistant stops working at once.`,
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (ok) await run(() => api(`/assistants/connections/${c.id}`, { method: "DELETE" }));
  }

  async function disconnectAll(everyone: boolean) {
    const ok = await confirm({
      title: everyone ? "Disconnect everyone's assistants?" : "Disconnect all your assistants?",
      message: "They stop working at once. People can connect again.",
      confirmLabel: "Disconnect All",
      destructive: true,
    });
    if (ok) await run(() => api("/assistants/connections/disconnect-all", { method: "POST", body: { everyone } }));
  }

  const mine = info?.connections.filter((c) => c.mine) ?? [];
  const others = info?.connections.filter((c) => !c.mine) ?? [];
  const activity = showAll ? (info?.activity ?? []) : (info?.activity ?? []).slice(0, 15);

  const connectionRow = (c: Connection) => (
    <div key={c.id} className="flex min-h-11 items-center gap-3 px-4 py-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] text-label">
          {c.label}
          {!c.mine && <span className="text-label-2"> · {personName(c.user)}</span>}
        </span>
        <span className="block truncate text-[12px] text-label-2">
          {c.kind === "token" ? `Token · ends ${day(c.expiresAt!)}` : `Signed in${c.clientHost ? ` · ${c.clientHost}` : ""}`}
          {" · "}
          {c.lastUsedAt ? `last used ${when(c.lastUsedAt)}` : "not used yet"}
        </span>
        {!c.canWrite && c.mine && <span className="block text-[12px] text-[#b25000]">Read only: reconnect to let it save drafts</span>}
      </span>
      <button type="button" onClick={() => disconnect(c)} className={button("destructive", "sm")}>
        Disconnect
      </button>
    </div>
  );

  return (
    <Modal onClose={onClose} className="max-w-lg">
      <ModalHeader title="AI Assistants" subtitle={info?.firm.name} onClose={onClose} />
      <div className="max-h-[75vh] space-y-5 overflow-y-auto bg-grouped px-4 py-4">
        <FormError message={error} />
        {!info ? (
          <div className="flex justify-center py-10">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          <>
            <div className="rounded-[12px] bg-white px-4 pb-4 pt-5 text-center">
              <AssistantArt
                state={!info.firm.enabled ? "off" : mine.length ? "connected" : "on"}
                assistant={!mine[0] ? "Claude" : mine[0].kind === "token" ? "Claude Code" : mine[0].label}
              />
              <p className="mt-3 text-[13px] text-label-2">
                {!info.firm.enabled
                  ? "Off for this firm. Nothing is shared with assistants."
                  : mine.length
                    ? `${mine.length === 1 ? "Connected" : `${mine.length} connections`}: working with what you can see.`
                    : "Ready to connect. Assistants work with what you can see, as you."}
              </p>
            </div>
            <GroupedSection
              footer={
                "Assistants such as Claude can list matters, search documents, read pages and the diary, and save drafts to your Drafts, as the person who connects them. They never send email. " +
                "Passages they read are sent to the assistant and stay there, even if the document is later deleted here."
              }
            >
              {info.canManage ? (
                <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-1.5">
                  <span className="text-[15px] text-label">Allow AI assistants</span>
                  <Toggle checked={info.firm.enabled} onChange={setEnabled} label="Allow AI assistants" />
                </div>
              ) : (
                <EmptyRow>{info.firm.enabled ? "Your firm allows AI assistants." : "Your firm's admin hasn't turned on AI assistants."}</EmptyRow>
              )}
              {info.firm.enabled &&
                (info.canManage ? (
                  <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-2">
                    <span className="min-w-0">
                      <span className="block text-[15px] text-label">Let assistants make changes</span>
                      <span className="block text-[12px] leading-snug text-label-2">Add clients, open matters, draft invoices. Never delete, issue or send.</span>
                    </span>
                    <Toggle checked={info.firm.actions} onChange={setActions} label="Let assistants make changes" />
                  </div>
                ) : (
                  <EmptyRow>{info.firm.actions ? "Assistants may add clients, open matters and draft invoices." : "Assistants can't add clients, matters or invoices here."}</EmptyRow>
                ))}
            </GroupedSection>

            {info.firm.enabled && (
              <GroupedSection
                title="In Claude"
                footer="Pick one from the + menu in Claude (or type /mcp__pramaan__ in Claude Code). Claude asks for what it needs one step at a time and confirms before saving. Drafts land in Pramaan → Drafts with an AI tag."
              >
                <div className="flex flex-wrap gap-1.5 px-4 py-3">
                  {PROMPTS.filter(([, name]) => info.firm.actions || name.startsWith("draft_")).map(([label, name]) => (
                    <span key={name} title={`/mcp__pramaan__${name}`} className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#f1ecff] to-[#f8eeff] px-2.5 py-1 text-[13px] text-[#5b3fc4]">
                      <Icons.Sparkles className="h-3 w-3" />
                      {label}
                    </span>
                  ))}
                </div>
              </GroupedSection>
            )}

            {info.firm.enabled && (
              <GroupedSection
                title="Connect"
                footer={
                  command
                    ? `Run this in a terminal. The token works for ${command.days} days and is shown only once. Anyone with it can read your matters as you: keep it private.`
                    : "In Claude, add a custom connector with this address; it asks you to sign in here. Claude Code can sign in the same way, or use a token."
                }
              >
                <div className="flex min-h-11 items-center gap-3 px-4 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-label">{mcpUrl}</span>
                  <button type="button" onClick={() => copy("url", mcpUrl)} className={button("ghost", "sm")}>
                    {copied === "url" ? "Copied" : "Copy"}
                  </button>
                </div>
                {command ? (
                  <div className="space-y-2 px-4 py-3">
                    <textarea
                      readOnly
                      value={command.text}
                      rows={4}
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full resize-none rounded-[8px] bg-fill-2 p-2.5 font-mono text-[12px] leading-snug text-label"
                      aria-label="Command to connect Claude Code"
                    />
                    <button type="button" onClick={() => copy("command", command.text)} className="text-[15px] text-brand-600 hover:text-brand-800">
                      {copied === "command" ? "Copied" : "Copy command"}
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={createToken} disabled={busy} className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-[15px] text-brand-600 hover:bg-black/[0.03] disabled:opacity-50">
                    {busy && <Spinner />}
                    Create a token for Claude Code…
                  </button>
                )}
              </GroupedSection>
            )}

            <GroupedSection
              title="Your connections"
              action={mine.length > 1 ? <button type="button" onClick={() => disconnectAll(false)} className={button("destructive", "sm")}>Disconnect All</button> : undefined}
            >
              {mine.length ? mine.map(connectionRow) : <EmptyRow>No assistants connected.</EmptyRow>}
            </GroupedSection>

            {info.canManage && others.length > 0 && (
              <GroupedSection
                title="Everyone else in the firm"
                action={<button type="button" onClick={() => disconnectAll(true)} className={button("destructive", "sm")}>Disconnect Everyone</button>}
              >
                {others.map(connectionRow)}
              </GroupedSection>
            )}

            <GroupedSection
              title={info.canManage ? "What assistants read (whole firm)" : "What your assistants read"}
              footer="Document names and pages only. The text itself isn't kept here."
            >
              {activity.length === 0 ? (
                <EmptyRow>Nothing yet.</EmptyRow>
              ) : (
                <>
                  {activity.map((a) => (
                    <div key={a.id} className="px-4 py-2">
                      <p className="text-[14px] text-label">
                        {TOOL_LABEL[a.tool] ?? a.tool}
                        {a.matter && <span className="text-label-2"> · {a.matter.name ?? "a matter you can't see"}</span>}
                      </p>
                      {a.documents.length > 0 && (
                        <p className="flex items-start gap-1.5 text-[12px] text-label-2">
                          <Icons.File className="mt-0.5 h-3 w-3 shrink-0" />
                          <span>{a.documents.map((d) => `${d.name ?? "Deleted document"}${pages(d.pages)}`).join("; ")}</span>
                        </p>
                      )}
                      <p className="text-[12px] text-label-3">
                        {when(a.at)}
                        {info.canManage && ` · ${personName(a.user)}`}
                        {a.assistant && ` · ${a.assistant}`}
                      </p>
                    </div>
                  ))}
                  {!showAll && info.activity.length > 15 && (
                    <button type="button" onClick={() => setShowAll(true)} className="flex min-h-11 w-full items-center px-4 text-[15px] text-brand-600 hover:bg-black/[0.03]">
                      Show {info.activity.length - 15} more
                    </button>
                  )}
                </>
              )}
            </GroupedSection>
          </>
        )}
      </div>
    </Modal>
  );
}
