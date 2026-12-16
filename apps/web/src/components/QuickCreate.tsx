"use client";

import { useMe } from "./MeProvider";
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Icons, btnIcon, usePresence } from "./ui";
import CreateSpaceModal from "./CreateSpaceModal";
import ClientSheet from "./ClientSheet";
import { PaymentSheet } from "./billing/BillingSheets";
import { api } from "@/lib/matter";
import type { ClientRef } from "@/lib/matter";

interface QuickCreate {
  newSpace: (client?: ClientRef | null) => void;
  newClient: () => void;
  /** Create an empty draft invoice (optionally for a client) and open it. */
  newInvoice: (client?: ClientRef | null) => void;
  /** Record money received; without an invoice it is the client's retainer. */
  recordPayment: (client?: ClientRef | null, onSaved?: () => void) => void;
}

const noop = () => {};
const Ctx = createContext<QuickCreate>({ newSpace: noop, newClient: noop, newInvoice: noop, recordPayment: noop });
export const useQuickCreate = () => useContext(Ctx);

/** Shortcut label for the current platform, e.g. "⇧⌘N" or "Ctrl+Shift+N". */
export function shortcutLabel(key: string, mac: boolean) {
  return mac ? `⇧⌘${key}` : `Ctrl+Shift+${key}`;
}

/** Create an empty draft invoice and open it; the editor picks the client and lines. */
async function openNewInvoice(router: ReturnType<typeof useRouter>, c: ClientRef | null) {
  try {
    const inv = await api<{ id: string }>("/billing/invoices", { method: "POST", body: { clientId: c?.id ?? null } });
    router.push(`/billing/invoices/${inv.id}`);
  } catch {
    router.push("/billing");
  }
}

/**
 * New Space and New Client sheets, openable from anywhere: the toolbar ＋ menu, page buttons,
 * and the shortcuts ⌘/Ctrl+Shift+N (space), ⌘/Ctrl+Shift+C (client) and ⌘/Ctrl+Shift+I (invoice). After creating,
 * it opens the new record, so no page has to know about the other.
 */
export function QuickCreateProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [space, setSpace] = useState<{ client: ClientRef | null } | null>(null);
  const [client, setClient] = useState(false);
  const [payment, setPayment] = useState<{ client: ClientRef | null; onSaved?: () => void } | null>(null);

  const newInvoice = (c: ClientRef | null = null) => openNewInvoice(router, c);
  const { can } = useMe();
  const canMatters = can("matters");
  const canClients = can("clients");
  const canBilling = can("billing");

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (!((k === "n" && canMatters) || (k === "c" && canClients) || (k === "i" && canBilling))) return;
      // Don't stack a second sheet on an open one.
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      if (k === "n") setSpace({ client: null });
      else if (k === "c") setClient(true);
      else void openNewInvoice(router, null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, canMatters, canClients, canBilling]);

  return (
    <Ctx.Provider
      value={{
        newSpace: (c = null) => setSpace({ client: c }),
        newClient: () => setClient(true),
        newInvoice: (c = null) => void newInvoice(c),
        recordPayment: (c = null, onSaved) => setPayment({ client: c, onSaved }),
      }}
    >
      {children}
      {space && (
        <CreateSpaceModal
          initialClient={space.client}
          onClose={() => setSpace(null)}
          onCreated={(s) => {
            setSpace(null);
            router.push(`/space/${s.id}`);
          }}
        />
      )}
      {client && (
        <ClientSheet
          onClose={() => setClient(false)}
          onSaved={(c) => {
            setClient(false);
            router.push(`/clients/${c.id}`);
          }}
        />
      )}
      {payment && (
        <PaymentSheet
          client={payment.client}
          onClose={() => setPayment(null)}
          onSaved={() => {
            payment.onSaved?.();
            setPayment(null);
            router.refresh();
          }}
        />
      )}
    </Ctx.Provider>
  );
}

const subscribeNoop = () => () => {};
/** True on Apple platforms; false during SSR so the server and first client render agree. */
export function useIsMac() {
  return useSyncExternalStore(
    subscribeNoop,
    () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent),
    () => false
  );
}

