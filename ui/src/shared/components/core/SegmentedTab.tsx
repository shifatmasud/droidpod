/**
 * Cloned from Shade-DS components/Core/SegmentedTab.tsx, MIT, Shifat Masud
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * STARFALL ADAPTATION NOTE (exact code + dependencies, 2026-12-22):
 * - Imports adapted to ./sub-components/theme-shim and ../../services/soundService
 *   (exact Shade-DS Theme.tsx tokens + sound service, already in Starfall).
 * - Plain CSS borders replaced with Theme.tsx custom getBorder1px technique
 *   (standing rule: no CSS borders, Theme.tsx custom ones only).
 * - Optional `layoutId` prop; default is namespaced per instance with
 *   useId (Shade-DS pattern) so multiple groups never share one pill.
 * - 1:1 parity law (Shifat 2026-12-29): ONE SegmentedTab look
 *   everywhere — top header and card-nested are the exact same
 *   component with the exact same tokens (track Surface[2], border
 *   Surface[3], active pill Surface[1]). No `nested` variant: a
 *   bespoke deeper track inside cards read as a different control
 *   than the OG header one. On a Surface[2] card the Surface[3]
 *   border + Surface[1] pill define the track, same as header.
 * - type="button", aria-pressed, keyboard activation (click detail 0), and
 *   Space.5XL (48px) touch height.
 * - Pill law (Shifat 2026-12-29): track + selected pill Radius.Full,
 *   each tab reuses Button's StateLayer hover (Opacity.Hover) + soft
 *   RippleLayer (Opacity.Pressed), and keyboard focus-visible gets the
 *   Theme.tsx getOutline2px Focus ring (same pattern as PodShell
 *   CheckCard) instead of no visible focus ring. Selected pill still
 *   glides via shared layoutId + STATE_LAYER_GROW_TRANSITION, zero fade.
 */
import React, { useId, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useTheme } from './sub-components/theme-shim';
import { playSound } from '../../services/soundService';
import StateLayer, { STATE_LAYER_GROW_TRANSITION } from './sub-components/StateLayer';
import RippleLayer from './sub-components/RippleLayer';

interface SegmentedTabProps {
  tabs: { id: string; title: string; icon?: React.ReactNode }[];
  activeTab: string;
  onTabClick: (id: string) => void;
  layoutId?: string;
  ariaLabel?: string;
}

const SegmentedTab: React.FC<SegmentedTabProps> = ({ tabs, activeTab, onTabClick, layoutId, ariaLabel }) => {
  const { theme } = useTheme();
  const instanceId = useId();
  const resolvedLayoutId = layoutId ?? `segmented-active-${instanceId}`;
  const scrubbingRef = useRef(false);
  // Columns touch scrub: drag across columns, active pill follows;
  // scroll blocked while scrubbing (touch-action none on container).
  const scrubTo = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const btn = el?.closest?.('[data-segmented-tab]') as HTMLElement | null;
    const id = btn?.getAttribute('data-segmented-tab');
    if (id && id !== activeTab) { playSound('tick'); onTabClick(id); }
  };

  return (
    <div role="group" aria-label={ariaLabel}
      onPointerDown={(e) => { if (e.pointerType === 'touch') scrubbingRef.current = true; }}
      onPointerMove={(e) => { if (e.pointerType === 'touch' && scrubbingRef.current) scrubTo(e.clientX, e.clientY); }}
      onPointerUp={() => { scrubbingRef.current = false; }}
      onPointerCancel={() => { scrubbingRef.current = false; }}
      style={{ touchAction: 'none',
      display: 'flex',
      width: '100%',
      padding: theme.space['Space.2XS'],
      backgroundColor: theme.Color.Base.Surface[2],
      borderRadius: theme.radius['Radius.Full'],
      ...theme.border.getBorder1px(theme.Color.Base.Surface[3]),
      position: 'relative',
      gap: theme.space['Space.2XS'],
      boxSizing: 'border-box',
    }}>
      {tabs.map((tab) => (
        <SegmentedTabButton key={tab.id} tab={tab} isActive={activeTab === tab.id}
          layoutId={resolvedLayoutId} onTabClick={onTabClick} />
      ))}
    </div>
  );
};

const SegmentedTabButton: React.FC<{
  tab: { id: string; title: string; icon?: React.ReactNode };
  isActive: boolean;
  layoutId: string;
  onTabClick: (id: string) => void;
}> = ({ tab, isActive, layoutId, onTabClick }) => {
  const { theme } = useTheme();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState(false);
  return (
          <button
            ref={buttonRef}
            type="button"
            aria-pressed={isActive}
            data-segmented-tab={tab.id}
            onPointerDown={(e) => {
              e.preventDefault();
              playSound('tick');
              onTabClick(tab.id);
            }}
            onClick={(e) => {
              // Keyboard activation only; pointer already handled above.
              if (e.detail === 0) {
                playSound('tick');
                onTabClick(tab.id);
              }
            }}
            onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible'))}
            onBlur={() => setFocused(false)}
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: theme.space['Space.S'],
              minHeight: theme.space['Space.5XL'],
              minWidth: theme.space['Space.5XL'],
              padding: `${theme.space['Space.S']} ${theme.space['Space.L']}`,
              backgroundColor: 'transparent',
              color: isActive ? theme.Color.Base.Content[1] : theme.Color.Base.Content[2],
              cursor: 'pointer',
              position: 'relative',
              zIndex: 1,
              ...theme.Type.Readable.Label.M,
              transition: `color ${theme.time['Time.3x']} ease-out`,
              borderRadius: theme.radius['Radius.Full'],
              ...(focused ? theme.border.getOutline2px(theme.Color.Focus.Content['1']) : { border: 'none', outline: 'none' }),
              whiteSpace: 'nowrap',
            }}
          >
            {isActive && (
              <motion.div
                layoutId={layoutId}
                style={{
                  position: 'absolute',
                  inset: 0,
                  backgroundColor: theme.Color.Base.Surface[1],
                  borderRadius: theme.radius['Radius.Full'],
                  border: 'none',
                  boxShadow: `${theme.effects['Effect.Shadow.Drop.1']}, ${theme.border.getBorder1px(theme.Color.Base.Surface[3]).boxShadow}`,
                  zIndex: -1,
                }}
                transition={STATE_LAYER_GROW_TRANSITION}
              />
            )}
            <span aria-hidden="true" style={{ position: 'absolute', inset: 0, overflow: 'hidden', borderRadius: 'inherit', pointerEvents: 'none' }}>
              <StateLayer color={theme.Color.Base.Content['1']} opacity={theme.opacity['Opacity.Hover']} parentRef={buttonRef} />
              <RippleLayer color={theme.Color.Base.Content['1']} opacity={theme.opacity['Opacity.Pressed']} parentRef={buttonRef} />
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: theme.space['Space.S'], fontWeight: isActive ? 600 : 500, position: 'relative' }}>
              {tab.icon}
              {tab.title}
            </span>
          </button>
  );
};

export default SegmentedTab;
