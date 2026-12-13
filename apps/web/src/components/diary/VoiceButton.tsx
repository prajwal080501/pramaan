"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icons, Spinner, btnIcon, useConfirm } from "../ui";

/**
 * Dictation with the browser's own speech recognition (Web Speech API). Free, no keys, and the
 * server only ever receives text.
 *
 * On-device first: where the browser can recognise the language locally (`processLocally`,
 * Chrome/Edge as it rolls out), audio never leaves the machine; the language pack is installed
 * on first use. Otherwise the browser sends audio to its maker's speech service (Google for
 * Chrome, Apple for Safari), so we ask once per browser before doing that. Hidden where speech
 * recognition isn't supported (Firefox).
 */

/* Minimal typings: the Web Speech API isn't in every TS DOM lib yet. */
interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Availability = "available" | "downloadable" | "downloading" | "unavailable";
interface RecognitionCtor {
  new (): Recognition;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<Availability>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

const ctor = (): RecognitionCtor | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

const noSubscribe = () => () => {};
/** True when this browser can do speech recognition at all (false during SSR). */
export function useSpeechSupported() {
  return useSyncExternalStore(noSubscribe, () => !!ctor(), () => false);
}

/* ---------- Per-device settings (localStorage) ---------- */

const LANG_KEY = "verbatix.voiceLang";
const CLOUD_KEY = "verbatix.voiceCloudOk";
export const VOICE_LANGS = [
  { value: "en-IN", label: "English (India)" },
  { value: "hi-IN", label: "Hindi" },
  { value: "mr-IN", label: "Marathi" },
  { value: "en-US", label: "English (US)" },
] as const;

const listeners = new Set<() => void>();
const subscribeLang = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export function useVoiceLang() {
  return useSyncExternalStore(subscribeLang, () => localStorage.getItem(LANG_KEY) || "en-IN", () => "en-IN");
}
export function setVoiceLang(lang: string) {
  localStorage.setItem(LANG_KEY, lang);
  listeners.forEach((fn) => fn());
}

const INSTALL_TIMEOUT_MS = 20_000;

/** How the next recording will run: on the device, or via the browser's cloud service. */
async function chooseMode(C: RecognitionCtor, lang: string, onInstalling: () => void): Promise<"local" | "cloud"> {
  if (!C.available) return "cloud";
  try {
    const status = await C.available({ langs: [lang], processLocally: true });
    if (status === "available") return "local";
    if ((status === "downloadable" || status === "downloading") && C.install) {
      onInstalling();
      // A pack that doesn't arrive in time (slow network) shouldn't leave the button spinning.
      const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), INSTALL_TIMEOUT_MS));
      if (await Promise.race([C.install({ langs: [lang], processLocally: true }), timeout])) return "local";
    }
  } catch {
    // Older implementations throw for unknown options: fall back to the cloud path.
  }
  return "cloud";
}

export function VoiceButton({
  onText,
  autoStart = false,
  className = "",
}: {
  /** Called with the whole transcript so far; `final` once the phrase is settled. */
  onText: (text: string, final: boolean) => void;
  autoStart?: boolean;
  className?: string;
}) {
  const supported = useSpeechSupported();
  const lang = useVoiceLang();
  const confirm = useConfirm();
  const [state, setState] = useState<"idle" | "preparing" | "installing" | "listening">("idle");
  const [mode, setMode] = useState<"local" | "cloud" | null>(null);
  const [error, setError] = useState("");
  const rec = useRef<Recognition | null>(null);
  const textRef = useRef(onText);
  const started = useRef(false);

  useEffect(() => {
    textRef.current = onText;
  }, [onText]);

  useEffect(() => () => rec.current?.abort(), []);

  async function start() {
    const C = ctor();
    if (!C) return;
    setError("");
    setState("preparing");
    const m = await chooseMode(C, lang, () => setState("installing"));
    if (m === "cloud" && localStorage.getItem(CLOUD_KEY) !== "1") {
      const ok = await confirm({
        title: "Use your browser's speech service?",
        message:
          "This browser can't turn speech into text on the device. If you allow it, your voice is sent to the browser maker's speech service (Google for Chrome, Apple for Safari) and only the text comes to Verbatix. You can type instead.",
        confirmLabel: "Allow",
      });
      if (!ok) {
        setState("idle");
        return;
      }
      localStorage.setItem(CLOUD_KEY, "1");
    }
    const r = new C();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    if (m === "local") r.processLocally = true;
    r.onresult = (e) => {
      let text = "";
      let final = true;
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        if (!e.results[i].isFinal) final = false;
      }
      textRef.current(text.replace(/\s+/g, " ").trim(), final);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setError("Microphone access is blocked for this site.");
      else if (e.error === "language-not-supported") setError("This language isn't available for speech here.");
      else if (e.error !== "aborted" && e.error !== "no-speech") setError("Couldn't hear that. Try again.");
    };
    r.onend = () => {
      setState("idle");
      rec.current = null;
    };
    rec.current = r;
    setMode(m);
    try {
      r.start();
      setState("listening");
    } catch {
      setState("idle");
    }
  }

  function stop() {
    rec.current?.stop();
  }

  useEffect(() => {
    if (!autoStart || !supported || started.current) return;
    started.current = true;
    // Start after the sheet has rendered; a microtask keeps the click's user activation.
    queueMicrotask(() => void start());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, supported]);

  if (!supported) return null;
  const listening = state === "listening";
  const busy = state === "preparing" || state === "installing";
  const title = listening
    ? `Listening${mode === "local" ? " on this device" : ""}. Click to stop`
    : state === "installing"
      ? "Downloading the speech pack…"
      : "Dictate";

  return (
    <span className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        onClick={() => (listening ? stop() : start())}
        disabled={busy}
        aria-pressed={listening}
        aria-label={title}
        title={title}
        className={`${btnIcon} ${listening ? "bg-sys-red text-white shadow-[0_0_0_4px_rgb(215_0_21/0.15)]" : "text-brand-600 hover:bg-black/[0.05]"}`}
      >
        {busy ? <Spinner /> : <Icons.Mic className={`h-[18px] w-[18px] ${listening ? "animate-pulse" : ""}`} />}
      </button>
      {error && (
        <span role="alert" className="absolute right-0 top-full z-10 mt-1 w-56 rounded-[8px] bg-sys-red-bg px-2.5 py-1.5 text-[12px] text-sys-red">
          {error}
        </span>
      )}
    </span>
  );
}
