"use client";

import { useSyncExternalStore } from "react";
import { LoginForm } from "@/components/AuthForms";

const noSubscribe = () => () => {};

/** Where to go after signing in: a same-site path from ?next=, else the dashboard. */
function nextPath() {
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export default function LoginPage() {
  // ?next= and Google sign-in's ?error= are read after hydration so server and client agree.
  const next = useSyncExternalStore(noSubscribe, nextPath, () => "/dashboard");
  const urlError = useSyncExternalStore(
    noSubscribe,
    () => new URLSearchParams(window.location.search).get("error") ?? "",
    () => ""
  );

  return (
    <div className="rounded-[18px] bg-white p-7 shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_8px_30px_rgb(0_0_0/0.06)] sm:p-8">
      <h1 className="mb-1 text-center text-[28px] font-bold tracking-tight text-label">Welcome back</h1>
      <p className="mb-7 text-center text-[15px] text-label-2">Sign in to your account</p>
      <LoginForm next={next} initialError={urlError} />
    </div>
  );
}
