"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

/* Shared motion helpers for the landing page. All of them respect "reduce motion". */

const reducedQuery = "(prefers-reduced-motion: reduce)";

export function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(reducedQuery);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(reducedQuery).matches,
    () => false
  );
}

/** True once the element has scrolled into view (stays true). */
export function useInView<T extends Element>(margin = "0px 0px -12% 0px") {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: margin }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [margin]);
  return [ref, inView] as const;
}

/**
 * Milliseconds into a repeating scene. `lengthOf(scene)` gives each scene's duration;
 * after the last scene it starts again. Paused until `running`.
 */
export function useSceneClock(sceneCount: number, lengthOf: (scene: number) => number, running: boolean) {
  const [clock, setClock] = useState({ scene: 0, t: 0 });
  const lengthRef = useRef(lengthOf);
  useEffect(() => {
    lengthRef.current = lengthOf;
  });

  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(now - last, 100); // a background tab shouldn't skip a whole scene
      last = now;
      setClock(({ scene, t }) => {
        const next = t + dt;
        return next > lengthRef.current(scene) ? { scene: (scene + 1) % sceneCount, t: 0 } : { scene, t: next };
      });
    }, 30);
    return () => window.clearInterval(id);
  }, [running, sceneCount]);

  return clock;
}

/** Fades and lifts its children in the first time they scroll into view. */
export function Reveal({
  children,
  delay = 0,
  className = "",
  as: Tag = "div",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  as?: "div" | "section" | "li" | "article";
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  return (
    <Tag
      ref={ref as React.Ref<never>}
      data-shown={inView ? "" : undefined}
      className={`reveal ${className}`}
      style={{ "--delay": `${delay}ms` } as React.CSSProperties}
    >
      {children}
    </Tag>
  );
}
