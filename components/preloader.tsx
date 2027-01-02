"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

// The figure's face (public/images/figure-cutout.webp, 2414×3248): a white
// disc with 9 black rays, measured off the image. Rays are 20° wide every
// 40°, the first starting 20° clockwise of 12 o'clock.
const FIG_W = 2414;
const FIG_H = 3248;
const FACE_X = 1164.5 / FIG_W;
const FACE_Y = 624.5 / FIG_H;
const FACE_R = 216 / FIG_H;
export const RAY_W = 20;
export const rayStarts = Array.from({ length: 9 }, (_, k) => 20 + 40 * k);

// Colours of the face itself: its white, and the mean of its (grainy) black.
export const GROUND = "#ffffff";
export const RAY = "#181818";

/** The face's centre and radius on screen. Taken from the figure's CSS height
 *  and its known aspect, so it's right even before the image has loaded (when
 *  its rendered width is still 0). */
export function measureFace(img: HTMLElement) {
  const b = img.getBoundingClientRect();
  const w = (b.height * FIG_W) / FIG_H;
  return {
    cx: b.left + b.width / 2 + (FACE_X - 0.5) * w,
    cy: b.top + FACE_Y * b.height,
    r: FACE_R * b.height,
  };
}

/** A wedge spanning a1→a2 degrees clockwise from 12 o'clock. */
export function rayPath(cx: number, cy: number, R: number, a1: number, a2: number) {
  const pt = (a: number) => {
    const t = (a * Math.PI) / 180;
    return `${(cx + R * Math.sin(t)).toFixed(2)} ${(cy - R * Math.cos(t)).toFixed(2)}`;
  };
  return `M${cx.toFixed(2)} ${cy.toFixed(2)}L${pt(a1)}L${pt(a2)}Z`;
}

// Timeline, in seconds:
//  1. The rays open one by one, sweeping clockwise round the face's centre
//     — each from its counterclockwise edge to its full width (the eye's
//     blackout wedges, played the other way) — until the pattern fills the
//     screen.
//  2. Held there until the page's assets are in.
//  3. The whole pattern scales down, as a circle, onto the face.
//  4. A short fade hands over to the real (textured) face underneath.
const RAY_START = 0.15;
const RAY_STAGGER = 0.065;
const RAY_DUR = 0.3;
const FILL_END = RAY_START + RAY_STAGGER * (rayStarts.length - 1) + RAY_DUR;
const HOLD = 0.15;
const SHRINK_DUR = 0.9;
const FADE_DUR = 0.25;
// Home's label reveal starts this far into the shrink, so it's drawing in
// as the circle rushes past the labels and lands.
const REVEAL_AT = 0.5;
// Never wait longer than this for assets.
const MAX_WAIT = 4;

export const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
// The shrink accelerates all the way and lands on the face at full speed,
// with no slow-down — the eye's blackout disc (easeInCubic), played in
// reverse.
const easeInCubic = (t: number) => t * t * t;
export const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

declare global {
  interface Window {
    __homePreloaded?: boolean;
  }
}

/** True only for Home's first render on a fresh page load — not when Home
 *  is reached by an in-site navigation. Matches the server render (which
 *  always includes the preloader), so hydration stays consistent. */
export function useFirstLoad() {
  const [first] = useState(
    () => typeof window === "undefined" || !window.__homePreloaded
  );
  return first;
}

/**
 * Preloader — Home's first-load cover. Rendered white from the server so
 * nothing shows before it; the rays and the shrink are driven by one rAF
 * timeline centred on the figure's face, measured live from `figureRef`.
 */
