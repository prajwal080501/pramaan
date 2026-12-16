"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icons } from "./icons";

export { Icons };

/* ---------- Spinner: the macOS/iOS activity indicator (fading spokes) ---------- */

export function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={`animate-spin [animation-duration:0.9s] ${className}`} viewBox="0 0 24 24" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <rect
          key={i}
          x="11"
          y="2"
          width="2"
          height="6"
          rx="1"
          fill="currentColor"
          opacity={0.25 + (i / 8) * 0.75}
          transform={`rotate(${i * 45} 12 12)`}
        />
      ))}
    </svg>
  );
}

/* ---------- Escape key + body scroll lock, shared by sheets and alerts ---------- */

/** Open sheets and alerts, innermost last: Escape closes only the top one. */
const dialogStack: symbol[] = [];

function useDismiss(onClose: () => void) {
  useEffect(() => {
    const me = Symbol("dialog");
    dialogStack.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dialogStack.at(-1) === me) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      dialogStack.splice(dialogStack.indexOf(me), 1);
    };
  }, [onClose]);
}

/* ---------- Motion: macOS-style enter and exit (classes in globals.css) ---------- */

/**
 * Keeps a popover mounted while it plays its exit animation: render it while `mounted`, and set
 * `data-closing={closing || undefined}` on it so `.mac-menu` / `.mac-popover` animate out.
 */
export function usePresence(open: boolean, ms = 200) {
  const [lingering, setLingering] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLingering(!open);
  }
  useEffect(() => {
    if (!lingering) return;
    const t = setTimeout(() => setLingering(false), ms);
    return () => clearTimeout(t);
  }, [lingering, ms]);
  return { mounted: open || lingering, closing: !open && lingering };
}

/**
 * Lets a portalled dialog animate out however it is closed (its own buttons, Escape, or the parent
 * simply no longer rendering it): on unmount, an inert copy is put back on <body> with
 * `data-closing` and removed when its animation ends.
 */
function useExitAnimation(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    return () => {
      const ghost = node.cloneNode(true) as HTMLElement;
      // Form values live in properties, not attributes: copy them so fields don't blank as it fades.
      const from = node.querySelectorAll<HTMLInputElement>("input, textarea, select");
      const to = ghost.querySelectorAll<HTMLInputElement>("input, textarea, select");
      from.forEach((el, i) => {
        to[i].value = el.value;
        to[i].checked = el.checked;
      });
      // Scrolled panels keep their place (read now: cleanup runs before React detaches the node).
      const all = [node, ...node.querySelectorAll<HTMLElement>("*")];
      const copies = [ghost, ...ghost.querySelectorAll<HTMLElement>("*")];
      const scrolled = all.flatMap((el, i) => (el.scrollTop ? [[copies[i], el.scrollTop] as const] : []));
      queueMicrotask(() => {
        if (node.isConnected) return; // effects re-run in development, nothing was removed
        for (const attr of ["role", "aria-modal", "aria-labelledby"]) ghost.removeAttribute(attr);
        ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
        ghost.setAttribute("aria-hidden", "true");
        ghost.inert = true;
        ghost.dataset.closing = "";
        document.body.appendChild(ghost);
        for (const [el, top] of scrolled) el.scrollTop = top;
        const remove = () => ghost.remove();
        ghost.addEventListener("animationend", (e) => e.target === ghost && remove());
        setTimeout(remove, 500);
      });
    };
  }, [ref]);
}

/* ---------- Modal: a sheet rendered on <body>; backdrop click and Escape close it ---------- */

