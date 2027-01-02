"use client";

import { useEffect, useRef } from "react";
import { GROUND, RAY, RAY_W, measureFace, rayStarts } from "@/components/preloader";

// Timeline:
//  1. The house is up already if Home was hovered. On a tap or a key press it
//     builds first.
//  2. A still copy of the page is laid over it, unseen, and the route commits
//     underneath: Home loads while the still keeps the old page on screen.
//  3. Meanwhile the face's pattern opens inside the house's window, sector by
//     sector, clockwise — the preloader's sweep, at the window's size.
//  4. The window widens from there into a mask over the whole screen, Home
//     showing through it, while the pattern shrinks onto the figure's face.
//  5. A short fade hands over to the real (textured) face underneath.
//
// This is done with a copy rather than the View Transitions API because in
// Safari that showed black frames between the two pages, and froze the screen
// while the route loaded.

// In seconds:
const STAGGER = 0.05;
const RAY_DUR = 0.28;
const RAY_LAG = 0.06; // each black ray follows its white ground
const PARK = 3; // degrees clear of its slot a wedge waits, so no edge shows
const SWEEP_END = STAGGER * (rayStarts.length - 1) + RAY_LAG + RAY_DUR;
const HOLD = 0.1;
const OPEN_DUR = 1;
const LAND_DUR = 0.7;
const FADE_DUR = 0.25;
const EASE = "cubic-bezier(0.65, 0, 0.15, 1)"; // --ease
// How long the still gets to paint before it's shown, in ms.
const STILL_PAINT = 120;
// Longest to hold the finished pattern for Home's figure and clouds, in ms.
const MAX_WAIT = 800;

// Home's own images, fetched from the start so they're there on arrival.
const ASSETS = ["/images/figure-cutout.webp", "/images/sky/sky.webp"];

/** Home waits for this event to start its labels' reveal when it's arriving
 *  under the window (see html[data-going-home]), so they draw in as it opens. */
export const HOME_OPEN_EVENT = "home:open";

/** With reduced motion the plain curtain plays instead. */
export const canOpenWindow = () =>
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// Frames stall in a background tab; never let navigation hang on them.
const frame = () =>
  Promise.race([new Promise<void>((r) => requestAnimationFrame(() => r())), wait(100)]);
const settled = (animations: Animation[], cap: number) =>
  Promise.race([Promise.allSettled(animations.map((a) => a.finished)), wait(cap)]);

