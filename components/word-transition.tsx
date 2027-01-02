"use client";

import { useEffect, useRef } from "react";
import { glyphs, UNITS_PER_EM } from "@/lib/glyphs";

// The motion: the page name slides into one corner at header size (the one
// nearest the link that was clicked), then streams to the opposite corner,
// every letter stretching across the screen on its way. There the whole word
// lands and slides off the edge: the arrival, played backwards.
//
// It's one wave, not a sequence: each letter makes a single long move and the
// next follows slightly behind, so most of the word is in flight at once. A
// letter's right edge and the next one's left edge are the same moving line,
// which keeps them side by side without overlapping. Within a letter, height
// runs ahead of width while growing and behind it while shrinking. The
// letter facing the far corner leads: the first when heading left, the last
// when heading right.
//
// It all plays inside the page's margins (the overlay's padding), so the word
// starts and lands where the pages' own type sits, never on the screen's edge.
const RISE = 0.3; // seconds: the word sliding into its corner, and out at the end
const START = 0.2; // seconds: the wave sets off as the rise settles
const TRAVEL = 0.5; // seconds: one edge's move from corner to corner
// Seconds between one letter and the next. Smaller = more letters sharing the
// screen; larger = each fills more of it, but they start to take turns.
const OFFSET = 0.15;
const AXIS_OFFSET = 0.2; // seconds between a letter's height and its width
// Long names tighten the offset so the wave's tail never outlasts this.
const MAX_OFFSETS = 1.375; // seconds

const GROUND = "#000000"; // the overlay's own colour, as in .word-transition

const TRACKING_EM = -0.03; // --track, as in the site's headers

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 4);
const easeInOut = (t: number) => (t < 0.5 ? 8 * t ** 4 : 1 - 8 * (1 - t) ** 4);

// A letter's ink box, in ems: x from the word's left ink edge, y from the
// baseline (up and down both positive). `bearing` is pen origin → ink left.
type Glyph = {
  char: string;
  path: string | null; // null: not in lib/glyphs, drawn as live text instead
  left: number;
  right: number;
  up: number;
  down: number;
  bearing: number;
};

// Shapes come from lib/glyphs; only the spacing (advances and kerning) is
// measured from the font itself.
function measure(label: string, fontFamily: string): Glyph[] {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return [];
  ctx.font = `400 ${UNITS_PER_EM}px ${fontFamily}`;
  const chars = Array.from(label);
  const list = chars.flatMap((char, i) => {
    const m = ctx.measureText(char);
    const [box, path] = glyphs[char] ?? [
      [
        -m.actualBoundingBoxLeft,
        -m.actualBoundingBoxDescent,
        m.actualBoundingBoxRight,
        m.actualBoundingBoxAscent,
      ],
      null,
    ];
    const [x0, y0, x1, y1] = box.map((v) => v / UNITS_PER_EM);
    if (!(x1 > x0) || !(y1 > y0)) return []; // spaces only leave a gap
    // Advance of everything up to and including this letter, less its own:
    // that keeps the kerning with the letter before it.
    const pen =
      (ctx.measureText(chars.slice(0, i + 1).join("")).width - m.width) / UNITS_PER_EM +
      i * TRACKING_EM;
    return [{ char, path, left: pen + x0, right: pen + x1, up: y1, down: -y0, bearing: x0 }];
  });
  const start = list[0]?.left ?? 0;
  return list.map((g) => ({ ...g, left: g.left - start, right: g.right - start }));
}

/** The corner the word starts in; it ends in the opposite one. */
export type Corner = { x: "left" | "right"; y: "top" | "bottom" };

/**
 * WordTransition — full-screen overlay for arriving at a named page (About,
 * Dump, a case). Starts black, so it picks up seamlessly from whatever
 * blacked the screen out (the eye's blackout or the curtain), and ends fully
 * in `color`, the destination's own background, so lifting it reveals the
 * page with no seam. `onDone` fires once that colour covers the screen.
 */