export function Modal({
  onClose,
  children,
  className = "max-w-md",
}: {
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  useDismiss(onClose);
  const root = useRef<HTMLDivElement>(null);
  useExitAnimation(root);

  // Portal to <body>: an animated or transformed ancestor would otherwise trap the dialog
  // under the sticky toolbar (it creates a new stacking context).
  return createPortal(
    <div
      ref={root}
      className="mac-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/25 pt-10 sm:items-center sm:px-8 sm:py-12"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`mac-dialog w-full overflow-hidden rounded-t-[14px] bg-white shadow-[0_20px_60px_rgb(0_0_0/0.18),0_0_0_0.5px_rgb(0_0_0/0.08)] sm:rounded-[14px] ${className}`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}

/** Sheet header: title + optional subtitle, and the round grey close button iOS uses. */
export function ModalHeader({ title, subtitle, onClose }: { title: ReactNode; subtitle?: ReactNode; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-5">
      <div className="min-w-0">
        <h3 className="truncate text-[17px] font-semibold tracking-tight text-label">{title}</h3>
        {subtitle && <p className="mt-0.5 text-[13px] text-label-2">{subtitle}</p>}
      </div>
      <button onClick={onClose} className={btnClose} aria-label="Close" title="Close (Esc)">
        <Icons.Close className="h-3.5 w-3.5" strokeWidth={2.6} />
      </button>
    </div>
  );
}

/* ---------- Alert: centred, compact, Cancel + action side by side (like UIAlertController) ---------- */

type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  destructive?: boolean;
};

const ConfirmContext = createContext<((o: ConfirmOptions) => Promise<boolean>) | null>(null);

/** `const confirm = useConfirm(); if (await confirm({ title: "Delete?" })) …` */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return ctx;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback((o: ConfirmOptions) => {
    resolver.current?.(false);
    setOptions(o);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOptions(null);
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {options && <Alert options={options} onClose={close} />}
    </ConfirmContext.Provider>
  );
}

function Alert({ options, onClose }: { options: ConfirmOptions; onClose: (ok: boolean) => void }) {
  const cancel = useCallback(() => onClose(false), [onClose]);
  useDismiss(cancel);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useExitAnimation(root);
  // Focus the safe choice, so Return never confirms a destructive action by accident.
  useEffect(() => cancelRef.current?.focus(), []);

  return createPortal(
    <div
      ref={root}
      className="mac-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-black/25 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && cancel()}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="alert-title"
    >
      <div className="mac-alert w-full max-w-[290px] overflow-hidden rounded-[14px] bg-white/95 text-center shadow-[0_20px_60px_rgb(0_0_0/0.2)] backdrop-blur-xl">
        <div className="px-5 pb-4 pt-5">
          <h2 id="alert-title" className="text-[17px] font-semibold leading-snug text-label">
            {options.title}
          </h2>
          {options.message && <p className="mt-1 text-[13px] leading-snug text-label">{options.message}</p>}
        </div>
        <div className="grid grid-cols-2 border-t border-separator">
          <button
            ref={cancelRef}
            onClick={cancel}
            className="h-11 text-[17px] text-brand-600 transition-colors hover:bg-black/[0.04] active:bg-black/[0.08]"
          >
            Cancel
          </button>
          <button
            onClick={() => onClose(true)}
            className={`h-11 border-l border-separator text-[17px] font-semibold transition-colors hover:bg-black/[0.04] active:bg-black/[0.08] ${
              options.destructive ? "text-sys-red" : "text-brand-600"
            }`}
          >
            {options.confirmLabel ?? "OK"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ---------- Status: coloured dot + secondary label (how Apple shows state in lists) ---------- */

export type Tone = "green" | "orange" | "red" | "blue" | "gray";

export function StatusDot({ tone, pulse = false }: { tone: Tone; pulse?: boolean }) {
  const color = {
    green: "bg-[#34c759]",
    orange: "bg-[#ff9500]",
    red: "bg-[#ff3b30]",
    blue: "bg-brand-500",
    gray: "bg-label-4",
  }[tone];
  return (
    <span className="relative flex h-2 w-2 shrink-0">
      {pulse && <span className={`absolute inset-0 animate-ping rounded-full opacity-60 ${color}`} />}
      <span className={`relative h-2 w-2 rounded-full ${color}`} />
    </span>
  );
}

/* ---------- Shared class names ---------- */

const btnBase =
  "inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-[background-color,transform,opacity] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100";

const BUTTON_TONE = {
  /** Filled capsule: the one primary action on a screen. */
  primary: "bg-brand-600 text-white hover:bg-brand-700",
  /** Grey capsule with tinted text: secondary actions. */
  secondary: "bg-fill text-brand-600 hover:bg-[#dedee3]",
  /** Plain tinted text, like a toolbar or navigation bar item. */
  ghost: "text-brand-600 hover:bg-black/[0.04]",
  /** Red text: delete actions inside sheets. */
  destructive: "text-sys-red hover:bg-sys-red-bg",
};

const BUTTON_SIZE = {
  sm: "h-8 px-3 text-[14px]",
  md: "h-9 px-4 text-[15px]",
  lg: "h-11 px-5 text-[17px]",
};

/** Capsule button classes. Pick a size here instead of overriding h-/px-/text- at the call site. */
export const button = (tone: keyof typeof BUTTON_TONE, size: keyof typeof BUTTON_SIZE = "md") =>
  `${btnBase} ${BUTTON_SIZE[size]} ${BUTTON_TONE[tone]}`;

export const btnPrimary = button("primary");
export const btnSecondary = button("secondary");
export const btnGhost = button("ghost");

/** Round icon-only button: layout only, the caller sets colour and hover. */
export const btnIcon =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors active:scale-95";

/** The small round grey close button on sheets. */
export const btnClose =
  "inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-fill text-label-2 transition-colors hover:bg-[#dedee3] hover:text-label";

export const inputClass =
  "h-11 w-full rounded-[10px] bg-fill-2 px-3.5 text-[15px] text-label ring-1 ring-transparent transition placeholder:text-label-3 focus:bg-white focus:ring-[3px] focus:ring-brand-500/35";

/** A white rounded card on the grey canvas, like an inset grouped table. */
export const panelClass =
  "flex h-full flex-col overflow-hidden rounded-[14px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_3px_rgb(0_0_0/0.04)]";


/* ---------- Segmented control (UISegmentedControl / NSSegmentedControl) ---------- */

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  className = "",
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={`inline-flex rounded-[9px] bg-[#e3e3e8] p-0.5 ${className}`}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(o.value)}
            className={`flex h-7 min-w-20 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-[13px] font-medium transition-[background-color,box-shadow,color] duration-200 ${
              selected
                ? "bg-white text-label shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.04)]"
                : "text-label hover:bg-black/[0.03]"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- Inset grouped section, as in iOS Settings ---------- */

export function GroupedSection({
  title,
  action,
  footer,
  children,
  className = "",
}: {
  title?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      {(title || action) && (
        <div className="mb-1.5 flex min-h-6 items-end justify-between gap-3 px-4">
          {title && <h3 className="text-[13px] uppercase tracking-wide text-label-2">{title}</h3>}
          {action}
        </div>
      )}
      <div className="overflow-hidden rounded-[12px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.06),0_1px_2px_rgb(0_0_0/0.03)] [&>*+*]:border-t [&>*+*]:border-separator">
        {children}
      </div>
      {footer && <p className="mt-1.5 px-4 text-[13px] leading-snug text-label-2">{footer}</p>}
    </section>
  );
}

/** A label/value row inside a GroupedSection. */
export function InfoRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-baseline gap-4 px-4 py-2.5">
      <span className="w-32 shrink-0 text-[15px] text-label">{label}</span>
      <span className="min-w-0 flex-1 break-words text-right text-[15px] text-label-2">{children}</span>
    </div>
  );
}

/** An editable row: label on the left, borderless input filling the rest. */
export const rowInputClass =
  "min-w-0 flex-1 bg-transparent text-right text-[15px] text-label placeholder:text-label-3 focus:outline-none";

export function EmptyRow({ children }: { children: ReactNode }) {
  return <div className="px-4 py-3 text-[15px] text-label-3">{children}</div>;
}

/* ---------- Switch (UISwitch) ---------- */

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40 ${
        checked ? "bg-[#34c759]" : "bg-[#e3e3e8]"
      }`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-[27px] w-[27px] rounded-full bg-white shadow-[0_3px_8px_rgb(0_0_0/0.15),0_1px_1px_rgb(0_0_0/0.16)] transition-transform duration-300 ease-spring ${
          checked ? "translate-x-5" : ""
        }`}
      />
    </button>
  );
}

/* ---------- Round checkbox (Reminders app) ---------- */

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full transition-[background-color,box-shadow,transform] duration-200 active:scale-90 ${
        checked ? "bg-brand-600 text-white" : "shadow-[inset_0_0_0_1.5px_#c7c7cc] hover:shadow-[inset_0_0_0_1.5px_#8e8e93]"
      }`}
    >
      {checked && <Icons.Check className="h-3.5 w-3.5 animate-alert-in" strokeWidth={3} />}
    </button>
  );
}

/* ---------- Sheet form helpers ---------- */

export function SheetFooter({ children }: { children: ReactNode }) {
  return <div className="flex justify-end gap-2 border-t border-separator bg-white px-5 py-3.5">{children}</div>;
}

export function FormError({ message }: { message: string }) {
  return message ? (
    <div className="mb-3 animate-slide-up rounded-[10px] bg-sys-red-bg px-3.5 py-2.5 text-[13px] text-sys-red" role="alert">
      {message}
    </div>
  ) : null;
}
