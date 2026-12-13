"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { button, inputClass, Spinner } from "@/components/ui";
import { GoogleButton } from "@/components/GoogleButton";

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [firmName, setFirmName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    if (password.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name, firmName }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Signup failed");
        return;
      }

      router.push("/dashboard");
    } catch {
      setError("Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-[18px] bg-white p-7 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_30px_rgb(0_0_0/0.06)] sm:p-8">
      <h1 className="mb-1 text-center text-[28px] font-bold tracking-tight text-label">Create an account</h1>
      <p className="mb-7 text-center text-[15px] text-label-2">Get started with Verbatix</p>

      <div className="mb-5">
        <GoogleButton />
      </div>

      {error && (
        <div className="mb-4 animate-slide-up rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red" role="alert">{error}</div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="name" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
            Name
          </label>
          <input
            id="name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
            placeholder="Your name"
            autoComplete="name"
          />
        </div>

        <div>
          <label htmlFor="firmName" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
            Firm or chambers
          </label>
          <input
            id="firmName"
            type="text"
            value={firmName}
            onChange={(e) => setFirmName(e.target.value)}
            className={inputClass}
            placeholder="Sharma & Associates (optional)"
            autoComplete="organization"
          />
        </div>

        <div>
          <label htmlFor="email" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
            Email
          </label>
          <input
            id="email"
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
            autoComplete="new-password"
          />
        </div>

        <div>
          <label htmlFor="confirmPassword" className="mb-1.5 block px-1 text-[13px] font-medium text-label-2">
            Confirm password
          </label>
          <input
            id="confirmPassword"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            className={inputClass}
            placeholder="••••••••"
            autoComplete="new-password"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className={`${button("primary", "lg")} !mt-6 w-full`}
        >
          {loading ? (
            <>
              <Spinner className="h-4 w-4" /> Creating account…
            </>
          ) : (
            "Create account"
          )}
        </button>
      </form>

      <p className="mt-6 text-center text-[15px] text-label-2">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand-600 transition-colors hover:text-brand-800">
          Sign in
        </Link>
      </p>
    </div>
  );
}
