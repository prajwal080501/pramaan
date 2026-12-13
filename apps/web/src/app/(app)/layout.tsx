"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ConfirmProvider, Icons, button } from "@/components/ui";
import { RemindersBell, SettingsSheet, type Me } from "@/components/Toolbar";
import { NewMenu, QuickCreateProvider, SectionSwitcher } from "@/components/QuickCreate";
import { MeProvider } from "@/components/MeProvider";
import { NoFirm } from "@/components/NoFirm";
import { CaptureButton, CaptureProvider } from "@/components/diary/QuickCapture";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<Me | null>(null);
  // Back from connecting Gmail (?gmail=connected or ?gmail_error=…): reopen Settings → Team with the result.
  const [gmailReturn] = useState(() => {
    if (typeof window === "undefined") return null;
    const q = new URLSearchParams(window.location.search);
    if (q.get("gmail") === "connected") return { ok: true, message: "Gmail connected. Invitations now go out from your address." };
    const err = q.get("gmail_error");
    return err ? { ok: false, message: err } : null;
  });
  const [showSettings, setShowSettings] = useState(!!gmailReturn);

  useEffect(() => {
    if (!gmailReturn) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("gmail");
    url.searchParams.delete("gmail_error");
    window.history.replaceState(null, "", url);
  }, [gmailReturn]);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then(setUser);
  }, []);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  const display = user?.name || user?.email || "";

  return (
    <MeProvider me={user} setMe={setUser}>
    <ConfirmProvider>
      <QuickCreateProvider>
      <CaptureProvider>
        <div className="min-h-screen bg-canvas">
          <nav className="material sticky top-0 z-40 border-b border-separator">
            <div className="mx-auto flex h-13 max-w-7xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
              <div className="flex min-w-0 items-center gap-2 sm:gap-4">
                <Link href="/dashboard" className="hidden shrink-0 items-center gap-2 text-[15px] font-semibold text-label sm:flex">
                  <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-gradient-to-b from-[#2e8fff] to-brand-600 text-white shadow-[0_1px_3px_rgb(0_113_227/0.35)]">
                    <Icons.Logo className="h-4 w-4" />
                  </span>
                  <span className="hidden sm:inline">Pramaan</span>
                </Link>
                {user?.firm && <SectionSwitcher />}
              </div>
              <div className="flex shrink-0 items-center sm:gap-1">
                {user?.firm && <CaptureButton />}
                {user?.firm && <NewMenu />}
                {user?.firm && <RemindersBell />}
                {user && (
                  <button
                    onClick={() => setShowSettings(true)}
                    className="flex items-center gap-2 rounded-full py-0.5 pl-0.5 pr-2 animate-fade-in transition-colors hover:bg-black/[0.04]"
                    title="Settings"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-[#a1a1a6] to-[#86868b] text-[13px] font-semibold text-white">
                      {display.charAt(0).toUpperCase()}
                    </span>
                    <span className="hidden flex-col items-start leading-tight sm:flex">
                      <span className="text-[13px] text-label-2">{display}</span>
                      {user.firm && <span className="max-w-[12rem] truncate text-[11px] text-label-3">{user.firm.name}</span>}
                    </span>
                  </button>
                )}
                <button onClick={handleLogout} className={`${button("ghost", "sm")} max-sm:hidden`} title="Log out">
                  <Icons.Logout className="h-4 w-4" />
                  <span className="hidden sm:inline">Log out</span>
                </button>
              </div>
            </div>
          </nav>
          <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
            {user && !user.firm ? <NoFirm onCreated={setUser} /> : children}
          </main>
          {showSettings && user && (
            <SettingsSheet
              me={user}
              gmailNotice={gmailReturn}
              onClose={() => setShowSettings(false)}
              onSaved={(me) => {
                setUser(me);
                setShowSettings(false);
              }}
            />
          )}
        </div>
      </CaptureProvider>
      </QuickCreateProvider>
    </ConfirmProvider>
    </MeProvider>
  );
}
