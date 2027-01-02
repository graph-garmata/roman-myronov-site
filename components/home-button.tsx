import Link from "next/link";
import Reveal from "@/components/reveal";

export function ArrowIcon({
  flipped = false,
  down = false,
}: {
  flipped?: boolean;
  down?: boolean;
}) {
  return (
    <svg
      className={`case-home__arrow-icon${flipped ? " case-home__arrow-icon--flip" : ""}${down ? " case-home__arrow-icon--down" : ""}`}
      viewBox="0 0 38.1928 36.3373"
      fill="none"
      aria-hidden
    >
      {/* shaft (drawn from the right toward the tip) */}
      <path
        d="M38.19 18.5 L3.53 18.5"
        stroke="currentColor"
        strokeWidth="4"
        pathLength="1"
      />
      {/* arrowhead */}
      <path
        d="M19.69 1.42 L2.83 18.15 L19.69 34.92"
        stroke="currentColor"
        strokeWidth="4"
        pathLength="1"
      />
    </svg>
  );
}

/**
 * Fixed Home button: reveals on load, draws a back-arrow on hover. White +
 * mix-blend-mode:difference so it reads correctly on any background (black on
 * the white About page, white over dark imagery on case pages). Hovering it
 * also builds a house out of the whole screen (.home-house), whose round
 * window (.home-window) opens onto Home on click (window-transition.tsx).
 */
export default function HomeButton() {
  return (
    <>
      <Link href="/" className="case-home case-home--home">
        <span className="case-home__arrow" aria-hidden>
          <ArrowIcon />
        </span>
        <span className="case-home__label">
          <Reveal delay={0.05}>Home</Reveal>
        </span>
      </Link>
      <div className="home-house" aria-hidden />
      <div className="home-window" aria-hidden />
    </>
  );
}

// A case's first image swings up into the strip behind Previous/Next as the
// page arrives (see case-page.tsx), flipping their blended colour on its way.
// They wait, in seconds, until it's mostly in place, then rise.
const CASE_NAV_DELAY = 0.35;

/**
 * Fixed Previous/Next case nav: bottom-left and bottom-right. Same reveal
 * behavior as Home; Previous keeps the arrow before the label, Next flips
 * the arrow and keeps it after the label.
 */
export function CaseNav({
  previousHref,
  nextHref,
}: {
  previousHref: string;
  nextHref: string;
}) {
  return (
    <>
      <Link href={previousHref} className="case-home case-home--prev">
        <span className="case-home__arrow" aria-hidden>
          <ArrowIcon />
        </span>
        <span className="case-home__label">
          <Reveal delay={CASE_NAV_DELAY}>Previous</Reveal>
        </span>
      </Link>
      <Link href={nextHref} className="case-home case-home--next">
        <span className="case-home__label">
          <Reveal delay={CASE_NAV_DELAY}>Next</Reveal>
        </span>
        <span className="case-home__arrow" aria-hidden>
          <ArrowIcon flipped />
        </span>
      </Link>
    </>
  );
}
