"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Icons } from "@/components/icons";
import { Modal, SegmentedControl, btnClose } from "@/components/ui";
import { LoginForm, SignupForm } from "@/components/AuthForms";

/*
 * Sign in / create an account in a dialog on the landing page. Triggers are real links to
 * /login and /signup, so a new-tab click (or no JavaScript) still reaches the full pages.
 */

type Mode = "login" | "signup";
const OpenContext = createContext<(mode: Mode) => void>(() => {});

export function AuthDialogProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode | null>(null);
  const close = useCallback(() => setMode(null), []);

  return (
    <OpenContext.Provider value={setMode}>
      {children}
      {mode && (
        <Modal onClose={close} className="max-w-[420px] max-h-[calc(100dvh-2.5rem)] overflow-y-auto">
          <div className="px-6 pb-7 pt-5 sm:px-8">
            <div className="mb-5 flex items-center justify-between">
              <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-gradient-to-b from-[#2e8fff] to-brand-600 text-white shadow-[0_2px_8px_rgb(0_113_227/0.3)]">
                <Icons.Logo className="h-5 w-5" />
              </span>
              <button onClick={close} className={btnClose} aria-label="Close" title="Close (Esc)">
                <Icons.Close className="h-3.5 w-3.5" strokeWidth={2.6} />
              </button>
            </div>

            <h2 className="text-[24px] font-bold tracking-tight text-label">
              {mode === "login" ? "Welcome back" : "Start with one matter"}
            </h2>
            <p className="mb-5 mt-1 text-[15px] text-label-2">
              {mode === "login" ? "Sign in to your firm's matters." : "Create your account. Your firm is set up with you as admin."}
            </p>

            <SegmentedControl
              label="Sign in or create an account"
              value={mode}
              onChange={setMode}
              className="mb-5 flex w-full"
              options={[
                { value: "login", label: "Sign in" },
                { value: "signup", label: "Create account" },
              ]}
            />

            {/* key: switching tabs starts the other form fresh, with its own autofocus */}
            <div key={mode} className="animate-fade-in">
              {mode === "login" ? (
                <LoginForm onSwitch={() => setMode("signup")} />
              ) : (
                <SignupForm onSwitch={() => setMode("login")} />
              )}
            </div>
          </div>
        </Modal>
      )}
    </OpenContext.Provider>
  );
}

/** A link to /login or /signup that opens the dialog instead on a plain click. */
export function AuthLink({ mode, className, children }: { mode: Mode; className?: string; children: ReactNode }) {
  const open = useContext(OpenContext);
  return (
    <a
      href={mode === "login" ? "/login" : "/signup"}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        open(mode);
      }}
    >
      {children}
    </a>
  );
}
