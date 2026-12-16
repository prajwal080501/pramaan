"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { button, inputClass, Spinner } from "@/components/ui";
import { GoogleButton } from "@/components/GoogleButton";

/*
 * Sign-in and sign-up forms, shared by the /login and /signup pages and the landing page's dialog.
 * `onSwitch` turns the "Sign up" / "Sign in" link at the bottom into an in-place switch.
 */

const labelClass = "mb-1.5 block px-1 text-[13px] font-medium text-label-2";

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="mb-4 animate-slide-up rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red" role="alert">
      {message}
    </div>
  );
}

function SwitchLink({ href, onSwitch, children }: { href: string; onSwitch?: () => void; children: React.ReactNode }) {
  const cls = "font-medium text-brand-600 transition-colors hover:text-brand-800";
  return onSwitch ? (
    <button type="button" onClick={onSwitch} className={cls}>
      {children}
    </button>
  ) : (
    <Link href={href} className={cls}>
      {children}
    </Link>
  );
}

export function LoginForm({
  next = "/dashboard",
  initialError = "",
  onSwitch,
}: {
  next?: string;
  initialError?: string;
  onSwitch?: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const shownError = error || initialError;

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
      router.push(next);
    } catch {
      setError("Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="mb-5 empty:hidden">
        <GoogleButton next={next} />
      </div>

      {shownError && <ErrorBox message={shownError} />}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor={`${id}-email`} className={labelClass}>
            Email
          </label>
          <input
            id={`${id}-email`}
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
          <label htmlFor={`${id}-password`} className={labelClass}>
            Password
          </label>
          <input
            id={`${id}-password`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className={inputClass}
            placeholder="••••••••"
            autoComplete="current-password"
          />
        </div>

        <button type="submit" disabled={loading} className={`${button("primary", "lg")} !mt-6 w-full`}>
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
        <SwitchLink href="/signup" onSwitch={onSwitch}>
          Sign up
        </SwitchLink>
      </p>
    </>
  );
}

export function SignupForm({ onSwitch }: { onSwitch?: () => void }) {
  const router = useRouter();
  const id = useId();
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

  const field = (
    key: string,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> & { value: string; set: (v: string) => void }
  ) => {
    const { set, ...rest } = props;
    return (
      <div>
        <label htmlFor={`${id}-${key}`} className={labelClass}>
          {label}
        </label>
        <input id={`${id}-${key}`} {...rest} onChange={(e) => set(e.target.value)} className={inputClass} />
      </div>
    );
  };

  return (
    <>
      <div className="mb-5 empty:hidden">
        <GoogleButton />
      </div>

      {error && <ErrorBox message={error} />}

      <form onSubmit={handleSubmit} className="space-y-4">
        {field("name", "Name", { type: "text", value: name, set: setName, placeholder: "Your name", autoComplete: "name", autoFocus: true })}
        {field("firm", "Firm or chambers", {
          type: "text",
          value: firmName,
          set: setFirmName,
          placeholder: "Sharma & Associates (optional)",
          autoComplete: "organization",
        })}
        {field("email", "Email", { type: "email", value: email, set: setEmail, required: true, placeholder: "you@example.com", autoComplete: "email" })}
        {field("password", "Password", { type: "password", value: password, set: setPassword, required: true, placeholder: "••••••••", autoComplete: "new-password" })}
        {field("confirm", "Confirm password", {
          type: "password",
          value: confirmPassword,
          set: setConfirmPassword,
          required: true,
          placeholder: "••••••••",
          autoComplete: "new-password",
        })}

        <button type="submit" disabled={loading} className={`${button("primary", "lg")} !mt-6 w-full`}>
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
        <SwitchLink href="/login" onSwitch={onSwitch}>
          Sign in
        </SwitchLink>
      </p>
    </>
  );
}
