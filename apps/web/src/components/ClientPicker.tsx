"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Icons, Spinner, usePresence } from "./ui";
import ClientSheet from "./ClientSheet";
import { api, type ClientListItem, type ClientRef } from "@/lib/matter";

/**
 * Pick a client from the user's list, or create one from what was typed (the last option).
 * ARIA combobox: type to filter, ↑/↓ to move, Enter to choose, Escape to close.
 * The list opens inline below the field, so it also works inside sheets and grouped rows.
 */
function TypeIcon({ type }: { type: string }) {
  return type === "organisation" ? <Icons.Building className="h-4 w-4" /> : <Icons.Person className="h-4 w-4" />;
}

export default function ClientPicker({
  value,
  onChange,
  id,
  compact = false,
}: {
  value: ClientRef | null;
  onChange: (client: ClientRef | null) => void;
  id?: string;
  /** Borderless, right-aligned look for a grouped-list row. */
  compact?: boolean;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ClientListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = usePresence(open, 160);

  // Debounced search while open.
  useEffect(() => {
    if (!open) return;
    let ignore = false;
    const t = setTimeout(() => {
      setLoading(true);
      api<{ clients: ClientListItem[] }>(`/clients?q=${encodeURIComponent(query.trim())}`)
        .then((d) => {
          if (ignore) return;
          setResults(d.clients.slice(0, 20));
          setActive(0);
        })
        .catch(() => {})
        .finally(() => !ignore && setLoading(false));
    }, 150);
    return () => {
      ignore = true;
      clearTimeout(t);
    };
  }, [query, open]);

  // Close when focus or a click leaves the picker.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && close();
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  function close() {
    setOpen(false);
    setQuery("");
  }

  const typed = query.trim();
  const exact = results.some((r) => r.name.toLowerCase() === typed.toLowerCase());
  type Option = { kind: "none" } | { kind: "client"; client: ClientListItem } | { kind: "create"; name: string };
  const options: Option[] = [
    ...(value && !typed ? [{ kind: "none" } as const] : []),
    ...results.map((client) => ({ kind: "client", client }) as const),
    ...(!exact ? [{ kind: "create", name: typed } as const] : []),
  ];

  function choose(o: Option) {
    if (o.kind === "none") onChange(null);
    else if (o.kind === "client") onChange({ id: o.client.id, name: o.client.name, type: o.client.type });
    else {
      setCreating(o.name);
      return close();
    }
    close();
    input.current?.blur();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && open) {
      e.preventDefault(); // never submit the surrounding form from the picker
      const o = options[active];
      if (o) choose(o);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation(); // keep the surrounding sheet open
      close();
    }
  }

  const optionId = (i: number) => `${listId}-opt-${i}`;

  return (
    <div ref={root} className={compact ? "min-w-0 flex-1" : "w-full"}>
      <div className={compact ? "flex items-center justify-end gap-1.5" : "relative"}>
        {!compact && (
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-label-3">
            {value && !open ? <TypeIcon type={value.type} /> : <Icons.Search className="h-4 w-4" />}
          </span>
        )}
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? optionId(active) : undefined}
          autoComplete="off"
          value={open ? query : (value?.name ?? "")}
          placeholder={open ? "Search or add a client" : value ? "" : "Choose a client"}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className={
            compact
              ? "min-w-0 flex-1 bg-transparent text-right text-[15px] text-brand-600 placeholder:text-label-3 focus:text-label focus:outline-none"
              : "h-11 w-full rounded-[10px] bg-fill-2 pl-10 pr-9 text-[15px] text-label ring-1 ring-transparent transition placeholder:text-label-3 focus:bg-white focus:outline-none focus:ring-[3px] focus:ring-brand-500/35"
          }
        />
        {loading && open ? (
          <span className={compact ? "text-label-3" : "absolute right-3.5 top-1/2 -translate-y-1/2 text-label-3"}>
            <Spinner />
          </span>
        ) : (
          <Icons.ChevronDown
            className={`h-4 w-4 text-label-3 transition-transform duration-200 ${open ? "rotate-180" : ""} ${
              compact ? "" : "pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
            }`}
          />
        )}
      </div>

      {list.mounted && (
        <ul
          id={listId}
          data-closing={list.closing || undefined}
          role="listbox"
          aria-label="Clients"
          className="mac-menu mt-2 max-h-64 origin-top overflow-y-auto rounded-[12px] bg-white text-left shadow-[0_8px_30px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.08)] [&>*+*]:border-t [&>*+*]:border-separator"
        >
          {options.map((o, i) => {
            const isActive = i === active;
            const base = `flex cursor-pointer items-center gap-3 px-3.5 py-2.5 ${isActive ? "bg-brand-50" : "hover:bg-black/[0.02]"}`;
            return (
              <li
                key={o.kind === "client" ? o.client.id : o.kind}
                id={optionId(i)}
                role="option"
                aria-selected={o.kind === "client" ? value?.id === o.client.id : false}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o)}
                className={base}
              >
                {o.kind === "none" && <span className="text-[15px] text-label-2">No client</span>}
                {o.kind === "client" && (
                  <>
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-fill text-label-2">
                      <TypeIcon type={o.client.type} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-label">{o.client.name}</span>
                      {(o.client.contactPerson || o.client.email || o.client.matters > 0) && (
                        <span className="block truncate text-[12px] text-label-2">
                          {[o.client.contactPerson || o.client.email, o.client.matters ? `${o.client.matters} ${o.client.matters === 1 ? "matter" : "matters"}` : ""]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      )}
                    </span>
                    {value?.id === o.client.id && <Icons.Check className="h-4 w-4 shrink-0 text-brand-600" strokeWidth={2.6} />}
                  </>
                )}
                {o.kind === "create" && (
                  <>
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white">
                      <Icons.Plus className="h-4 w-4" strokeWidth={2.6} />
                    </span>
                    <span className="truncate text-[15px] font-medium text-brand-600">
                      {o.name ? `New client "${o.name}"` : "New client"}
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {creating !== null && (
        <ClientSheet
          initialName={creating}
          onClose={() => setCreating(null)}
          onSaved={(c) => {
            setCreating(null);
            onChange({ id: c.id, name: c.name, type: c.type });
          }}
        />
      )}
    </div>
  );
}
