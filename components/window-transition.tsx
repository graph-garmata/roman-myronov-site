"use client";

import { useEffect, useRef } from "react";
import {
  GROUND,
  RAY,
  RAY_W,
  clamp01,
  easeInOutCubic,
  measureFace,
  rayPath,
  rayStarts,
} from "@/components/preloader";

// Timeline, in seconds:
//  0. On a tap (or a keyboard press) there was no hover to build the house:
//     it goes up first.
//  1. The face's pattern opens inside the house's window, sector by sector,
//     clockwise — the preloader's sweep, at the window's size.
//  2. The route commits, unseen. The old page stays up as a still.
//  3. The window widens from there into a mask over the whole screen, Home
//     showing through it, while the pattern shrinks onto the figure's face.
//  4. A short fade hands over to the real (textured) face underneath.
const BUILD = 0.5;
const STAGGER = 0.05;
const RAY_DUR = 0.28;
const RAY_LAG = 0.06; // each black ray follows its white ground
const SWEEP_END = STAGGER * (rayStarts.length - 1) + RAY_LAG + RAY_DUR;
const HOLD = 0.1;
const OPEN_DUR = 1;
const LAND_DUR = 0.7;
const FADE_DUR = 0.25;
const EASE = "cubic-bezier(0.65, 0, 0.15, 1)"; // --ease
// Longest the screen may hold still for the figure to decode.
const MAX_DECODE = 400; // ms

// Home's own images, fetched during the sweep so they're there on arrival.
const ASSETS = ["/images/figure-cutout.webp", "/images/sky/sky.webp"];

/** Needs View Transitions, to show both pages at once. Without them, or with
 *  reduced motion, the curtain plays instead. */
export const canOpenWindow = () =>
  "startViewTransition" in document &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * WindowTransition — going Home by its button: the round window of the house
 * (.home-window) fills with the face's pattern, then opens onto Home.
 * `commit` navigates and resolves once Home is in the DOM.
 */
export default function WindowTransition({
  commit,
  onDone,
}: {
  commit: () => Promise<void>;
  onDone: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const groundRefs = useRef<(SVGPathElement | null)[]>([]);
  const rayRefs = useRef<(SVGPathElement | null)[]>([]);
  const cbs = useRef({ commit, onDone });
  cbs.current = { commit, onDone };

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const html = document.documentElement;
    const house = document.querySelector(".home-window");
    const built = !!house && getComputedStyle(house).visibility === "visible";
    const lead = built ? 0 : BUILD;
    html.dataset.goingHome = ""; // holds the house up if the pointer leaves
    ASSETS.forEach((src) => {
      new Image().src = src;
    });

    // Sectors are drawn past the edge of the 100-radius circle that clips
    // them, so their straight outer sides never show.
    const wedge = (el: SVGPathElement | null, from: number, width: number, t: number) => {
      const p = easeInOutCubic(clamp01(t / RAY_DUR));
      el?.setAttribute("d", p <= 0 ? "" : rayPath(100, 100, 115, from, from + width * p));
    };
    const draw = (e: number) =>
      rayStarts.forEach((a, k) => {
        // The ground overlaps its neighbour slightly, hiding the seam.
        wedge(groundRefs.current[k], a - RAY_W, RAY_W * 2 + 1, e - k * STAGGER);
        wedge(rayRefs.current[k], a, RAY_W, e - k * STAGGER - RAY_LAG);
      });

    const open = () => {
      // Home's preloader is for landing on it directly; this is its entrance.
      window.__homePreloaded = true;
      const box = root.getBoundingClientRect();
      let face = { cx: box.left + box.width / 2, cy: box.top + box.height / 2, r: box.width / 2 };

      const transition = document.startViewTransition(async () => {
        await cbs.current.commit();
        const figure = document.querySelector<HTMLImageElement>(".figure");
        if (!figure) return;
        await Promise.race([
          figure.decode().catch(() => {}),
          new Promise((r) => setTimeout(r, MAX_DECODE)),
        ]);
        face = measureFace(figure);
      });

      transition.ready
        .then(() => {
          // Measured again: a page with a scrollbar has just lost it.
          const b = root.getBoundingClientRect();
          const r = b.width / 2;
          const cx = b.left + r;
          const cy = b.top + r;
          const W = window.innerWidth;
          // The transition's own box also spans the browser's bars, where the
          // page may be showing less. On Android the address bar is on top, so
          // the page starts that much lower in it.
          const H = Math.max(
            window.innerHeight,
            parseFloat(getComputedStyle(html, "::view-transition").height) || 0
          );
          const top = /Android/.test(navigator.userAgent) ? H - window.innerHeight : 0;
          const cover =
            Math.hypot(Math.max(face.cx, W - face.cx), Math.max(face.cy, H - face.cy)) + 2 + top;
          html.animate(
            {
              clipPath: [
                `circle(${r}px at ${cx}px ${cy + top}px)`,
                `circle(${cover}px at ${face.cx}px ${face.cy + top}px)`,
              ],
            },
            {
              duration: OPEN_DUR * 1000,
              easing: EASE,
              fill: "both",
              pseudoElement: "::view-transition-new(root)",
            }
          );
          root.animate(
            {
              transform: [
                "none",
                `translate(${face.cx - cx}px, ${face.cy - cy}px) scale(${face.r / r})`,
              ],
            },
            { duration: LAND_DUR * 1000, easing: EASE, fill: "both" }
          );
          root.animate(
            { opacity: [1, 0] },
            { duration: FADE_DUR * 1000, delay: LAND_DUR * 1000, fill: "both" }
          );
        })
        .catch(() => {}); // skipped (e.g. a hidden tab): Home is simply there
      transition.finished.catch(() => {}).then(() => cbs.current.onDone());
    };

    let raf = 0;
    let opened = false;
    const finishSweep = () => {
      if (opened) return;
      opened = true;
      cancelAnimationFrame(raf);
      draw(SWEEP_END);
      open();
    };
    const t0 = performance.now();
    const tick = (now: number) => {
      const e = (now - t0) / 1000;
      if (e >= lead + SWEEP_END + HOLD) return finishSweep();
      draw(e - lead);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // Frames stall in a background tab; never let navigation hang on them.
    const fallback = setTimeout(finishSweep, (lead + SWEEP_END + HOLD) * 1000 + 400);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(fallback);
      delete html.dataset.goingHome;
    };
  }, []);

  return (
    <div ref={rootRef} className="window-transition" aria-hidden>
      <svg viewBox="0 0 200 200">
        {rayStarts.map((a, k) => (
          <path
            key={a}
            ref={(el) => {
              groundRefs.current[k] = el;
            }}
            fill={GROUND}
          />
        ))}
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
