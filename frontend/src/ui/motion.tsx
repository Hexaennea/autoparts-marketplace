// Small motion helpers. Styles live in styles/motion.css; nothing here re-renders React while
// something is moving — positions are written straight to the element.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { lastViewTransitionAt } from "../lib/router";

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
    return root ? observeReveal(root) : undefined;
  }, []);
  return ref;
}

/**
 * Site-wide scroll reveal for a layout's <main>: anything matching `selector` (cards, product tiles)
 * is tagged "reveal" the first time it appears and fades up as it scrolls into view. Siblings that
 * arrive together are staggered a little.
 */
export function useAutoReveal(ref: RefObject<HTMLElement | null>, selector: string): void {
  useEffect(() => {
    const root = ref.current;
    return root ? observeReveal(root, selector) : undefined;
  }, [ref, selector]);
}

function observeReveal(root: HTMLElement, selector?: string): () => void {
  {
    const show = (el: Element) => {
      el.classList.add("is-in");
      // Once it has arrived, hand the element back to its normal styles (hover, press).
      const index = Number((el as HTMLElement).style.getPropertyValue("--i") || 0);
      window.setTimeout(() => el.classList.remove("reveal", "is-in"), 700 + index * 45);
    };
    if (typeof IntersectionObserver === "undefined") {
      root.querySelectorAll(".reveal").forEach(show);
      return () => undefined;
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
    const tagged = new WeakSet<Element>();
    const tag = () => {
      if (!selector) return;
      // Number each new batch per parent so a row of cards ripples in rather than landing at once.
      const batch = new Map<Element | null, number>();
      root.querySelectorAll(selector).forEach((el) => {
        if (tagged.has(el)) return;
        tagged.add(el);
        const n = batch.get(el.parentElement) ?? 0;
        batch.set(el.parentElement, n + 1);
        (el as HTMLElement).style.setProperty("--i", String(Math.min(n, 8)));
        el.classList.add("reveal");
      });
    };
    const watch = () => {
      tag();
      root.querySelectorAll(".reveal:not(.is-in)").forEach((el) => { if (!seen.has(el)) { seen.add(el); io.observe(el); } });
    };
    watch();
    let frame = 0;
    const mo = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; watch(); }); });
    mo.observe(root, { childList: true, subtree: true });
    return () => { io.disconnect(); mo.disconnect(); cancelAnimationFrame(frame); };
  }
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
    // The router already cross-faded this page with a view transition.
    if (performance.now() - lastViewTransitionAt() < 600) return;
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

/** A picture that fades in once it has loaded, instead of popping into the page. */
export function FadeImg({ className = "", ...rest }: { src: string; alt: string; className?: string; width?: number; height?: number; loading?: "lazy" | "eager" }) {
  const [loaded, setLoaded] = useState(false);
  // A picture already in the browser's cache is complete before "load" can be heard.
  const ref = useCallback((el: HTMLImageElement | null) => { if (el?.complete && el.naturalWidth > 0) setLoaded(true); }, []);
  const done = () => setLoaded(true);
  return <img ref={ref} className={`fade-img${loaded ? " is-loaded" : ""}${className ? ` ${className}` : ""}`} onLoad={done} onError={done} {...rest} />;
}

/* ---------------------------------------------------------------------------------------------
   Springs. Anything a finger can grab moves on a spring rather than a fixed-length animation: a
   spring starts from where the thing is on screen right now, carries the finger's speed, and can be
   caught and sent somewhere else at any moment without a jump.
   Two numbers describe it (as Apple does): damping (1 = settles without overshoot, lower = bouncier)
   and response (roughly how many seconds it takes to get there).
   --------------------------------------------------------------------------------------------- */

export interface SpringOptions {
  /** Starting speed in units per second, usually the finger's speed when it let go. */
  velocity?: number;
  /** 1 = no overshoot (the default for interface movement); about 0.8 only after a flick. */
  damping?: number;
  /** Seconds, roughly the time to arrive. Lower is snappier. */
  response?: number;
  onUpdate: (value: number) => void;
  onComplete?: () => void;
}

export interface SpringAnimation {
  stop: () => void;
  readonly value: number;
  readonly velocity: number;
  readonly done: boolean;
}