/** Toolbar ＋ button with a small menu: New Space, New Client. */
export function NewMenu() {
  const { newSpace, newClient, newInvoice, recordPayment } = useQuickCreate();
  const { can } = useMe();
  const mac = useIsMac();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const menu = usePresence(open);

  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    function onDown(e: MouseEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function onMenuKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  }

  const items = [
    can("matters") && { label: "New Space", key: "N", icon: <Icons.Layers className="h-4 w-4" />, run: () => newSpace() },
    can("clients") && { label: "New Client", key: "C", icon: <Icons.Person className="h-4 w-4" />, run: newClient },
    can("billing") && { label: "New Invoice", key: "I", icon: <Icons.Receipt className="h-4 w-4" />, run: () => newInvoice() },
    can("billing") && { label: "Record Payment", key: "", icon: <Icons.Check className="h-4 w-4" />, run: () => recordPayment() },
  ].filter((x) => !!x);

  return (
    <div ref={root} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`${btnIcon} text-brand-600 hover:bg-black/[0.04]`}
        aria-label="New"
        aria-haspopup="menu"
        aria-expanded={open}
        title="New…"
      >
        <Icons.Plus className="h-[18px] w-[18px]" strokeWidth={2.2} />
      </button>
      {menu.mounted && (
        <div
          role="menu"
          onKeyDown={onMenuKey}
          data-closing={menu.closing || undefined}
          className="mac-menu absolute right-0 top-full z-50 mt-1.5 w-60 origin-top-right rounded-[12px] bg-white/95 p-1 shadow-[0_10px_30px_rgb(0_0_0/0.15),0_0_0_0.5px_rgb(0_0_0/0.1)] backdrop-blur-xl"
        >
          {items.map((it, i) => (
            <button
              key={it.label}
              ref={i === 0 ? first : undefined}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                it.run();
              }}
              className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left text-[14px] text-label outline-none hover:bg-brand-600 hover:text-white focus-visible:bg-brand-600 focus-visible:text-white [&:hover>kbd]:text-white/80 [&:focus-visible>kbd]:text-white/80"
            >
              {it.icon}
              <span className="flex-1">{it.label}</span>
              {it.key && <kbd className="font-sans text-[12px] text-label-3">{shortcutLabel(it.key, mac)}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Diary · Spaces · Clients · Billing switcher for the toolbar. */
export function SectionSwitcher() {
  const pathname = usePathname();
  const { can } = useMe();
  const section = pathname.startsWith("/diary")
    ? "diary"
    : pathname.startsWith("/drafts")
      ? "drafts"
      : pathname.startsWith("/clients")
      ? "clients"
      : pathname.startsWith("/billing")
        ? "billing"
        : "spaces";
  // New drafts from an AI assistant, checked on each navigation.
  const [unseen, setUnseen] = useState(0);
  const [recount, setRecount] = useState(0);
  useEffect(() => {
    const bump = () => setRecount((n) => n + 1);
    window.addEventListener("pramaan:drafts-seen", bump);
    return () => window.removeEventListener("pramaan:drafts-seen", bump);
  }, []);
  useEffect(() => {
    let ignore = false;
    fetch("/api/drafts/unseen")
      .then((r) => (r.ok ? r.json() : { count: 0 }))
      .then((d: { count: number }) => !ignore && setUnseen(d.count))
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [pathname, recount]);
  const tab = (active: boolean) =>
    `shrink-0 rounded-[7px] px-1.5 py-1 text-[13px] font-medium transition-colors min-[400px]:px-2 sm:px-3 ${
      active ? "bg-white text-label shadow-[0_1px_2px_rgb(0_0_0/0.1),0_0_0_0.5px_rgb(0_0_0/0.04)]" : "text-label-2 hover:text-label"
    }`;
  return (
    // Scrolls sideways on narrow phones rather than running into the toolbar icons.
    <nav aria-label="Sections" className="flex min-w-0 overflow-x-auto rounded-[9px] bg-fill p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {(
        [
          ["diary", "/diary", "Diary"],
          ["spaces", "/dashboard", "Spaces"],
          ["clients", "/clients", "Clients"],
          ["drafts", "/drafts", "Drafts"],
          ["billing", "/billing", "Billing"],
        ] as const
      ).filter(([key]) => key !== "billing" || can("billing")).map(([key, href, label]) => (
        <Link key={key} href={href} className={`${tab(section === key)} relative`} aria-current={section === key ? "page" : undefined}>
          {label}
          {key === "drafts" && unseen > 0 && (
            <span
              className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-gradient-to-br from-[#7c5cff] to-[#d16ad8] ring-2 ring-[#eeeef0]"
              aria-label={`${unseen} new from AI`}
              title={`${unseen} new from AI`}
            />
          )}
        </Link>
      ))}
    </nav>
  );
}