export default function WordTransition({
  label,
  color,
  from,
  onDone,
}: {
  label: string;
  color: string;
  from: Corner;
  onDone: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const rectRef = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const { x: fromX, y: fromY } = from;

  useEffect(() => {
    const root = rootRef.current;
    const svg = svgRef.current;
    const rect = rectRef.current;
    if (!root || !svg || !rect) return;

    const style = getComputedStyle(root);
    const fs = parseFloat(style.fontSize);
    const margin = parseFloat(style.paddingTop);
    const letters = measure(label, style.fontFamily);
    const n = letters.length;
    const wordWidth = Math.max(0, ...letters.map((g) => g.right)) * fs;
    const ascent = Math.max(0, ...letters.map((g) => g.up)) * fs;
    const descent = Math.max(0, ...letters.map((g) => g.down)) * fs;

    const shapes = letters.map((g) => {
      const el = document.createElementNS("http://www.w3.org/2000/svg", g.path ? "path" : "text");
      if (g.path) el.setAttribute("d", g.path);
      else {
        el.textContent = g.char;
        el.setAttribute("font-size", String(UNITS_PER_EM));
      }
      el.setAttribute("visibility", "hidden");
      svg.appendChild(el);
      return el;
    });

    const offset = Math.min(OFFSET, MAX_OFFSETS / (n + 1));
    const landed = START + n * offset + AXIS_OFFSET * 2 + TRAVEL;
    // Overlaps the landing exactly as the wave overlaps the rise.
    const leave = landed - (RISE - START);
    // The page's colour follows the word out, from the opposite edge. It gets
    // to the word's own strip only once the word has gone.
    const total = leave + (color === GROUND ? RISE : TRAVEL);

    const draw = (time: number) => {
      // The svg's box: the screen less its margins.
      const W = root.clientWidth - margin * 2;
      const H = root.clientHeight - margin * 2;
      const edge = (at: number) => easeInOut(clamp((time - START - at) / TRAVEL));
      // Off the edge it starts on, then off the one it ends on.
      const away =
        1 - easeOut(clamp(time / RISE)) - (1 - easeOut(1 - clamp((time - leave) / RISE)));
      const slide = away * (ascent + descent + margin) * (fromY === "bottom" ? 1 : -1);
      // The edge facing the far corner leads, the other trails. Each pair is
      // [left, right] or [top, bottom], 0 = the left/top margin, 1 = the
      // right/bottom one.
      const pair = (start: "near" | "far", lead: number, trail: number) =>
        start === "far" ? [1 - lead, 1 - trail] : [trail, lead];

      letters.forEach((g, i) => {
        const turn = fromX === "right" ? i : n - 1 - i;
        const [l, r] = pair(
          fromX === "right" ? "far" : "near",
          edge(turn * offset + AXIS_OFFSET),
          edge((turn + 1) * offset + AXIS_OFFSET)
        );
        const [t, b] = pair(
          fromY === "bottom" ? "far" : "near",
          edge(turn * offset),
          edge((turn + 1) * offset + AXIS_OFFSET * 2)
        );
        // How much of the height the letter is taking up: small letters line
        // up with the word at rest, but reach both margins when tall.
        const tall = b - t;
        const up = g.up * fs;
        const down = g.down * fs;
        const left = g.left * fs + (W - wordWidth) * l;
        const right = g.right * fs + (W - wordWidth) * r;
        const top = lerp((ascent - up) * (1 - tall), H - descent - up, t);
        const bottom = lerp(ascent + down, H - (descent - down) * (1 - tall), b);
        const sx = (right - left) / ((g.right - g.left) * UNITS_PER_EM);
        const sy = (bottom - top) / ((g.up + g.down) * UNITS_PER_EM);
        const x = left - g.bearing * UNITS_PER_EM * sx;
        const y = top + g.up * UNITS_PER_EM * sy + slide;
        // Outlines are drawn y-up, text y-down.
        const flip = g.path ? -sy : sy;
        shapes[i].setAttribute("transform", `matrix(${sx} 0 0 ${flip} ${x} ${y})`);
        shapes[i].setAttribute("visibility", "visible");
      });

      rect.style.transform = `scaleY(${easeInOut(clamp((time - leave) / TRAVEL))})`;
    };

    let frame = 0;
    let start: number | null = null;
    let fired = false;
    const finish = () => {
      if (fired) return;
      fired = true;
      cancelAnimationFrame(frame);
      draw(total);
      done.current();
    };
    const tick = (now: number) => {
      start ??= now;
      const time = (now - start) / 1000;
      if (time >= total) return finish();
      draw(time);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Frames stall in a background tab; never let navigation hang on them.
    const t = setTimeout(finish, total * 1000 + 400);
    return () => {
      clearTimeout(t);
      cancelAnimationFrame(frame);
      shapes.forEach((el) => el.remove());
    };
  }, [label, color, fromX, fromY]);

  return (
    <div ref={rootRef} className="word-transition" aria-hidden>
      <svg ref={svgRef} />
      <div
        ref={rectRef}
        className="word-transition__rect"
        style={{ background: color, transformOrigin: `center ${fromY}` }}
      />
    </div>
  );
}