/** A film's current frame (or its poster), standing in for it in the still. */
function stillOfVideo(video: HTMLVideoElement) {
  if (video.readyState >= 2 && video.videoWidth) {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, (video.offsetWidth * 2) / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  const img = new Image();
  if (video.poster) img.src = video.poster;
  return img;
}

/** A frozen copy of the page as it looks right now, fixed over the screen. */
async function layStill() {
  const width = document.documentElement.clientWidth;
  const still = document.createElement("div");
  still.className = "window-still";
  still.setAttribute("aria-hidden", "true");
  still.inert = true;
  still.style.width = `${width}px`;
  const page = document.createElement("div");
  page.style.cssText = `position:absolute;left:0;top:${-window.scrollY}px;width:100%`;
  still.appendChild(page);

  const pictures: HTMLImageElement[] = [];
  for (const el of Array.from(document.body.children)) {
    if (el.matches("script, style, nextjs-portal, .curtain, .window-transition, .window-still"))
      continue;
    const copy = el.cloneNode(true) as HTMLElement;
    const media = "img, video, canvas";
    const from = el.querySelectorAll<HTMLElement>(media);
    const to = copy.querySelectorAll<HTMLElement>(media);
    from.forEach((source, i) => {
      let target = to[i];
      const box = source.getBoundingClientRect();
      const seen = box.bottom > 0 && box.top < window.innerHeight && box.width > 0;
      if (source instanceof HTMLVideoElement) {
        (target as HTMLVideoElement).replaceChildren();
        const stand = seen ? stillOfVideo(source) : document.createElement("canvas");
        stand.className = source.className;
        stand.style.cssText = source.style.cssText;
        stand.style.boxShadow = getComputedStyle(source).boxShadow;
        target.replaceWith(stand);
        target = stand;
      } else if (source instanceof HTMLCanvasElement) {
        (target as HTMLCanvasElement).getContext("2d")?.drawImage(source, 0, 0);
      }
      if (target instanceof HTMLImageElement) {
        if (seen) {
          target.loading = "eager";
          target.decoding = "sync";
          pictures.push(target);
        } else {
          target.removeAttribute("srcset");
          target.removeAttribute("src");
        }
      }
      // Whatever it ends up holding, it takes up exactly the same room.
      target.style.width = `${source.offsetWidth}px`;
      target.style.height = `${source.offsetHeight}px`;
    });
    page.appendChild(copy);
  }

  // Shown only once it has really been drawn, so laying it is invisible. It
  // has to be drawn to get there — near-transparent rather than hidden — as
  // Safari needs a few frames to apply the blend modes in a new layer.
  still.style.opacity = "0.001";
  document.body.appendChild(still);
  await Promise.race([
    Promise.allSettled(pictures.map((img) => img.decode())),
    wait(300),
  ]);
  await wait(STILL_PAINT);
  await frame();
  still.style.opacity = "";
  await frame();
  await frame();
  return still;
}

/** A slot `turn` degrees wide, clockwise of `from` (0 = 12 o'clock), and a
 *  wedge of the same shape that swings into it. Drawn past the edge of the
 *  circle that clips them, so the straight outer sides never show. */
function Wedge({
  kind,
  color,
  from,
  turn,
}: {
  kind: string;
  color: string;
  from: number;
  turn: number;
}) {
  const at = (deg: number) => {
    const t = (deg * Math.PI) / 180;
    return `${(50 + 58 * Math.sin(t)).toFixed(3)}% ${(50 - 58 * Math.cos(t)).toFixed(3)}%`;
  };
  const clipPath = `polygon(50% 50%, ${at(from)}, ${at(from + turn)})`;
  return (
    <span style={{ clipPath }}>
      <span className={kind} data-turn={turn} style={{ clipPath, background: color }} />
    </span>
  );
}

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
  const cbs = useRef({ commit, onDone });
  cbs.current = { commit, onDone };

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const html = document.documentElement;
    let cancelled = false;
    let still: HTMLElement | null = null;
    let home: HTMLElement | null = null;
    let opening: Animation | null = null;

    // Each wedge swings into its own slot. Transforms only, so the browser's
    // compositor runs them: they stay smooth while Home mounts underneath,
    // which keeps the page's own thread busy for a few hundred ms.
    const sweep = async () => {
      const turnOf = (el: Element) => Number((el as HTMLElement).dataset.turn);
      const turn = (el: Element, k: number, lag: number) =>
        el.animate(
          { transform: [`rotate(${-(turnOf(el) + PARK)}deg)`, "rotate(0deg)"] },
          {
            delay: (k * STAGGER + lag) * 1000,
            duration: RAY_DUR * 1000,
            easing: "cubic-bezier(0.65, 0, 0.35, 1)",
            fill: "both",
          }
        );
      const wedges = [
        ...Array.from(root.querySelectorAll(".is-ground"), (el, k) => turn(el, k, 0)),
        ...Array.from(root.querySelectorAll(".is-ray"), (el, k) => turn(el, k, RAY_LAG)),
      ];
      root.style.visibility = "visible";
      // A slow device may start them late: wait for the real end, and never
      // open on a half-drawn pattern.
      await settled(wedges, SWEEP_END * 1000 + 1500);
      wedges.forEach((w) => w.finish());
      await wait(HOLD * 1000);
    };

    // Home's figure decoded and its clouds drawn, so neither pops in.
    const dressed = async (el: HTMLElement) => {
      await el.querySelector<HTMLImageElement>(".figure")?.decode().catch(() => {});
      while (!cancelled && !el.querySelector(".sky__clouds.is-ready, .sky.is-still")) await frame();
    };

    const open = async (el: HTMLElement) => {
      const figure = el.querySelector<HTMLElement>(".figure");
      if (!figure) return;
      const face = measureFace(figure);
      const b = root.getBoundingClientRect();
      const r = b.width / 2;
      const cx = b.left + r;
      const cy = b.top + r;
      const W = el.clientWidth;
      const H = el.clientHeight;
      const cover =
        Math.hypot(Math.max(face.cx, W - face.cx), Math.max(face.cy, H - face.cy)) + 2;
      // Home comes up over the still, cut down to the window, and widens.
      opening = el.animate(
        {
          clipPath: [
            `circle(${r}px at ${cx}px ${cy}px)`,
            `circle(${cover}px at ${face.cx}px ${face.cy}px)`,
          ],
        },
        { duration: OPEN_DUR * 1000, easing: EASE, fill: "both" }
      );
      el.style.zIndex = "9999"; // over .window-still, under the pattern
      window.dispatchEvent(new Event(HOME_OPEN_EVENT));
      const landing = root.animate(
        {
          transform: [
            "none",
            `translate(${face.cx - cx}px, ${face.cy - cy}px) scale(${face.r / r})`,
          ],
        },
        { duration: LAND_DUR * 1000, easing: EASE, fill: "both" }
      );
      const fade = root.animate(
        { opacity: [1, 0] },
        { duration: FADE_DUR * 1000, delay: LAND_DUR * 1000, fill: "both" }
      );
      await settled([opening, landing, fade], OPEN_DUR * 1000 + 500);
    };

    const run = async () => {
      // Already past the strict-mode rehearsal once this resolves.
      await Promise.resolve();
      if (cancelled) return;
      html.dataset.goingHome = ""; // builds the house, or holds it up
      ASSETS.forEach((src) => {
        new Image().src = src;
      });
      await settled(
        [".home-house", ".home-window"].flatMap(
          (s) => document.querySelector(s)?.getAnimations() ?? []
        ),
        900
      );
      if (cancelled) return;
      const swept = sweep();
      still = await layStill();
      if (cancelled) return still.remove();
      // Home's preloader is for landing on it directly; this is its entrance.
      window.__homePreloaded = true;
      await cbs.current.commit();
      home = document.querySelector<HTMLElement>(".home");
      await swept;
      if (home && !cancelled) {
        await Promise.race([dressed(home), wait(MAX_WAIT)]);
        if (!cancelled) await open(home);
      }
      if (!cancelled) cbs.current.onDone();
    };
    run();

    return () => {
      cancelled = true;
      window.dispatchEvent(new Event(HOME_OPEN_EVENT)); // never leave it waiting
      if (home) home.style.zIndex = "";
      opening?.cancel();
      still?.remove();
      delete html.dataset.goingHome;
    };
  }, []);

  return (
    <div ref={rootRef} className="window-transition" aria-hidden>
      {/* The ground overlaps its neighbour slightly, hiding the seam. */}
      {rayStarts.map((a) => (
        <Wedge key={`g${a}`} kind="is-ground" color={GROUND} from={a - RAY_W} turn={RAY_W * 2 + 1} />
      ))}
      {rayStarts.map((a) => (
        <Wedge key={`r${a}`} kind="is-ray" color={RAY} from={a} turn={RAY_W} />
      ))}
    </div>
  );
}
