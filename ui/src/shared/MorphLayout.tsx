import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { shadeTokens } from './theme';

/* Morph layout (Shifat 2026-12-29): EVERY layout size/position
   change morphs, no jumpcuts, zero fade — nested both ways.
   Framer Motion native layout propagation only (already a pod
   dependency; no CSS morph tokens needed):
   - Morph / MorphSection: `layout` FLIP. A child expanding morphs
     its ancestors (card height) and glides its siblings; a parent
     morphing carries its Morph children with it (framer scale-
     corrects nested layout children). Use on cards, rows, blocks.
   - Expand / ExpandX / ExpandFlex: AnimatePresence height/width
     clip for conditional panels (exact Starfall Accordion pattern:
     height only, fully opaque, overflow hidden until settled,
     then visible so hover layers/focus rings are never clipped).
     Real height animates, so ancestors grow and siblings below
     are pushed frame by frame — propagation in both directions.
   - MorphSwap: page/loading content replacement collapses the
     old page height and expands the new one (mode="wait"), never
     a hard swap, never opacity.
   Motion values are exact shared tokens, never invented:
   layout glide = StateLayer grow (Time 3x, ease-out
   [0.22, 1, 0.36, 1]); expand open = Starfall accordionOpen
   (Time 3x, easeOutBackSoft); close = accordionClose
   (Time Subtle 2, easeInBackSoft). Reduced motion: duration 0.
   Byte-identical in DroidPod, WinPod, BrowserPod (src/shared). */

export const morphLayoutTransition = {
  layout: { duration: shadeTokens.Time['3x'] / 1000, ease: [0.22, 1, 0.36, 1] },
} as const;
const expandOpenTransition = {
  height: { duration: shadeTokens.Time['3x'] / 1000, ease: [0.34, 1.25, 0.64, 1] },
  width: { duration: shadeTokens.Time['3x'] / 1000, ease: [0.34, 1.25, 0.64, 1] },
  marginLeft: { duration: shadeTokens.Time['3x'] / 1000, ease: [0.34, 1.25, 0.64, 1] },
  marginBottom: { duration: shadeTokens.Time['3x'] / 1000, ease: [0.34, 1.25, 0.64, 1] },
  flexGrow: { duration: shadeTokens.Time['3x'] / 1000, ease: [0.34, 1.25, 0.64, 1] },
} as const;
const expandCloseTransition = {
  height: { duration: shadeTokens.Time.Subtle[2] / 1000, ease: [0.36, 0, 0.66, -0.25] },
  width: { duration: shadeTokens.Time.Subtle[2] / 1000, ease: [0.36, 0, 0.66, -0.25] },
  marginLeft: { duration: shadeTokens.Time.Subtle[2] / 1000, ease: [0.36, 0, 0.66, -0.25] },
  marginBottom: { duration: shadeTokens.Time.Subtle[2] / 1000, ease: [0.36, 0, 0.66, -0.25] },
  flexGrow: { duration: shadeTokens.Time.Subtle[2] / 1000, ease: [0.36, 0, 0.66, -0.25] },
} as const;
const instant = { duration: 0 } as const;

type MorphDivProps = React.ComponentProps<typeof motion.div>;
type MorphSectionProps = React.ComponentProps<typeof motion.section>;

/** Layout-morphing block: size + position FLIP, children carried. */
export function Morph({ transition, ...rest }: MorphDivProps) {
  const reducedMotion = useReducedMotion();
  return <motion.div layout transition={reducedMotion ? instant : (transition ?? morphLayoutTransition)} {...rest} />;
}

/** Layout-morphing card/section (semantic twin of Morph). */
export function MorphSection({ transition, ...rest }: MorphSectionProps) {
  const reducedMotion = useReducedMotion();
  return <motion.section layout transition={reducedMotion ? instant : (transition ?? morphLayoutTransition)} {...rest} />;
}

export type ExpandProps = {
  open: boolean;
  children: React.ReactNode;
  style?: React.CSSProperties;
  /* Parent grid/flex gap (Shade Space token) this panel sits in:
     while closed/exiting, a negative margin cancels one gap so
     spacing morphs too instead of snapping when the panel mounts
     or unmounts. Margins on the inner content morph as height. */
  collapseGap?: number;
};

