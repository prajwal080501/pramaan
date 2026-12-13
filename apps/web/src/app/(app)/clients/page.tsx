"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuickCreate } from "@/components/QuickCreate";
import { GroupedSection, Icons, Spinner, btnPrimary, btnSecondary, inputClass } from "@/components/ui";
import { api, initials, type ClientListItem } from "@/lib/matter";

interface Page {
  clients: ClientListItem[];
  nextCursor: string | null;
}

/** First letter for the A–Z sections; anything that isn't a letter goes under "#". */
const letterOf = (name: string) => {
  const c = name.trim().charAt(0).toUpperCase();
  return /\p{L}/u.test(c) ? c : "#";
};

export default function ClientsPage() {
  const { newClient } = useQuickCreate();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [clients, setClients] = useState<ClientListItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 200);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let ignore = false;
    api<Page>(`/clients?q=${encodeURIComponent(debounced)}`)
      .then((p) => {
        if (ignore) return;
        setClients(p.clients);
        setCursor(p.nextCursor);
      })
      .catch(() => {})
      .finally(() => !ignore && setLoading(false));
    return () => {
      ignore = true;
    };
  }, [debounced]);

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const p = await api<Page>(`/clients?q=${encodeURIComponent(debounced)}&cursor=${encodeURIComponent(cursor)}`);
      setClients((prev) => [...prev, ...p.clients]);
      setCursor(p.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  const groups: [string, ClientListItem[]][] = [];
  for (const c of clients) {
    const l = letterOf(c.name);
    const last = groups[groups.length - 1];
    if (last && last[0] === l) last[1].push(c);
    else groups.push([l, [c]]);
  }

  return (
    <div className="mx-auto max-w-3xl animate-fade-in">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4 pt-2">
        <div>
          <h1 className="text-[34px] font-bold leading-tight tracking-tight text-label">Clients</h1>
          <p className="mt-0.5 text-[15px] text-label-2">Everyone you act for, and their matters.</p>
        </div>
        <button onClick={newClient} className={btnPrimary}>
          <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> New Client
        </button>
      </div>

      <div className="relative mb-6">
        <Icons.Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-label-3" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, contact, email or phone"
          aria-label="Search clients"
          className={`${inputClass} pl-10`}
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-16 text-label-3">
          <Spinner className="h-5 w-5" />
        </div>
      ) : clients.length === 0 ? (
        <div className="flex animate-slide-up flex-col items-center rounded-[14px] bg-white px-6 py-16 text-center shadow-[0_0_0_0.5px_rgb(0_0_0/0.06)]">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-brand-50 text-brand-600">
            <Icons.Users className="h-8 w-8" />
          </span>
          <h2 className="text-[20px] font-semibold text-label">{debounced ? "No Results" : "No Clients"}</h2>
          <p className="mb-6 mt-1 max-w-sm text-[15px] text-label-2">
            {debounced
              ? `No client matches "${debounced}".`
              : "Add the people and organisations you act for, then link each matter to its client."}
          </p>
          <button onClick={newClient} className={btnPrimary}>
            <Icons.Plus className="h-4 w-4" strokeWidth={2.4} /> New Client
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map(([letter, list]) => (
            <GroupedSection key={letter} title={letter} className="animate-slide-up">
              {list.map((c) => (
                <Link
                  key={c.id}
                  href={`/clients/${c.id}`}
                  className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-black/[0.02]"
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center text-[13px] font-semibold text-white ${
                      c.type === "organisation"
                        ? "rounded-[9px] bg-gradient-to-b from-[#8e8e93] to-[#636366]"
                        : "rounded-full bg-gradient-to-b from-[#a1a1a6] to-[#86868b]"
                    }`}
                    aria-hidden="true"
                  >
                    {initials(c.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] text-label">{c.name}</span>
                    <span className="block truncate text-[13px] text-label-2">
                      {c.matters} {c.matters === 1 ? "matter" : "matters"}
                      {c.overdueReminders > 0 && (
                        <span className="font-medium text-sys-red"> · {c.overdueReminders} overdue</span>
                      )}
                      {(c.contactPerson || c.email || c.phone) && <> · {c.contactPerson || c.email || c.phone}</>}
                    </span>
                  </span>
                  <Icons.ChevronRight className="h-4 w-4 shrink-0 text-label-4" />
                </Link>
              ))}
            </GroupedSection>
          ))}
          {cursor && (
            <div className="flex justify-center">
              <button onClick={loadMore} disabled={loadingMore} className={btnSecondary}>
                {loadingMore && <Spinner />} Show More
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
