"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import WindowTransition, { canOpenWindow } from "@/components/window-transition";
import WordTransition, { type Corner } from "@/components/word-transition";
import { caseOrder } from "@/lib/cases";

// "custom": a page's own cover animation is playing (see usePageCover).
// "covered": it finished — the curtain snaps in fully closed, unseen behind
// the already-black screen, and takes over from there.
// "word": arriving at a named page — once the screen is black (by either
// cover) the page's name plays instead of the curtain's reveal.
// "window": going Home by its button — the house's round window opens onto
// Home, with no cover at all (components/window-transition).
type Phase =
  | "idle"
  | "covering"
  | "custom"
  | "covered"
  | "word"
  | "window"
  | "revealing";

// Pages that arrive through their name (components/word-transition) rather
// than the curtain. `color` is the page's own background, which the
// transition ends on so lifting it reveals the page seamlessly.
type WordPage = { label: string; color: string };
const WORD_PAGES: Record<string, WordPage> = {
  "/about": { label: "About", color: "#ffffff" },
  "/dump": { label: "Dump", color: "#000000" },
};

// Case studies arrive through the case's own name, on the case page's black
// ground (.case). Names come from caseOrder, so new cases get it for free.
const CASE_COLOR = "#000000";
function wordPageFor(pathname: string): WordPage | null {
  if (WORD_PAGES[pathname]) return WORD_PAGES[pathname];
  const slug = pathname.match(/^\/case\/([^/]+)\/?$/)?.[1];
  const c = slug ? caseOrder.find((x) => x.slug === slug) : undefined;
  return c ? { label: c.name, color: CASE_COLOR } : null;
}

/** The screen corner nearest the clicked link. A link centred on an axis is
 *  near neither side, so there the pointer decides. */
const DEFAULT_CORNER: Corner = { x: "right", y: "bottom" };
function cornerNear(link: Element, e: MouseEvent): Corner {
  const box = link.getBoundingClientRect();
  const side = (start: number, end: number, pointer: number, size: number) => {
    // Only the part on screen counts.
    const middle = (Math.max(0, start) + Math.min(size, end)) / 2;
    const centred = Math.abs(middle - size / 2) < size * 0.05;
    // Keyboard activation (detail 0) has no pointer position.
    return (centred && e.detail > 0 ? pointer : middle) < size / 2;
  };
  return {
    x: side(box.left, box.right, e.clientX, window.innerWidth) ? "left" : "right",
    y: side(box.top, box.bottom, e.clientY, window.innerHeight) ? "top" : "bottom",
  };
}

/** A page's own cover: start it and return a promise that resolves once the
 *  screen is fully black, or return null to fall back to the curtain. */
type Cover = (href: string) => Promise<void> | null;

const NavigateContext = createContext<(href: string) => void>(() => {});
export const usePageTransition = () => useContext(NavigateContext);

const CoverContext = createContext<React.RefObject<Cover | null> | null>(null);

/** Lets the current page replace the curtain's cover for link clicks made
 *  on it (Home's eye blackout). The reveal on the next page is unchanged. */
export function usePageCover(cover: Cover) {
  const slot = useContext(CoverContext);
  const latest = useRef(cover);
  latest.current = cover;
  useEffect(() => {
    if (!slot) return;
    const fn: Cover = (href) => latest.current(href);
    slot.current = fn;
    return () => {
      if (slot.current === fn) slot.current = null;
    };
  }, [slot]);
}

/**
 * Page transitions: on an internal navigation, a black rectangle scales down
 * from the top to cover the screen, the route commits behind it, then it
 * retracts downward to reveal the new page.
 */