/** Conditional panel: height 0 <-> auto clip, zero fade. */
export function Expand({ open, children, style, collapseGap }: ExpandProps) {
  const reducedMotion = useReducedMotion();
  const [settled, setSettled] = useState(true);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) { setPrevOpen(open); setSettled(false); }
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="expand"
          initial={{ height: 0, ...(collapseGap ? { marginBottom: -collapseGap } : {}) }}
          animate={{ height: 'auto', ...(collapseGap ? { marginBottom: 0 } : {}), transition: reducedMotion ? instant : expandOpenTransition }}
          exit={{ height: 0, ...(collapseGap ? { marginBottom: -collapseGap } : {}), transition: reducedMotion ? instant : expandCloseTransition }}
          onAnimationStart={() => setSettled(false)}
          onAnimationComplete={() => setSettled(true)}
          style={{ overflow: settled ? 'visible' : 'hidden', minWidth: 0, ...style }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Conditional inline/flex item: width 0 <-> auto clip, zero fade.
    Inner content should be width max-content so text never rewraps
    while the clip morphs; siblings glide via real flex layout. */
export function ExpandX({ open, children, style, collapseGap }: ExpandProps) {
  const reducedMotion = useReducedMotion();
  const [settled, setSettled] = useState(true);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) { setPrevOpen(open); setSettled(false); }
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="expand-x"
          initial={{ width: 0, ...(collapseGap ? { marginLeft: -collapseGap } : {}) }}
          animate={{ width: 'auto', ...(collapseGap ? { marginLeft: 0 } : {}), transition: reducedMotion ? instant : expandOpenTransition }}
          exit={{ width: 0, ...(collapseGap ? { marginLeft: -collapseGap } : {}), transition: reducedMotion ? instant : expandCloseTransition }}
          onAnimationStart={() => setSettled(false)}
          onAnimationComplete={() => setSettled(true)}
          style={{ overflow: settled ? 'visible' : 'hidden', flex: 'none', minWidth: 0, ...style }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Conditional equal-share flex item (e.g. second action button):
    flexGrow 0 <-> 1 so the sibling button morphs its width in
    real layout instead of snapping to half. Pair with a sibling
    whose flexBasis is 0 for exact equal shares. */
export function ExpandFlex({ open, children, style, collapseGap }: ExpandProps) {
  const reducedMotion = useReducedMotion();
  const [settled, setSettled] = useState(true);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) { setPrevOpen(open); setSettled(false); }
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="expand-flex"
          initial={{ flexGrow: 0, ...(collapseGap ? { marginLeft: -collapseGap } : {}) }}
          animate={{ flexGrow: 1, ...(collapseGap ? { marginLeft: 0 } : {}), transition: reducedMotion ? instant : expandOpenTransition }}
          exit={{ flexGrow: 0, ...(collapseGap ? { marginLeft: -collapseGap } : {}), transition: reducedMotion ? instant : expandCloseTransition }}
          onAnimationStart={() => setSettled(false)}
          onAnimationComplete={() => setSettled(true)}
          style={{ overflow: settled ? 'visible' : 'hidden', flexBasis: 0, minWidth: 0, ...style }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Whole-page replacement (Home/Settings/Setup, loading -> shell):
    old page height collapses, new page height expands, header and
    notice outside stay put. Zero fade, no jumpcut. First mount
    never animates (initial={false}). */
export function MorphSwap({ swapKey, children, style }: {
  swapKey: string;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  const reducedMotion = useReducedMotion();
  const [settled, setSettled] = useState(true);
  const [prevKey, setPrevKey] = useState(swapKey);
  if (swapKey !== prevKey) { setPrevKey(swapKey); setSettled(false); }
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.div
        key={swapKey}
        data-morph-page={swapKey}
        initial={{ height: 0 }}
        animate={{ height: 'auto', transition: reducedMotion ? instant : expandOpenTransition }}
        exit={{ height: 0, transition: reducedMotion ? instant : expandCloseTransition }}
        onAnimationStart={() => setSettled(false)}
        onAnimationComplete={() => setSettled(true)}
        style={{ overflow: settled ? 'visible' : 'hidden', minWidth: 0, ...style }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** List row add/remove (clients, guard apps, activity): height
    clip in/out + position glide for siblings. Wrap the list in
    <AnimatePresence initial={false}> and key rows by identity. */
export function MorphListItem({ children, style }: {
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  const reducedMotion = useReducedMotion();
  const [settled, setSettled] = useState(true);
  return (
    <motion.div
      layout="position"
      initial={{ height: 0 }}
      animate={{ height: 'auto', transition: reducedMotion ? instant : expandOpenTransition }}
      exit={{ height: 0, transition: reducedMotion ? instant : expandCloseTransition }}
      onAnimationStart={() => setSettled(false)}
      onAnimationComplete={() => setSettled(true)}
      style={{ overflow: settled ? 'visible' : 'hidden', minWidth: 0, ...style }}
    >
      {children}
    </motion.div>
  );
}
