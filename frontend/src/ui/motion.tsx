// Small motion helpers. Styles live in styles/motion.css; nothing here re-renders React while
// something is moving — positions are written straight to the element.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Scroll reveal. Every element with the class "reveal" inside the returned ref fades up the first
 * time it scrolls into view (set style={{ "--i": n }} on siblings to stagger them). Elements that are
 * added later — a list that arrives from the server — are picked up as well.
 */
export function useReveal<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const show = (el: Element) => {
      el.classList.add("is-in");
      // Once it has arrived, hand the element back to its normal styles (hover, press).
      const index = Number((el as HTMLElement).style.getPropertyValue("--i") || 0);
      window.setTimeout(() => el.classList.remove("reveal", "is-in"), 700 + index * 45);
    };
    if (typeof IntersectionObserver === "undefined") {
      root.querySelectorAll(".reveal").forEach(show);
      return;
    }
    const seen = new WeakSet<Element>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          io.unobserve(entry.target);
          show(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.05 },
    );
    const watch = () => root.querySelectorAll(".reveal:not(.is-in)").forEach((el) => { if (!seen.has(el)) { seen.add(el); io.observe(el); } });
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(root, { childList: true, subtree: true });
    return () => { io.disconnect(); mo.disconnect(); };
  }, []);
  return ref;
}

/** Fades the page area in, with a short rise, when the path changes. Nothing is re-mounted.
 *  Reduced motion keeps the fade and drops the movement. */
export function usePageFade<T extends HTMLElement>(path: string): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const el = ref.current;
    if (!el || typeof el.animate !== "function") return;
    const reduce = prefersReducedMotion();
    el.animate(
      reduce ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
      { duration: reduce ? 120 : 240, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    );
  }, [path]);
  return ref;
}

/** A small nudge on a counter (cart badge) whenever its number goes up. */
export function useCountBump<T extends HTMLElement>(count: number): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const last = useRef(count);
  useEffect(() => {
    const grew = count > last.current;
    last.current = count;
    const el = ref.current;
    if (!grew || !el) return;
    el.classList.remove("count-bump");
    void el.offsetWidth; // restart the animation if it is already running
    el.classList.add("count-bump");
  }, [count]);
  return ref;
}

/**
 * The sliding marker under a row of tabs. Returns a ref for the tab list; the marker element is
 * created here so the tab markup stays as it was.
 */
export function useTabMarker<T extends HTMLElement>(selectedKey: string, signature: string): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    let marker = list.querySelector<HTMLElement>(":scope > .tabs__marker");
    const fresh = !marker;
    if (!marker) {
      marker = document.createElement("span");
      marker.className = "tabs__marker";
      marker.setAttribute("aria-hidden", "true");
      list.appendChild(marker);
    }
    const place = (animate: boolean) => {
      const tab = list.querySelector<HTMLElement>('.tab[aria-selected="true"]');
      if (!tab || !marker) { list.classList.remove("tabs--marked"); return; }
      if (!animate) marker.style.transition = "none";
      marker.style.transform = `translateX(${tab.offsetLeft}px) scaleX(${Math.max(tab.offsetWidth, 1)})`;
      list.classList.add("tabs--marked");
      if (!animate) { void marker.offsetWidth; marker.style.transition = ""; }
    };
    place(!fresh);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(list);
    list.querySelectorAll(".tab").forEach((t) => ro.observe(t));
    return () => ro.disconnect();
  }, [selectedKey, signature]);
  return ref;
}

/** A picture that fades in once it has loaded, instead of popping into the page. */
export function FadeImg({ className = "", ...rest }: { src: string; alt: string; className?: string; width?: number; height?: number; loading?: "lazy" | "eager" }) {
  const [loaded, setLoaded] = useState(false);
  // A picture already in the browser's cache is complete before "load" can be heard.
  const ref = useCallback((el: HTMLImageElement | null) => { if (el?.complete && el.naturalWidth > 0) setLoaded(true); }, []);
  const done = () => setLoaded(true);
  return <img ref={ref} className={`fade-img${loaded ? " is-loaded" : ""}${className ? ` ${className}` : ""}`} onLoad={done} onError={done} {...rest} />;
}

const SWIPE_CLOSE_FRACTION = 0.35;
const SWIPE_CLOSE_VELOCITY = 0.5; // px per ms

/**
 * Swipe a right-hand drawer away with a finger. The sheet follows the finger; letting go past a third
 * of its width, or with a flick, closes it, otherwise it settles back. Vertical scrolling inside the
 * drawer is left alone.
 */
export function useDrawerSwipe(ref: RefObject<HTMLDialogElement | null>, enabled: boolean, onDismiss: () => void): void {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let startX = 0, startY = 0, lastX = 0, lastT = 0, velocity = 0;
    let state: "idle" | "pending" | "dragging" = "idle";
    let pointer = -1;

    const reset = () => {
      state = "idle";
      pointer = -1;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || state !== "idle") return;
      const target = e.target as HTMLElement | null;
      // Leave sliders and anything that scrolls sideways to their own gestures.
      if (target?.closest('input[type="range"], [data-no-swipe]')) return;
      state = "pending";
      pointer = e.pointerId;
      startX = lastX = e.clientX;
      startY = e.clientY;
      lastT = e.timeStamp;
      velocity = 0;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer || state === "idle") return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (state === "pending") {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (dx <= 0 || Math.abs(dx) < Math.abs(dy) * 1.4) { reset(); return; }
        state = "dragging";
        el.classList.remove("is-settling");
        el.classList.add("no-enter");
        try { el.setPointerCapture(pointer); } catch { /* the pointer is already gone */ }
      }
      const dt = e.timeStamp - lastT;
      if (dt > 0) velocity = 0.7 * velocity + 0.3 * ((e.clientX - lastX) / dt);
      lastX = e.clientX;
      lastT = e.timeStamp;
      el.style.transform = `translateX(${Math.max(0, dx)}px)`;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      if (state !== "dragging") { reset(); return; }
      const dx = Math.max(0, e.clientX - startX);
      const width = el.offsetWidth || 1;
      const close = e.type !== "pointercancel" && (dx > width * SWIPE_CLOSE_FRACTION || velocity > SWIPE_CLOSE_VELOCITY);
      reset();
      el.classList.add("is-settling");
      void el.offsetWidth;
      if (close) el.classList.add("is-swiped-out");
      el.style.transform = close ? "translateX(100%)" : "translateX(0px)";
      const done = () => {
        el.removeEventListener("transitionend", done);
        window.clearTimeout(timer);
        if (close) { el.dataset.swiped = "1"; dismiss.current(); }
        else { el.classList.remove("is-settling"); el.style.transform = ""; }
      };
      const timer = window.setTimeout(done, 320);
      el.addEventListener("transitionend", done);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [ref, enabled]);
}
