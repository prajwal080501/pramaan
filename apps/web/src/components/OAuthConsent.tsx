"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Icons } from "./icons";
import { Spinner, button } from "./ui";
import { AssistantArt } from "./AssistantArt";

/*
 * The consent step of an AI assistant's OAuth sign-in (MCP). The API validates the request and
 * says who is asking and where the browser will be sent; the person picks a firm and allows or
 * denies, and the browser goes back to the assistant with a code (or an error).
 *
 * The redirect host is always shown (the MCP spec requires it), with a warning when the code goes
 * to a program on this computer. Nothing is sent anywhere until a button is pressed.
 */

type Info = {
  client: { id: string; name: string; uri: string | null; verifiedHost: string | null };
  redirect: { host: string; loopback: boolean };
  scope: string;
  firms: { id: string; name: string; enabled: boolean }[];
  firmId: string;
};
type Load = { status: "loading" } | { status: "ready"; info: Info } | { status: "error"; message: string; redirectTo?: string };

const noSubscribe = () => () => {};

export default function OAuthConsent() {
  // Read after hydration, so server and client render the same first frame.
  const query = useSyncExternalStore(noSubscribe, () => window.location.search, () => "");
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [firmId, setFirmId] = useState("");
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!query) return;
    let ignore = false;
    fetch(`/api/oauth/authorize${query}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (ignore) return;
        if (r.ok) {
          setLoad({ status: "ready", info: data });
          setFirmId(data.firmId);
        } else setLoad({ status: "error", message: data.error ?? "This request can't be completed.", redirectTo: data.redirectTo });
      })
      .catch(() => !ignore && setLoad({ status: "error", message: "Couldn't reach Pramaan. Try again." }));
    return () => {
      ignore = true;
    };
  }, [query]);

  async function decide(decision: "allow" | "deny") {
    setBusy(decision);
    setError("");
    const request = Object.fromEntries(new URLSearchParams(query));
    const r = await fetch("/api/oauth/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request, decision, firmId }),
    }).catch(() => null);
    const data = r ? await r.json().catch(() => ({})) : {};
    if (r?.ok && data.redirectTo) {
      window.location.assign(data.redirectTo);
      return;
    }
    setError(data.error ?? "Something went wrong. Try again.");
    setBusy(null);
  }

  const card = "rounded-[18px] bg-white p-7 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_30px_rgb(0_0_0/0.06)]";

  if (load.status === "loading") {
    return (
      <div className={`${card} flex justify-center py-12 text-label-3`}>
        <Spinner className="h-5 w-5" />
      </div>
    );
  }

  if (load.status === "error") {
    return (
      <div className={card}>
        <h1 className="mb-2 text-[20px] font-bold tracking-tight text-label">Can&apos;t connect this assistant</h1>
        <p className="text-[15px] text-label-2">{load.message}</p>
        {load.redirectTo && (
          <a href={load.redirectTo} className={`${button("secondary")} mt-6 w-full`}>
            Return to the assistant
          </a>
        )}
      </div>
    );
  }

  const { info } = load;
  const firm = info.firms.find((f) => f.id === firmId);
  const enabledFirms = info.firms.filter((f) => f.enabled);

  return (
    <div className={card}>
      <AssistantArt state={firm?.enabled ? "on" : "off"} assistant={info.client.name} className="mb-5" />
      <h1 className="text-[22px] font-bold leading-tight tracking-tight text-label">
        Allow <span className="text-brand-600">{info.client.name}</span> to read your matters?
      </h1>
      <p className="mt-1.5 text-[13px] text-label-2">
        {info.client.verifiedHost ? (
          <>Published by <span className="font-medium text-label">{info.client.verifiedHost}</span>.</>
        ) : (
          <>This assistant registered itself; Pramaan can&apos;t confirm who made it.</>
        )}{" "}
        After you answer, you&apos;ll be sent to <span className="font-mono font-medium text-label">{info.redirect.host}</span>.
      </p>

      {info.redirect.loopback && (
        <p className="mt-3 rounded-[10px] bg-sys-orange-bg px-3 py-2.5 text-[13px] leading-snug text-sys-orange" role="note">
          The access goes to a program on this computer. Continue only if you just started connecting an assistant here (for example in Claude Code).
        </p>
      )}

      <ul className="mt-5 space-y-2.5 text-[14px] leading-snug text-label">
        <li className="flex gap-2.5">
          <Icons.Check className="mt-0.5 h-4 w-4 shrink-0 text-sys-green" strokeWidth={2.6} />
          List the matters you can see, search their documents and read pages, and read your diary.
        </li>
        {info.scope.split(" ").includes("matters:write") ? (
          <>
            <li className="flex gap-2.5">
              <Icons.Check className="mt-0.5 h-4 w-4 shrink-0 text-sys-green" strokeWidth={2.6} />
              Save letters and emails it writes to your Drafts, and, if your firm allows it, add clients, open matters and draft invoices.
            </li>
            <li className="flex gap-2.5">
              <Icons.Lock className="mt-0.5 h-4 w-4 shrink-0 text-label-2" />
              It can&apos;t send email, issue invoices or delete anything: you do that in Pramaan.
            </li>
          </>
        ) : (
          <li className="flex gap-2.5">
            <Icons.Lock className="mt-0.5 h-4 w-4 shrink-0 text-label-2" />
            Read-only: it can&apos;t change, send or delete anything.
          </li>
        )}
        <li className="flex gap-2.5">
          <Icons.Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-label-2" />
          Passages it reads are sent to {info.client.name} and stay there, even if you later delete the document in Pramaan. Your firm can see what was read.
        </li>
      </ul>

      {info.firms.length > 1 ? (
        <label className="mt-5 block">
          <span className="mb-1.5 block text-[13px] text-label-2">Firm</span>
          <select
            value={firmId}
            onChange={(e) => setFirmId(e.target.value)}
            className="h-11 w-full cursor-pointer rounded-[10px] bg-fill-2 px-3 text-[15px] text-label"
          >
            {info.firms.map((f) => (
              <option key={f.id} value={f.id} disabled={!f.enabled}>
                {f.name}
                {f.enabled ? "" : " (assistants off)"}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {firm && !firm.enabled && (
        <p className="mt-4 rounded-[10px] bg-fill-2 px-3 py-2.5 text-[13px] text-label-2">
          {firm.name} hasn&apos;t turned on AI assistants. An admin can, in Settings → AI assistants.
          {enabledFirms.length > 0 && " Or choose another firm."}
        </p>
      )}

      {error && (
        <p className="mt-4 rounded-[10px] bg-sys-red-bg px-3 py-2.5 text-[13px] text-sys-red" role="alert">
          {error}
        </p>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3">
        <button type="button" onClick={() => decide("deny")} disabled={!!busy} className={`${button("secondary", "lg")} w-full`}>
          {busy === "deny" && <Spinner />}
          Deny
        </button>
        <button type="button" onClick={() => decide("allow")} disabled={!!busy || !firm?.enabled} className={`${button("primary", "lg")} w-full`}>
          {busy === "allow" && <Spinner />}
          Allow
        </button>
      </div>
    </div>
  );
}