export default function PageTransitionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>("idle");
  // The curtain goes white when the destination is Home's Contact takeover
  // (which is a light-mode section), so the wipe matches what's behind it.
  const [light, setLight] = useState(false);
  const pendingHref = useRef<string | null>(null);
  const prevPathname = useRef(pathname);
  const coverRef = useRef<Cover | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const [word, setWord] = useState<WordPage | null>(null);
  const [corner, setCorner] = useState<Corner>(DEFAULT_CORNER);

  const navigate = useCallback(
    (href: string, isLight = false, from = DEFAULT_CORNER) => {
      if (phase !== "idle") return;
      pendingHref.current = href;
      setWord(wordPageFor(new URL(href, window.location.href).pathname));
      setCorner(from);
      setLight(isLight);
      setPhase("covering");
    },
    [phase]
  );

  // Commit the pending navigation exactly once (whichever trigger fires first).
  const commit = useCallback(() => {
    const href = pendingHref.current;
    if (href) {
      pendingHref.current = null;
      router.push(href);
    }
  }, [router]);

  // For the window transition, which needs to know when Home is in the DOM.
  const onLanded = useRef<(() => void) | null>(null);
  const commitAndLand = useCallback(
    () =>
      new Promise<void>((resolve) => {
        onLanded.current = resolve;
        setTimeout(resolve, 3000); // never hang on a route that won't commit
        commit();
      }),
    [commit]
  );
  const toIdle = useCallback(() => setPhase("idle"), []);

  // Screen is black: hand over to the page's name if it has one, else go.
  const covered = useCallback(() => {
    if (word) {
      setPhase("word");
      if (pendingHref.current) router.prefetch(pendingHref.current);
    } else {
      commit();
    }
  }, [word, commit, router]);

  // Cover finished → navigate; reveal finished → back to idle. transitionend is
  // the smooth trigger, but it's frozen in background tabs, so each phase also
  // has a timeout fallback below so the sequence can never get stuck.
  const handleTransitionEnd = () => {
    if (phase === "covering") covered();
    else if (phase === "revealing") setPhase("idle");
  };

  useEffect(() => {
    if (phase === "covering") {
      const t = setTimeout(covered, 650);
      return () => clearTimeout(t);
    }
    if (phase === "word") {
      // WordTransition commits when it ends; this only guards a stalled tab
      // or a route that never commits.
      const t1 = setTimeout(commit, 4000);
      const t2 = setTimeout(() => setPhase("idle"), 7000);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
    if (phase === "window") {
      // WindowTransition ends itself; this only guards a stalled tab.
      const t = setTimeout(() => setPhase("idle"), 8000);
      return () => clearTimeout(t);
    }
    if (phase === "covered") {
      commit();
      // If the route never commits, don't leave the screen black.
      const t = setTimeout(() => setPhase("revealing"), 3000);
      return () => clearTimeout(t);
    }
    if (phase === "revealing") {
      const t = setTimeout(() => setPhase("idle"), 650);
      return () => clearTimeout(t);
    }
  }, [phase, commit, covered]);

  // Once the new route has committed (pathname changed), lift the curtain —
  // or, after a word transition, just drop it: it already ended in the new
  // page's own colour.
  useEffect(() => {
    if (prevPathname.current !== pathname) {
      prevPathname.current = pathname;
      pendingHref.current = null;
      onLanded.current?.();
      onLanded.current = null;
      setPhase((p) =>
        p === "word" ? "idle" : p === "covering" || p === "covered" ? "revealing" : p
      );
    }
  }, [pathname]);

  // Intercept internal link clicks so navigation plays the curtain first.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const anchor = (e.target as HTMLElement)?.closest?.("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      const target = anchor.getAttribute("target");
      if (
        !href ||
        target === "_blank" ||
        anchor.hasAttribute("download") ||
        !href.startsWith("/") ||
        href.startsWith("//") ||
        href.startsWith("/#")
      ) {
        return;
      }
      const url = new URL(href, window.location.href);
      if (url.pathname === window.location.pathname) return; // same page
      e.preventDefault();
      e.stopPropagation();
      if (phaseRef.current !== "idle") return;
      if (anchor.classList.contains("case-home--home") && canOpenWindow()) {
        pendingHref.current = href;
        router.prefetch(href);
        setPhase("window");
        return;
      }
      const from = cornerNear(anchor, e);
      const custom = coverRef.current?.(href);
      if (custom) {
        const wordPage = wordPageFor(url.pathname);
        pendingHref.current = href;
        setWord(wordPage);
        setCorner(from);
        setLight(false);
        setPhase("custom");
        custom.then(() => {
          setPhase(wordPage ? "word" : "covered");
          if (wordPage) router.prefetch(href);
        });
        return;
      }
      // Home's Contact takeover is light — wipe white for it.
      navigate(href, url.searchParams.get("contact") === "1", from);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [navigate, router]);

  return (
    <NavigateContext.Provider value={navigate}>
      <CoverContext.Provider value={coverRef}>{children}</CoverContext.Provider>
      <div
        className={`curtain${phase !== "idle" && phase !== "custom" && phase !== "word" && phase !== "window" ? ` curtain--${phase}` : ""}${light ? " curtain--light" : ""}`}
        onTransitionEnd={handleTransitionEnd}
        aria-hidden
      />
      {/* Mounted over the black the cover left; the curtain retracts unseen
          beneath it. Commits the route once the page's colour fills the
          screen, and unmounts when the new route lands. */}
      {phase === "word" && word && (
        <WordTransition
          label={word.label}
          color={word.color}
          from={corner}
          onDone={commit}
        />
      )}
      {phase === "window" && (
        <WindowTransition commit={commitAndLand} onDone={toIdle} />
      )}
    </NavigateContext.Provider>
  );
}
