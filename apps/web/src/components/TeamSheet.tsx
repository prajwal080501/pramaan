"use client";

import { useEffect, useState } from "react";
import { EmptyRow, FormError, GroupedSection, Icons, Modal, ModalHeader, Spinner, btnPrimary, button, rowInputClass, useConfirm } from "./ui";
import { api } from "@/lib/matter";
import { ROLES, ROLE_HINT, ROLE_LABEL, initials, personName, type Invitation, type Role, type TeamInfo } from "@/lib/team";
import { useMe } from "./MeProvider";

/** A person's initials in a grey circle. */
export function Avatar({ person, size = "h-7 w-7 text-[12px]" }: { person: { name: string | null; email: string }; size?: string }) {
  return (
    <span
      title={personName(person)}
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#a1a1a6] to-[#86868b] font-semibold text-white ${size}`}
    >
      {initials(person)}
    </span>
  );
}

const selectRole = `${rowInputClass} w-auto flex-none cursor-pointer appearance-none text-right text-brand-600`;

/**
 * Settings → Team. Everyone sees who is in the firm; admins invite people, change roles and
 * remove people. An invite link is shown once after sending, to share on WhatsApp or similar.
 */
export function TeamSheet({ onClose, gmailNotice }: { onClose: () => void; gmailNotice?: { ok: boolean; message: string } | null }) {
  const { me, setMe } = useMe();
  const confirm = useConfirm();
  const [team, setTeam] = useState<TeamInfo | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [firmName, setFirmName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("lawyer");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ email: string; url: string; from?: string | null } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let ignore = false;
    api<TeamInfo>("/team")
      .then((t) => {
        if (ignore) return;
        setTeam(t);
        setFirmName(t.firm.name);
      })
      .catch((e) => !ignore && setError(e.message));
    return () => {
      ignore = true;
    };
  }, [version]);

  const admin = team?.role === "admin";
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

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    await run(async () => {
      const inv = await api<Invitation>("/team/invitations", { method: "POST", body: { email: email.trim(), role } });
      setLink({ email: inv.email, url: inv.inviteUrl!, from: inv.sentFrom });
      setCopied(false);
      setEmail("");
    });
    setBusy(false);
  }

  async function copy(url: string) {
    await navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
  }

  return (
    <Modal onClose={onClose} className="max-w-lg">
      <ModalHeader title="Team" subtitle={team?.firm.name} onClose={onClose} />
      <div className="max-h-[75vh] space-y-5 overflow-y-auto bg-grouped px-4 py-4">
        <FormError message={error} />
        {!team ? (
          <div className="flex justify-center py-10">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          <>
            {admin && (
              <GroupedSection title="Firm">
                <form
                  className="flex min-h-11 items-center gap-3 px-4 py-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (firmName.trim() && firmName.trim() !== team.firm.name) run(() => api("/team", { method: "PATCH", body: { name: firmName.trim() } }));
                  }}
                >
                  <label htmlFor="firm-name" className="w-24 shrink-0 text-[15px] text-label">Name</label>
                  <input id="firm-name" value={firmName} onChange={(e) => setFirmName(e.target.value)} className={rowInputClass} />
                  {firmName.trim() && firmName.trim() !== team.firm.name && (
                    <button type="submit" className={button("ghost", "sm")}>Save</button>
                  )}
                </form>
              </GroupedSection>
            )}

            {admin && (
              <GroupedSection title="Invite" footer={ROLE_HINT[role]}>
                <form onSubmit={invite} className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-1.5">
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="colleague@firm.in"
                    aria-label="Email"
                    className={`${rowInputClass} min-w-[12rem] flex-1 !text-left`}
                  />
                  <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Role" className={selectRole}>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                    ))}
                  </select>
                  <button type="submit" disabled={busy || !email.trim()} className={btnPrimary}>
                    {busy && <Spinner />}
                    Invite
                  </button>
                </form>
                {link && (
                  <div className="flex items-center gap-2 bg-brand-50/60 px-4 py-2.5">
                    <p className="min-w-0 flex-1 text-[13px] text-label-2">
                      Invitation emailed to <span className="text-label">{link.email}</span>
                      {link.from && <> from <span className="text-label">{link.from}</span></>}. You can also share the link; it works once, for 7 days.
                    </p>
                    <button type="button" onClick={() => copy(link.url)} className={button("secondary", "sm")}>
                      {copied ? <Icons.Check className="h-3.5 w-3.5" /> : <Icons.Copy className="h-3.5 w-3.5" />}
                      {copied ? "Copied" : "Copy Link"}
                    </button>
                  </div>
                )}
              </GroupedSection>
            )}

            {admin && me && (me.gmailSender || me.googleAvailable) && (
              <GroupedSection title="Send invitations from" footer="Pramaan can only send email as you. It can't read your mailbox. You can disconnect at any time.">
                {gmailNotice && (
                  <p className={`px-4 py-2.5 text-[13px] ${gmailNotice.ok ? "bg-brand-50/60 text-label" : "bg-sys-red/10 text-sys-red"}`}>{gmailNotice.message}</p>
                )}
                {me.gmailSender ? (
                  <div className="flex min-h-11 items-center gap-3 px-4 py-1.5">
                    <Icons.Mail className="h-4 w-4 shrink-0 text-brand-600" />
                    <p className="min-w-0 flex-1 truncate text-[15px] text-label">{me.gmailSender}</p>
                    <button
                      type="button"
                      className={button("ghost", "sm")}
                      onClick={() =>
                        run(async () => {
                          await api("/auth/google/gmail", { method: "DELETE" });
                          setMe({ ...me, gmailSender: null });
                        })
                      }
                    >
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <div className="flex min-h-11 items-center gap-3 px-4 py-1.5">
                    <Icons.Mail className="h-4 w-4 shrink-0 text-label-2" />
                    <p className="min-w-0 flex-1 text-[15px] text-label-2">Pramaan’s email service</p>
                    <a href={`/api/auth/google/gmail/start?next=${encodeURIComponent(typeof window === "undefined" ? "/dashboard" : window.location.pathname)}`} className={button("secondary", "sm")}>
                      Use my Gmail
                    </a>
                  </div>
                )}
              </GroupedSection>
            )}

            <GroupedSection title={`People · ${team.members.length}`}>
              {team.members.map((m) => (
                <div key={m.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
                  <Avatar person={m} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] text-label">
                      {personName(m)}
                      {m.you && <span className="text-label-2"> (you)</span>}
                    </p>
                    {m.name && <p className="truncate text-[12px] text-label-2">{m.email}</p>}
                  </div>
                  {admin ? (
                    <select
                      value={m.role}
                      aria-label={`Role of ${personName(m)}`}
                      onChange={(e) => run(() => api(`/team/members/${m.id}`, { method: "PATCH", body: { role: e.target.value } }))}
                      className={selectRole}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-[13px] text-label-2">{ROLE_LABEL[m.role]}</span>
                  )}
                  {(admin && !m.you) && (
                    <button
                      type="button"
                      aria-label={`Remove ${personName(m)}`}
                      title="Remove from firm"
                      onClick={async () => {
                        const ok = await confirm({
                          title: `Remove ${personName(m)}?`,
                          message: "What they created stays with the firm. Their open reminders move to you.",
                          confirmLabel: "Remove",
                          destructive: true,
                        });
                        if (ok) run(() => api(`/team/members/${m.id}`, { method: "DELETE" }));
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-label-3 transition-colors hover:bg-sys-red-bg hover:text-sys-red"
                    >
                      <Icons.Close className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </GroupedSection>

            {admin && (
              <GroupedSection title="Pending invitations">
                {team.invitations.length === 0 ? (
                  <EmptyRow>No pending invitations.</EmptyRow>
                ) : (
                  team.invitations.map((i) => (
                    <div key={i.id} className="flex min-h-11 items-center gap-3 px-4 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] text-label">{i.email}</p>
                        <p className={`text-[12px] ${i.expired ? "text-sys-red" : "text-label-2"}`}>
                          {ROLE_LABEL[i.role]} · {i.expired ? "Expired" : `Expires ${new Date(i.expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        className={button("ghost", "sm")}
                        onClick={() =>
                          run(async () => {
                            const r = await api<{ inviteUrl: string; sentFrom: string | null }>(`/team/invitations/${i.id}/resend`, { method: "POST" });
                            setLink({ email: i.email, url: r.inviteUrl, from: r.sentFrom });
                            setCopied(false);
                          })
                        }
                      >
                        Resend
                      </button>
                      <button type="button" className={button("ghost", "sm")} onClick={() => run(() => api(`/team/invitations/${i.id}`, { method: "DELETE" }))}>
                        Withdraw
                      </button>
                    </div>
                  ))
                )}
              </GroupedSection>
            )}

            {!admin && me && (
              <button
                type="button"
                className="w-full rounded-[12px] bg-white px-4 py-3 text-left text-[15px] text-sys-red shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)] hover:bg-sys-red-bg"
                onClick={async () => {
                  const ok = await confirm({
                    title: `Leave ${team.firm.name}?`,
                    message: "You'll lose access to its matters, clients and billing. What you created stays with the firm.",
                    confirmLabel: "Leave",
                    destructive: true,
                  });
                  if (!ok) return;
                  try {
                    await api(`/team/members/${me.id}`, { method: "DELETE" });
                    window.location.replace(new URL("/dashboard", window.location.origin)); // full reload: every page refetches for the new firm
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Could not leave");
                  }
                }}
              >
                Leave Firm
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
