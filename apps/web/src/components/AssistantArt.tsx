import { Icons } from "./icons";

/*
 * An original illustration of an AI assistant connected to Pramaan: Pramaan's tile, a connector
 * with a lock (read-only), and a generic assistant tile (not any product's logo). When on,
 * passages flow along the connector toward the assistant; when connected, a green ring pulses.
 * Motion stops under prefers-reduced-motion (globals.css). Decorative: hidden from screen readers.
 */

export type ArtState = "off" | "on" | "connected";

export function AssistantArt({ state, assistant = "AI assistant", className = "" }: { state: ArtState; assistant?: string; className?: string }) {
  const live = state !== "off";
  return (
    <div aria-hidden="true" className={`flex items-start justify-center gap-3 ${className}`}>
      <Tile label="Pramaan" delay="0s" live={live}>
        <span className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-gradient-to-b from-[#2e8fff] to-brand-600 text-white shadow-[0_6px_18px_rgb(0_113_227/0.3)]">
          <Icons.Logo className="h-7 w-7" />
        </span>
      </Tile>

      {/* The connector: dashed and still when off; passages flowing when on. */}
      <div className="relative mt-7 h-2 w-24 shrink-0 sm:w-32">
        <span
          className={`absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 ${live ? "border-brand-200" : "border-dashed border-label-4"}`}
        />
        {live &&
          [0, 0.8, 1.6].map((d) => (
            <span
              key={d}
              className="assistant-flow absolute top-1/2 h-2 w-2 rounded-full bg-brand-500 shadow-[0_0_8px_rgb(0_122_255/0.6)]"
              style={{ animationDelay: `${d}s` }}
            />
          ))}
        <span
          className={`absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white shadow-[0_2px_8px_rgb(0_0_0/0.12),0_0_0_0.5px_rgb(0_0_0/0.08)] ${
            live ? "text-brand-600" : "text-label-3"
          }`}
        >
          <Icons.Lock className="h-3.5 w-3.5" strokeWidth={2.4} />
        </span>
      </div>

      <Tile label={assistant} delay="-2s" live={live}>
        <span className="relative flex h-14 w-14 items-center justify-center">
          {state === "connected" && <span className="absolute inset-0 animate-pulse-ring rounded-[16px]" />}
          <span
            className={`relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-[16px] text-white transition-[filter,opacity] duration-500 ${
              live ? "bg-gradient-to-br from-[#7c6cf2] via-[#9b6bf0] to-[#e07bd0] shadow-[0_6px_18px_rgb(124_108_242/0.35)]" : "bg-gradient-to-br from-[#b8b8c0] to-[#9a9aa3] opacity-80"
            }`}
          >
            {/* A slow light sweeping around the tile. */}
            {live && <span className="assistant-orbit absolute -inset-4 bg-[conic-gradient(from_0deg,transparent_0deg,rgb(255_255_255/0.35)_60deg,transparent_120deg)]" />}
            <Icons.Sparkles className={`relative h-7 w-7 ${live ? "animate-sparkle" : ""}`} />
          </span>
        </span>
      </Tile>
    </div>
  );
}

function Tile({ label, delay, live, children }: { label: string; delay: string; live: boolean; children: React.ReactNode }) {
  return (
    <div className="flex w-20 flex-col items-center gap-1.5">
      <div className={live ? "assistant-bob" : ""} style={{ animationDelay: delay }}>
        {children}
      </div>
      <span className="max-w-full truncate text-[12px] font-medium text-label-2">{label}</span>
    </div>
  );
}
