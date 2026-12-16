"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FormError, GroupedSection, Icons, Modal, ModalHeader, SheetFooter, Spinner, Toggle, btnPrimary, btnSecondary, rowInputClass, usePresence } from "./ui";
import { KIND_LABEL, api, formatDue, isOverdue, type UpcomingReminder } from "@/lib/matter";
import { ROLE_LABEL, type Me } from "@/lib/team";
import { TeamSheet } from "./TeamSheet";
import { VOICE_LANGS, setVoiceLang, useSpeechSupported, useVoiceLang } from "./diary/VoiceButton";

export type { Me };

/* ---------- Bell: overdue badge + popover of what is coming up ---------- */

export function RemindersBell() {
  const pathname = usePathname();
  const [data, setData] = useState<{ reminders: UpcomingReminder[]; overdue: number } | null>(null);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Refresh on navigation and every minute, so the badge follows the clock and edits.
  useEffect(() => {
    let ignore = false;
    const load = () =>
      api<{ reminders: UpcomingReminder[]; overdue: number }>("/reminders/upcoming?days=14")
        .then((d) => !ignore && setData(d))
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      ignore = true;
      clearInterval(t);
    };
  }, [pathname, open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pop = usePresence(open);
  const overdue = data?.overdue ?? 0;
  const list = data?.reminders ?? [];

  return (
    <div ref={root} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={overdue ? `Reminders, ${overdue} overdue` : "Reminders"}
        title="Reminders"
        className="relative flex h-8 w-8 items-center justify-center rounded-full text-label-2 transition-colors hover:bg-black/[0.05] hover:text-label"
      >
        <Icons.Bell className="h-[19px] w-[19px]" />
        {overdue > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ff3b30] px-1 text-[10px] font-semibold text-white ring-2 ring-white">
            {overdue > 9 ? "9+" : overdue}
          </span>
        )}
      </button>
      {pop.mounted && (
        <div
          data-closing={pop.closing || undefined}
          className="mac-popover absolute right-0 top-10 z-50 w-[min(22rem,calc(100vw-2rem))] origin-top-right overflow-hidden rounded-[14px] bg-white/95 shadow-[0_12px_40px_rgb(0_0_0/0.16),0_0_0_0.5px_rgb(0_0_0/0.08)] backdrop-blur-xl">
          <div className="border-b border-separator px-4 py-3">
            <p className="text-[15px] font-semibold text-label">Reminders</p>
            <p className="text-[12px] text-label-2">Overdue and the next 14 days</p>
          </div>
          <div className="max-h-[22rem] overflow-y-auto [&>*+*]:border-t [&>*+*]:border-separator">
            {list.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-label-2">Nothing due. Add reminders from a space&apos;s Reminders tab.</p>
            ) : (
              list.map((r) => {
                const late = isOverdue(r);
                return (
                  <Link
                    key={r.id}
                    href={`/space/${r.space.id}?tab=reminders`}
                    onClick={() => setOpen(false)}
                    className="block px-4 py-2.5 transition-colors hover:bg-black/[0.03]"
                  >
                    <p className="truncate text-[14px] text-label">{r.title}</p>
                    <p className="truncate text-[12px] text-label-2">
                      <span className={late ? "font-medium text-sys-red" : ""}>
                        {late ? "Overdue · " : ""}
                        {formatDue(r.dueAt, r.allDay)}
                      </span>{" "}
                      · {KIND_LABEL[r.kind]} · {r.space.name}
                    </p>
                  </Link>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Settings sheet: time zone and email reminders ---------- */

/**
 * Connect an AI assistant (Claude Code, Claude Desktop) to Pramaan's MCP server as this user.
 * The token is shown once; the server only reads, and sees what the user sees.
 */
function AssistantSection() {
  const [command, setCommand] = useState<{ text: string; days: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    setBusy(true);
    setError("");
    try {
      const { token, expiresInDays } = await api<{ token: string; expiresInDays: number }>("/auth/mcp-token", { method: "POST" });
      const url = new URL("/api/mcp", window.location.origin).toString();
      setCommand({ text: `claude mcp add --transport http pramaan ${url} --header "Authorization: Bearer ${token}"`, days: expiresInDays });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a token");
    } finally {
      setBusy(false);
    }
  }

  return (
    <GroupedSection
      title="AI assistant"
      footer={
        command
          ? `Run this in a terminal to add Pramaan to Claude Code. It works for ${command.days} days and is shown only once. Anyone with it can read your matters as you, so keep it private.`
          : "Lets Claude list your matters, search their documents and read your diary, as you and read-only. Passages it reads are sent to the assistant."
      }
    >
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
          <button
            type="button"
            onClick={() => navigator.clipboard.writeText(command.text).then(() => setCopied(true))}
            className="text-[15px] text-brand-600 hover:text-brand-800"
          >
            {copied ? "Copied" : "Copy command"}
          </button>
        </div>
      ) : (
        <button type="button" onClick={create} disabled={busy} className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-[15px] text-brand-600 hover:bg-black/[0.03] disabled:opacity-50">
          {busy && <Spinner />}
          Connect Claude…
        </button>
      )}
      {error && <p className="px-4 pb-3 text-[13px] text-sys-red">{error}</p>}
    </GroupedSection>
  );
}

/** Aliases (Asia/Calcutta and Asia/Kolkata) resolve to one name. */
function canonical(zone: string): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
}

function zones(current: string): string[] {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return all.includes(current) ? all : [current, ...all];
}

export function SettingsSheet({
  me,
  onClose,
  onSaved,
  gmailNotice,
}: {
  me: Me;
  onClose: () => void;
  onSaved: (me: Me) => void;
  /** Result of connecting Gmail; opens straight on the Team sheet. */
  gmailNotice?: { ok: boolean; message: string } | null;
}) {
  const [showTeam, setShowTeam] = useState(!!gmailNotice);
  const [timezone, setTimezone] = useState(me.timezone);
  const [emailReminders, setEmailReminders] = useState(me.emailReminders);
  const [morningBrief, setMorningBrief] = useState(me.morningBrief);
  const savedLang = useVoiceLang();
  const [voiceLang, setLang] = useState(savedLang);
  const speech = useSpeechSupported();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [browserZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const saved = await api<Me>("/auth/me", { method: "PATCH", body: { timezone, emailReminders, morningBrief } });
      setVoiceLang(voiceLang);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  }

  async function switchFirm(firmId: string) {
    try {
      await api<Me>("/auth/switch-firm", { method: "POST", body: { firmId } });
      window.location.replace(new URL("/dashboard", window.location.origin)); // full reload: every page refetches for the new firm
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch");
    }
  }

  if (showTeam) return <TeamSheet gmailNotice={gmailNotice} onClose={() => setShowTeam(false)} />;

  return (
    <Modal onClose={onClose} className="max-w-md">
      <ModalHeader title="Settings" subtitle={me.email} onClose={onClose} />
      <form onSubmit={save}>
        <div className="space-y-5 bg-grouped px-4 py-4">
          <FormError message={error} />
          {me.firm && (
            <GroupedSection title="Firm">
              <button type="button" onClick={() => setShowTeam(true)} className="flex min-h-11 w-full items-center gap-3 px-4 py-1.5 text-left hover:bg-black/[0.03]">
                <Icons.Users className="h-[18px] w-[18px] text-brand-600" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] text-label">{me.firm.name}</span>
                  <span className="block text-[12px] text-label-2">{me.role ? ROLE_LABEL[me.role] : ""} · Team and invitations</span>
                </span>
                <Icons.ChevronRight className="h-4 w-4 text-label-3" />
              </button>
              {me.firms.length > 1 && (
                <label className="flex min-h-11 items-center gap-4 px-4 py-1.5">
                  <span className="w-24 shrink-0 text-[15px] text-label">Working in</span>
                  <select value={me.firm.id} onChange={(e) => switchFirm(e.target.value)} className={`${rowInputClass} cursor-pointer appearance-none text-brand-600 [text-align-last:right]`}>
                    {me.firms.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </GroupedSection>
          )}
          <GroupedSection title="Reminders" footer={`Emails go to ${me.email}. They contain the reminder and matter name, never document text.`}>
            <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-1.5">
              <span className="text-[15px] text-label">Email reminders</span>
              <Toggle checked={emailReminders} onChange={setEmailReminders} label="Email reminders" />
            </div>
            <label className="flex min-h-11 items-center gap-4 px-4 py-1.5">
              <span className="w-24 shrink-0 text-[15px] text-label">Time zone</span>
              <select value={timezone} onChange={(e) => setTimezone(e.target.value)} className={`${rowInputClass} cursor-pointer appearance-none text-brand-600 [text-align-last:right]`}>
                {zones(me.timezone).map((z) => (
                  <option key={z} value={z}>
                    {z.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
          </GroupedSection>
          {browserZone && canonical(browserZone) !== canonical(timezone) && (
            <button type="button" onClick={() => setTimezone(browserZone)} className="mt-2 px-4 text-[13px] text-brand-600 hover:text-brand-800">
              Use this device&apos;s time zone ({browserZone.replaceAll("_", " ")})
            </button>
          )}
          <GroupedSection
            title="Diary"
            footer={`The brief lists your hearings and what is due, at 7:00 AM your time. ${speech ? "Dictation uses this browser's speech recognition, on the device where it can." : "This browser has no speech recognition; dictation works in Chrome, Edge and Safari."}`}
          >
            <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-1.5">
              <span className="text-[15px] text-label">Morning brief by email</span>
              <Toggle checked={morningBrief} onChange={setMorningBrief} label="Morning brief by email" />
            </div>
            {speech && (
              <label className="flex min-h-11 items-center gap-4 px-4 py-1.5">
                <span className="w-32 shrink-0 text-[15px] text-label">Dictation</span>
                <select value={voiceLang} onChange={(e) => setLang(e.target.value)} className={`${rowInputClass} cursor-pointer appearance-none text-brand-600 [text-align-last:right]`}>
                  {VOICE_LANGS.map((l) => (
                    <option key={l.value} value={l.value}>{l.label}</option>
                  ))}
                </select>
              </label>
            )}
          </GroupedSection>
          <AssistantSection />
          <GroupedSection>
            <button
              type="button"
              onClick={async () => {
                await fetch("/api/auth/logout", { method: "POST" });
                window.location.replace(new URL("/login", window.location.origin));
              }}
              className="flex min-h-11 w-full items-center px-4 text-left text-[15px] text-sys-red hover:bg-black/[0.03]"
            >
              Log Out
            </button>
          </GroupedSection>
        </div>
        <SheetFooter>
          <button type="button" onClick={onClose} className={btnSecondary}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving && <Spinner />}
            Save
          </button>
        </SheetFooter>
      </form>
    </Modal>
  );
}