export function animateSpring(from: number, to: number, opts: SpringOptions): SpringAnimation {
  const response = Math.max(opts.response ?? 0.35, 0.05);
  const damping = opts.damping ?? 1;
  const stiffness = (2 * Math.PI / response) ** 2;
  const friction = (4 * Math.PI * damping) / response;
  let x = from;
  let v = opts.velocity ?? 0;
  let done = false;
  let frame = 0;
  let last = 0;
  const finish = () => {
    done = true;
    x = to;
    v = 0;
    opts.onUpdate(to);
    opts.onComplete?.();
  };
  const step = (now: number) => {
    if (done) return;
    const dt = last ? Math.min((now - last) / 1000, 0.064) : 1 / 60;
    last = now;
    // Small fixed steps keep a stiff spring stable however long the frame was.
    const n = Math.max(1, Math.ceil(dt / 0.004));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = -stiffness * (x - to) - friction * v;
      v += a * h;
      x += v * h;
    }
    if (Math.abs(x - to) < 0.5 && Math.abs(v) < 20) { finish(); return; }
    opts.onUpdate(x);
    frame = requestAnimationFrame(step);
  };
  // Reduced motion or a hidden tab: arrive at once.
  if (prefersReducedMotion() || document.visibilityState !== "visible" || from === to) finish();
  else frame = requestAnimationFrame(step);
  return {
    stop: () => { if (!done) { done = true; cancelAnimationFrame(frame); } },
    get value() { return x; },
    get velocity() { return v; },
    get done() { return done; },
  };
}

/** Where a flick would come to rest, like scroll deceleration (Apple's projection). Velocity in px/s. */
export function projectMomentum(velocity: number, decelerationRate = 0.998): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/** Past an edge the element follows less and less, so the edge feels soft rather than frozen. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** The horizontal position the element is showing right now, mid-animation included. */
function shownX(el: HTMLElement): number {
  const t = getComputedStyle(el).transform;
  if (!t || t === "none" || typeof DOMMatrixReadOnly === "undefined") return 0;
  try { return new DOMMatrixReadOnly(t).m41; } catch { return 0; }
}

export interface SwipeDismissOptions {
  enabled: boolean;
  /** The screen edge the panel is attached to, and leaves through. */
  side: "left" | "right";
  onDismiss: () => void;
  /** How open the panel is while a finger or spring moves it (1 = fully open); null when it is back to its styles. */
  onProgress?: (open: number | null) => void;
}

/**
 * Swipe a side panel (drawer, mobile menu) away with a finger.
 * - The panel stays glued to the finger from where it was grabbed, including mid-animation: a panel
 *   that is still sliding can be caught and thrown again.
 * - Pulling it the wrong way meets soft resistance instead of a hard stop.
 * - On release the finger's speed is projected forward: a flick closes it even from a short drag,
 *   and the spring carries on at the finger's speed so there is no seam between drag and animation.
 * Vertical scrolling inside the panel, sliders and [data-no-swipe] areas are left alone.
 */
