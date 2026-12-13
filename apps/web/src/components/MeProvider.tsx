"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Action, Me } from "@/lib/team";

interface MeValue {
  me: Me | null;
  /** True when the role allows it. Before /auth/me loads, nothing is allowed. */
  can: (action: Action) => boolean;
  setMe: (me: Me) => void;
}

const MeContext = createContext<MeValue>({ me: null, can: () => false, setMe: () => {} });

export function MeProvider({ me, setMe, children }: { me: Me | null; setMe: (me: Me) => void; children: ReactNode }) {
  const can = (action: Action) => !!me?.permissions.includes(action);
  return <MeContext.Provider value={{ me, can, setMe }}>{children}</MeContext.Provider>;
}

export const useMe = () => useContext(MeContext);
