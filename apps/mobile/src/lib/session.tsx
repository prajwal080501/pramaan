import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, loadToken, saveToken, setUnauthorizedHandler } from "./api";
import type { Me } from "./types";

type Session = {
  /** null while the stored token is being checked. */
  ready: boolean;
  me: Me | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { name: string; email: string; password: string; firmName: string }) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  switchFirm: (firmId: string) => Promise<void>;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);

  const signOut = useCallback(async () => {
    await saveToken(null);
    setMe(null);
  }, []);

  const refresh = useCallback(async () => {
    setMe(await api<Me>("/auth/me"));
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => void signOut());
    let ignore = false;
    (async () => {
      try {
        if (await loadToken()) {
          const m = await api<Me>("/auth/me");
          if (!ignore) setMe(m);
        }
      } catch {
        // Offline or expired: the 401 handler already cleared an expired token.
      } finally {
        if (!ignore) setReady(true);
      }
    })();
    return () => {
      ignore = true;
    };
  }, [signOut]);

  const value = useMemo<Session>(
    () => ({
      ready,
      me,
      signOut,
      refresh,
      async signIn(email, password) {
        const r = await api<{ token: string }>("/auth/login", { method: "POST", body: { email, password, client: "mobile" } });
        await saveToken(r.token);
        await refresh();
      },
      async signUp({ name, email, password, firmName }) {
        const r = await api<{ token: string }>("/auth/signup", {
          method: "POST",
          body: { name, email, password, firmName: firmName || undefined, client: "mobile" },
        });
        await saveToken(r.token);
        await refresh();
      },
      async switchFirm(firmId) {
        setMe(await api<Me>("/auth/switch-firm", { method: "POST", body: { firmId } }));
      },
    }),
    [ready, me, signOut, refresh]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/** Whether the current role may do something (permission names from the API's `can`). */
export const useCan = (permission: string) => useSession().me?.permissions.includes(permission) ?? false;