export function useSwipeDismiss(ref: RefObject<HTMLElement | null>, opts: SwipeDismissOptions): void {
  const cb = useRef(opts);
  cb.current = opts;
  const { enabled, side } = opts;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const dir = side === "right" ? 1 : -1; // screen direction the panel leaves in
    let state: "idle" | "pending" | "dragging" = "idle";
    let pointer = -1;
    let startX = 0, startY = 0, base = 0, offset = 0;
    let samples: { x: number; t: number }[] = [];
    let anim: SpringAnimation | null = null;
    let swallowClick = false;

    const size = () => el.offsetWidth || 1;
    // offset: how far the panel has moved towards its edge, in px (0 = open).
    const paint = (value: number) => {
      offset = value;
      el.style.transform = `translateX(${dir * value}px)`;
      const open = 1 - Math.min(1, Math.max(0, value / size()));
      el.style.setProperty("--swipe-open", String(open));
      cb.current.onProgress?.(open);
    };
    const hold = () => {
      el.style.transition = "none";
      el.classList.add("no-enter");
    };
    const letGo = () => {
      el.style.transition = "";
      el.style.transform = "";
      el.style.removeProperty("--swipe-open");
      cb.current.onProgress?.(null);
    };
    const startDrag = (from: number) => {
      state = "dragging";
      base = from;
      hold();
      try { el.setPointerCapture(pointer); } catch { /* the pointer is already gone */ }
    };
    const velocity = () => {
      if (samples.length < 2) return 0;
      const a = samples[0]!, b = samples[samples.length - 1]!;
      return b.t > a.t ? ((b.x - a.x) * dir * 1000) / (b.t - a.t) : 0;
    };
    const record = (e: PointerEvent) => {
      samples.push({ x: e.clientX, t: e.timeStamp });
      while (samples.length > 2 && e.timeStamp - samples[0]!.t > 100) samples.shift();
    };

    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || state !== "idle") return;
      if ((e.target as HTMLElement | null)?.closest('input[type="range"], [data-no-swipe]')) return;
      pointer = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      samples = [{ x: e.clientX, t: e.timeStamp }];
      if (anim && !anim.done) {
        // Caught while it was still moving: stop it where it is and follow the finger from there.
        anim.stop();
        anim = null;
        el.classList.remove("is-swiped-out");
        startDrag(offset);
        return;
      }
      state = "pending";
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer || state === "idle") return;
      if (state === "pending") {
        const dx = (e.clientX - startX) * dir;
        const dy = e.clientY - startY;
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (dx <= 0 || Math.abs(dx) < Math.abs(dy) * 1.4) { state = "idle"; pointer = -1; return; }
        // Start from what is on screen (an entrance may still be playing), and from this point of the
        // finger, so the panel does not jump by the 10px it took to decide.
        startX = e.clientX;
        startDrag(dir * shownX(el));
      }
      record(e);
      let next = base + (e.clientX - startX) * dir;
      if (next < 0) next = -rubberband(-next, size());
      paint(next);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      const wasDragging = state === "dragging";
      state = "idle";
      pointer = -1;
      if (!wasDragging) return;
      // The lifted finger must not also "click" the backdrop and close the panel by accident.
      swallowClick = true;
      window.setTimeout(() => { swallowClick = false; }, 80);
      const v = e.type === "pointercancel" ? 0 : velocity();
      const width = size();
      const close = e.type !== "pointercancel" && offset + projectMomentum(v) > width / 2;
      if (close) el.classList.add("is-swiped-out");
      anim = animateSpring(offset, close ? width : 0, {
        velocity: v,
        damping: 1,
        response: close ? 0.28 : 0.34,
        onUpdate: paint,
        onComplete: () => {
          anim = null;
          if (close) {
            // Left where it is (off screen); the owner closes it and the cleanup below tidies up.
            el.dataset.swiped = "1";
            cb.current.onDismiss();
          } else {
            letGo();
          }
        },
      });
    };
    const click = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("click", click, true);
      anim?.stop();
      anim = null;
      letGo();
    };
  }, [ref, enabled, side]);
}

/** A right-hand drawer (<Dialog drawer>) that can be swiped away. */
export function useDrawerSwipe(ref: RefObject<HTMLDialogElement | null>, enabled: boolean, onDismiss: () => void): void {
  useSwipeDismiss(ref, { enabled, side: "right", onDismiss });
}

const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/**
 * Tab switch: the panel under the tab strip fades out quickly, the new tab is chosen, and the panel
 * slides up and fades back in. When the new rows arrive a moment later (from the server) they get the
 * same gentle entrance. Reduced motion: the change happens at once.
 */
export function swapTabContent(tablist: HTMLElement | null, change: () => void): void {
  if (!tablist || prefersReducedMotion() || typeof tablist.animate !== "function" || document.visibilityState !== "visible") { change(); return; }
  const panels = tabPanels(tablist);
  if (!panels.length) { change(); return; }
  const outs = panels.map((p) => p.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(4px)" }], { duration: 110, easing: "ease-in", fill: "forwards" }));
  const enter = () => panels.forEach((p) => p.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: EASE }));
  // The switch must never wait on the animation: a timer backs up the "finished" promise.
  let switched = false;
  const go = () => {
    if (switched) return;
    switched = true;
    change();
    nextFrame(() => {
      outs.forEach((a) => a.cancel());
      enter();
      // New rows from the server: one more soft entrance, then stop listening.
      let done = false;
      const mo = new MutationObserver(() => { if (done) return; done = true; mo.disconnect(); requestAnimationFrame(enter); });
      panels.forEach((p) => mo.observe(p, { childList: true, subtree: true }));
      window.setTimeout(() => { done = true; mo.disconnect(); }, 2500);
    });
  };
  Promise.all(outs.map((a) => a.finished.catch(() => undefined))).then(go);
  window.setTimeout(go, 160);
}

/** Next animation frame, or a short timer if frames are paused (background tab). Runs once. */
function nextFrame(fn: () => void): void {
  let ran = false;
  const run = () => { if (!ran) { ran = true; fn(); } };
  requestAnimationFrame(run);
  window.setTimeout(run, 50);
}

