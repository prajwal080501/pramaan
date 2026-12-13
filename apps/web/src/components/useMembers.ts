"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/matter";
import type { Member, TeamInfo } from "@/lib/team";

// One request per page load: assignee and access pickers on the same page share it.
let cache: Promise<Member[]> | null = null;

/** The firm's members, for assignee and access pickers. Empty until loaded. */
export function useMembers(): Member[] {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    let ignore = false;
    cache ??= api<TeamInfo>("/team")
      .then((t) => t.members)
      .catch(() => {
        cache = null;
        return [];
      });
    cache.then((m) => !ignore && setMembers(m));
    return () => {
      ignore = true;
    };
  }, []);
  return members;
}
