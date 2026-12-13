"use client";

import { useState, useSyncExternalStore } from "react";

const noSubscribe = () => () => {};
import { useRouter } from "next/navigation";
import Link from "next/link";
import { button, inputClass, Spinner } from "@/components/ui";
import { GoogleButton } from "@/components/GoogleButton";

/** Where to go after signing in: a same-site path from ?next=, else the dashboard. */
function nextPath() {
  const next = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  // Errors from Google sign-in come back as ?error=; read after hydration so server and client agree.
  const urlError = useSyncExternalStore(
    noSubscribe,
    () => new URLSearchParams(window.location.search).get("error") ?? "",
    () => ""
  );
  const shownError = error || urlError;
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Login failed");
        return;
      }

      router.push(nextPath());
    } catch {
      setError("Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-[18px] bg-white p-7 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_30px_rgb(0_0_0/0.06)] sm:p-8">
      <h1 className="mb-1 text-center text-[28px] font-bold tracking-tight text-label">Welcome back</h1>
      <p className="mb-7 text-center text-[15px] text-label-2">Sign in to your account</p>

      <div className="mb-5">
        <GoogleButton />
      </div>

      {shownError && (
        <div className="mb-4 animate-slide-up rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red" role="alert">{shownError}</div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="email" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
            Email
          </label>
          <input
            id="email"
            autoFocus
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className={inputClass}
            placeholder="you@example.com"
            autoComplete="email"
          />
        </div>

        <div>
          <label htmlFor="password" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
            Password
          </label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className={inputClass}
            placeholder="••••••••"
            autoComplete="current-password"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className={`${button("primary", "lg")} !mt-6 w-full`}
        >
          {loading ? (
            <>
              <Spinner className="h-4 w-4" /> Signing in…
            </>
          ) : (
            "Sign in"
          )}
        </button>
      </form>

      <p className="mt-6 text-center text-[15px] text-label-2">
        Don&apos;t have an account?{" "}
        <Link href="/signup" className="font-medium text-brand-600 transition-colors hover:text-brand-800">
          Sign up
        </Link>
      </p>
    </div>
  );
}