export default function Preloader({
  figureRef,
  onReveal,
  onDone,
}: {
  figureRef: RefObject<HTMLImageElement | null>;
  onReveal: () => void;
  onDone: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const rayRefs = useRef<(SVGPathElement | null)[]>([]);
  const cbs = useRef({ onReveal, onDone });
  cbs.current = { onReveal, onDone };

  useEffect(() => {
    window.__homePreloaded = true;
    const root = rootRef.current;
    const svg = svgRef.current;
    if (!root || !svg) return;

    const measure = () => {
      const W = root.clientWidth;
      const H = root.clientHeight;
      const img = figureRef.current;
      const { cx, cy, r } = img ? measureFace(img) : { cx: W / 2, cy: H * 0.35, r: 40 };
      const cover = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) + 2;
      return { W, H, cx, cy, r, cover };
    };

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Assets: the figure (its face is what the circle lands on) and fonts.
    let ready = false;
    let readyAt = 0;
    const t0 = performance.now();
    const markReady = () => {
      if (ready) return;
      ready = true;
      readyAt = (performance.now() - t0) / 1000;
    };
    const img = figureRef.current;
    const imgReady =
      img && !img.complete
        ? new Promise<void>((res) => {
            img.addEventListener("load", () => res(), { once: true });
            img.addEventListener("error", () => res(), { once: true });
          })
        : Promise.resolve();
    const fontsReady = "fonts" in document ? document.fonts.ready.then(() => {}) : Promise.resolve();
    Promise.all([imgReady, fontsReady]).then(markReady);
    const waitCap = setTimeout(markReady, MAX_WAIT * 1000);

    let shrinkStart = -1;
    let revealed = false;
    let finished = false;
    let raf = 0;

    const reveal = () => {
      if (revealed) return;
      revealed = true;
      cbs.current.onReveal();
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      reveal();
      cbs.current.onDone();
    };

    const tick = (now: number) => {
      const e = (now - t0) / 1000;
      const g = measure();
      svg.setAttribute("viewBox", `0 0 ${g.W} ${g.H}`);

      if (reduced) {
        // No sweep or shrink: the plain ground fades straight off.
        if (ready && shrinkStart < 0) shrinkStart = e;
        if (shrinkStart >= 0) {
          reveal();
          const f = clamp01((e - shrinkStart) / FADE_DUR);
          root.style.opacity = String(1 - f);
          if (f >= 1) return finish();
        }
        raf = requestAnimationFrame(tick);
        return;
      }

      // Long enough that a ray's narrowest point still reaches past the
      // farthest corner.
      const R = g.cover * 1.1;
      rayStarts.forEach((a1, k) => {
        const el = rayRefs.current[k];
        if (!el) return;
        const p = easeInOutCubic(clamp01((e - RAY_START - k * RAY_STAGGER) / RAY_DUR));
        el.setAttribute("d", p <= 0 ? "" : rayPath(g.cx, g.cy, R, a1, a1 + RAY_W * p));
      });

      if (shrinkStart < 0 && ready && e >= FILL_END + HOLD) {
        shrinkStart = Math.max(e, readyAt);
      }
      if (shrinkStart >= 0) {
        const s = easeInCubic(clamp01((e - shrinkStart) / SHRINK_DUR));
        const r = g.cover + (g.r - g.cover) * s;
        root.style.clipPath = `circle(${r.toFixed(2)}px at ${g.cx.toFixed(2)}px ${g.cy.toFixed(2)}px)`;
        if (e - shrinkStart >= REVEAL_AT) reveal();
        const fadeT = (e - shrinkStart - SHRINK_DUR) / FADE_DUR;
        if (fadeT > 0) {
          root.style.pointerEvents = "none";
          root.style.opacity = String(1 - clamp01(fadeT));
          if (fadeT >= 1) return finish();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    // rAF is paused in a background tab: never leave the page covered.
    const fallback = setTimeout(
      finish,
      (MAX_WAIT + HOLD + SHRINK_DUR + FADE_DUR + 1) * 1000
    );

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(waitCap);
      clearTimeout(fallback);
    };
  }, [figureRef]);

  return (
    <div ref={rootRef} className="preloader" style={{ background: GROUND }} aria-hidden>
      <svg ref={svgRef} preserveAspectRatio="none">
        {rayStarts.map((a, k) => (
          <path
            key={a}
            ref={(el) => {
              rayRefs.current[k] = el;
            }}
            fill={RAY}
          />
        ))}
      </svg>
    </div>
  );
}
