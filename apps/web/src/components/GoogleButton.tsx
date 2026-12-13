"use client";

import { useEffect, useState } from "react";

/**
 * "Continue with Google", shown only when the server has Google sign-in configured
 * (GET /api/auth/providers). `next` is where to land after signing in; `invite` joins that firm.
 */
export function GoogleButton({ next = "/dashboard", invite, divider = "below" }: { next?: string; invite?: string; divider?: "above" | "below" | "none" }) {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let ignore = false;
    fetch("/api/auth/providers")
      .then((r) => (r.ok ? r.json() : { google: false }))
      .then((p: { google?: boolean }) => !ignore && setEnabled(!!p.google))
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  if (!enabled) return null;
  const qs = new URLSearchParams({ next, ...(invite ? { invite } : {}) });
  const or = (
    <div className="flex items-center gap-3 text-[13px] text-label-3">
      <span className="h-px flex-1 bg-separator" /> or <span className="h-px flex-1 bg-separator" />
    </div>
  );
  return (
    <div className="space-y-4">
      {divider === "above" && or}
      <a
        href={`/api/auth/google/start?${qs}`}
        className="flex h-11 w-full items-center justify-center gap-2.5 rounded-full bg-white text-[17px] font-medium text-label shadow-[0_0_0_1px_rgb(0_0_0/0.14)] transition-colors hover:bg-black/[0.03]"
      >
        <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden="true">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        Continue with Google
      </a>
      {divider === "below" && or}
    </div>
  );
}
