"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { Spinner, button, inputClass } from "./ui";
import { GoogleButton } from "./GoogleButton";
import { ROLE_HINT, ROLE_LABEL, type Me, type Role } from "@/lib/team";

interface InviteInfo {
  firm: { id: string; name: string };
  role: Role;
  email: string;
  hasAccount: boolean;
}

const card = "rounded-[18px] bg-white p-7 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_30px_rgb(0_0_0/0.06)] sm:p-8";

/**
 * /invite/[token]: join a firm. Signed in as the invited address → one button. Signed in as
 * someone else → sign out first. Not signed in → sign in (existing account), Continue with Google,
 * or create a password for the invited address.
 */
export default function InviteView({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let ignore = false;
    fetch(`/api/invitations/${token}`)
      .then(async (r) => {
        const data = await r.json();
        if (ignore) return;
        if (r.ok) setInfo(data);
        else setError(data.error || "This invitation can't be used.");
      })
      .catch(() => !ignore && setError("Something went wrong"));
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => !ignore && setMe(m));
    return () => {
      ignore = true;
    };
  }, [token]);

  async function accept(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch(`/api/invitations/${token}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(me ? {} : { name, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Could not accept the invitation");
      setBusy(false);
      return;
    }
    window.location.replace(new URL("/dashboard", window.location.origin));
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    setMe(null);
  }

  if (error && !info) {
    return (
      <div className={`${card} text-center`}>
        <h1 className="mb-2 text-[22px] font-bold tracking-tight text-label">Invitation unavailable</h1>
        <p className="text-[15px] text-label-2">{error}</p>
        <Link href="/login" className={`${button("secondary")} mt-6`}>Go to sign in</Link>
      </div>
    );
  }
  if (!info || me === undefined) {
    return (
      <div className="flex justify-center py-16 text-label-3">
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  const sameUser = me && me.email.toLowerCase() === info.email.toLowerCase();

  return (
    <div className={card}>
      <h1 className="mb-1 text-center text-[24px] font-bold tracking-tight text-label">Join {info.firm.name}</h1>
      <p className="mb-6 text-center text-[15px] text-label-2">
        as {ROLE_LABEL[info.role]}: {ROLE_HINT[info.role].toLowerCase()}
      </p>
      {error && (
        <div className="mb-4 rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red" role="alert">{error}</div>
      )}

      {me && sameUser && (
        <button onClick={() => accept()} disabled={busy} className={`${button("primary", "lg")} w-full`}>
          {busy && <Spinner className="h-4 w-4" />} Join {info.firm.name}
        </button>
      )}

      {me && !sameUser && (
        <div className="space-y-4 text-center">
          <p className="text-[15px] text-label-2">
            This invitation is for <span className="text-label">{info.email}</span>, but you&apos;re signed in as{" "}
            <span className="text-label">{me.email}</span>.
          </p>
          <button onClick={signOut} className={`${button("secondary", "lg")} w-full`}>Sign out</button>
        </div>
      )}

      {!me && info.hasAccount && (
        <div className="space-y-3">
          <p className="text-center text-[15px] text-label-2">
            You already have an account as <span className="text-label">{info.email}</span>.
          </p>
          <Link href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`} className={`${button("primary", "lg")} w-full`}>
            Sign in to accept
          </Link>
          <GoogleButton next={`/invite/${token}`} invite={token} />
        </div>
      )}

      {!me && !info.hasAccount && (
        <form onSubmit={accept} className="space-y-4">
          <GoogleButton next="/dashboard" invite={token} />
          <div>
            <label className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">Email</label>
            <input value={info.email} readOnly className={`${inputClass} text-label-2`} />
          </div>
          <div>
            <label htmlFor="inv-name" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">Your name</label>
            <input id="inv-name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} autoComplete="name" placeholder="Adv. Priya Sharma" />
          </div>
          <div>
            <label htmlFor="inv-pw" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">Choose a password</label>
            <input
              id="inv-pw"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
              autoComplete="new-password"
              placeholder="At least 8 characters"
            />
          </div>
          <button type="submit" disabled={busy} className={`${button("primary", "lg")} w-full`}>
            {busy && <Spinner className="h-4 w-4" />} Create Account and Join
          </button>
        </form>
      )}
    </div>
  );
}