/** What a tab strip controls: the elements after it, or after its wrapper when it sits in a header. */
function tabPanels(tablist: HTMLElement): HTMLElement[] {
  let node: HTMLElement | null = tablist;
  for (let level = 0; node && level < 3; level++, node = node.parentElement) {
    const after: HTMLElement[] = [];
    for (let s = node.nextElementSibling; s; s = s.nextElementSibling) {
      if (s instanceof HTMLElement && !s.matches("dialog, .tabs, [role=tablist]")) after.push(s);
    }
    if (after.length) return after;
    if (node.parentElement?.matches("main, .portal__content, .store-main")) break;
  }
  return [];
}

/** Position and size of `el` inside `container`, ignoring transforms (a pressed, scaled tab still measures true). */
function boxWithin(el: HTMLElement, container: HTMLElement): { x: number; y: number; w: number; h: number } {
  let x = 0, y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== container) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  if (node !== container) {
    // The container is not a positioning parent: fall back to what is on screen.
    const r = el.getBoundingClientRect(), c = container.getBoundingClientRect();
    x = r.left - c.left - container.clientLeft + container.scrollLeft;
    y = r.top - c.top - container.clientTop + container.scrollTop;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

type Axis = "x" | "y" | "w" | "h";

/**
 * The marker that shows which tab is chosen (an underline, a pill, a ring) travels from the old tab
 * to the new one on springs (position and size each on their own) instead of jumping. Choosing again
 * while it is still moving sends it on from where it is, at the speed it has. It appears in place the
 * first time, follows size changes (text size, language, counts) without animating, and fades away
 * when nothing in the row is chosen. Reduced motion: it moves at once.
 *
 * The marker is a <span class="slide-ind {className}"> added as the first child of the returned ref's
 * element; it covers the chosen item's box, so CSS draws whatever shape is wanted inside it. The
 * container must be position: relative. `selector` finds the chosen item inside the container. Pass
 * `ref` to use a ref the container already has.
 */
export function useSlidingIndicator<T extends HTMLElement>(
  activeKey: string,
  { selector, className, signature = "", ref: given }: { selector: string; className: string; signature?: string; ref?: RefObject<T | null> },
): RefObject<T | null> {
  const own = useRef<T | null>(null);
  const ref = given ?? own;
  const state = useRef<{ box: Record<Axis, number>; anims: Partial<Record<Axis, SpringAnimation>>; shown: boolean }>({
    box: { x: 0, y: 0, w: 0, h: 0 }, anims: {}, shown: false,
  });
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const s = state.current;
    let ind = host.querySelector<HTMLElement>(":scope > .slide-ind");
    if (!ind) {
      ind = document.createElement("span");
      ind.className = `slide-ind ${className}`;
      ind.setAttribute("aria-hidden", "true");
      host.prepend(ind);
    }
    const el = ind;
    const paint = () => {
      const b = s.box;
      el.style.transform = `translate(${b.x}px, ${b.y}px)`;
      el.style.width = `${Math.max(b.w, 0)}px`;
      el.style.height = `${Math.max(b.h, 0)}px`;
    };
    const moving = () => Object.values(s.anims).some((a) => a && !a.done);
    const stopAll = () => { Object.values(s.anims).forEach((a) => a?.stop()); s.anims = {}; };
    const place = (animate: boolean) => {
      const item = host.querySelector<HTMLElement>(selector);
      if (!item) {
        stopAll();
        s.shown = false;
        host.classList.remove("has-ind");
        return;
      }
      const to = boxWithin(item, host);
      host.classList.add("has-ind");
      if (!animate || !s.shown) {
        stopAll();
        s.box = { ...to };
        s.shown = true;
        paint();
        return;
      }
      (Object.keys(to) as Axis[]).forEach((k) => {
        const prev = s.anims[k];
        const velocity = prev && !prev.done ? prev.velocity : 0;
        prev?.stop();
        s.anims[k] = animateSpring(s.box[k], to[k], { velocity, damping: 1, response: 0.34, onUpdate: (v) => { s.box[k] = v; paint(); } });
      });
    };
    place(true);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (!moving()) place(false); });
    ro.observe(host);
    host.querySelectorAll(":scope > *:not(.slide-ind)").forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [activeKey, signature, selector, className, ref]);
  useEffect(() => () => { Object.values(state.current.anims).forEach((a) => a?.stop()); }, []);
  return ref;
}
