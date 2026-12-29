import React, { useEffect, useId, useRef, useState } from 'react';
import { Sun, Moon, Check, Circle, CaretDown } from '@phosphor-icons/react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { Expand, ExpandFlex, ExpandX, Morph, MorphListItem, MorphSection, MorphSwap } from './MorphLayout';
import Button from './components/core/Button';
import Input from './components/core/Input';
import Toggle from './components/core/Toggle';
import SegmentedTab from './components/core/SegmentedTab';
import Accordion from './components/core/Accordion';
import StateLayer, { STATE_LAYER_GROW_TRANSITION, STATE_LAYER_SHRINK_TRANSITION } from './components/core/sub-components/StateLayer';
import { diffusedBorderColor, diffusedBorderStrongOpacity, getBorder1px, getBorder1pxEdge, getOutline2px, getShadePalette, shadeFonts, shadeTokens, type ShadeResolvedTheme } from './theme';

/* Unified pod UI — byte-identical in DroidPod (fork), WinPod, BrowserPod.
   Layout reuses the current DroidPod app EXACTLY:
   header (icon + name | theme toggle + Home/Settings),
   Home: Paused/Live banner + Resume/Pause, alert banner + Fix,
   Pairing code Copy/New + MCP URL Copy/Share card,
   Access & Protection (clients Revoke All/Revoke, guard toggle,
   control indicator toggle, keep-awake toggle, screenshots row).
   Settings: Network segmented + hostname Save & Restart +
   diagnostics (pre + Copy + Check, one card), system checks
   card, notification webhook card, then device extras, debug
   console, reset last.
   Shade-DS styling only. No bottom/footer text.
   Proximity scale (Gestalt grouping, Shade Space tokens only):
   within a group XS/S (title-body, label-field), between groups
   in a card L (divider, field stack), between cards XL — never
   tighter between groups than inside one, so related things read
   as one unit and separate things never merge. */

export type PodClient = { id: string; name: string; meta: string };
export type PodToggleRow = { label: string; body: string; on: boolean; onToggle: () => void };
export type PodCheck = { label: string; ok: boolean; detail?: string; actionLabel?: string; onAction?: () => void; waiting?: boolean; subDone?: string; subProgress?: string };

/* Agent prompt (OG DroidPod): the pairing card carries one copy
   button whose label/hint switch by state — "Copy setup prompt"
   before any agent is paired (enables MCP use: connector or
   direct-HTTP pairing), "Copy first prompt" after pairing.
   Copy is the OG DroidPod wording, adapted only where a pod's
   device, scopes, status tool or auth route truly differ. */
export type PodAgentPrompt = { hint: string; label: string; copied?: boolean; onCopy: () => void };
export function agentSetupPrompt(o: {
  device: string; pod: string; url: string; guide?: string; tailnet?: boolean;
  scopes: string; statusTool: string; skill?: string; pairUrl?: string;
}): string {
  const skill = o.skill ? ` If ${o.statusTool} succeeds and you support skills, offer to install the optional ${o.pod} skill (${o.skill}) once. Install it only with my explicit consent.` : '';
  if (o.pairUrl) return `Help me connect ${o.device} via ${o.pod} at ${o.url} using Streamable HTTP. If there is no MCP connector menu or it fails, do not stop just because that menu is missing: check whether your shell or HTTP tool (such as curl or Python) can send HTTPS requests and save tokens privately in a workspace file (never in chat or logs), and if so pair directly: POST the pairing code I give you to ${o.pairUrl} with scopes ${o.scopes}, save the returned token privately, and call MCP with it as a Bearer token. Only if neither route works, guide me through connector settings and report which step failed. I will give you the pairing code only in this chat when you ask for it; it works once and expires in 5 minutes. Once paired, call ${o.statusTool} and report any setup issues.${skill}`;
  return `Help me connect ${o.device} via ${o.pod} at ${o.url} using Streamable HTTP and OAuth${o.guide ? ` (guide: ${o.guide})` : ''}.${o.tailnet ? ' The MCP client must be on my tailnet.' : ''} If there is no MCP connector menu or it fails, do not stop just because that menu is missing: check whether your shell or HTTP tool (such as curl or Python) can send HTTPS requests and save tokens privately in a workspace file (never in chat or logs), and if so use RFC 8628 Device Flow (register for urn:ietf:params:oauth:grant-type:device_code, request ${o.scopes} without a localhost callback, show the request code and verification link, poll for approval) to call MCP directly. Only if neither route works, guide me through connector settings and report which step failed. I will enter the pairing code only on the ${o.pod} consent page. Once authorized, call ${o.statusTool} and report any setup issues.${skill}`;
}
export function agentFirstPrompt(o: { device: string; pod: string; statusTool: string; skill?: string; demo: string }): string {
  const skill = o.skill ? ` If ${o.statusTool} succeeds and you support skills, offer to install the optional ${o.pod} skill (${o.skill}) once. Install it only with my explicit consent.` : '';
  return `Call ${o.statusTool} to check ${o.device}.${skill} Based on my goals, suggest three useful tasks you can do with it. Offer a ${o.demo} demo. Wait for me to choose.`;
}
export const agentPromptHint = (paired: boolean, tailnet: boolean) => paired
  ? 'Paste the first prompt into a paired agent to check the connection and get ideas.'
  : tailnet
    ? 'Use a client on your tailnet. Cloud agents need Public Funnel in Settings.'
    : `Paste the setup prompt into Muse, Grok Bot or another agent. If needed, add the MCP URL in connector settings.`;

/* Check items are expandable cards, never button rows (Shifat
   2026-12-29): the card carries surface + Shade 1px border +
   Radius.L, the header Button is disclosure semantics only
   (aria-expanded/aria-controls, >= Space.5XL = 48px, its own
   layer/ripple transparent and scale locked so it never reads
   as a pill button), and the one visible StateLayer is clipped
   to the FULL card (inset 0, overflow hidden, radius inherit),
   growing/shrinking by scale at constant Opacity.Hover.
   Expand/collapse morphs layout: region height 0 <-> auto and
   layout/layout="position" propagate through nested layers so
   children and sibling cards morph with the card — no jumpcuts,
   zero fade, fully opaque, Time.3x grow / shrink eases reused
   from StateLayer. */
function CheckCard({ check: c, expanded, onToggle, regionId, mode, actionVariant }: {
  check: PodCheck; expanded: boolean; onToggle: () => void; regionId: string;
  mode: ShadeResolvedTheme; actionVariant: 'primary' | 'secondary';
}) {
  const p = getShadePalette(mode);
  const S = shadeTokens.Space, R = shadeTokens.Radius, T = shadeTokens.Type.Readable;
  const cardRef = useRef<HTMLDivElement>(null);
  const [headerFocused, setHeaderFocused] = useState(false);
  const reducedMotion = useReducedMotion();
  const grow = reducedMotion ? { duration: 0 } : STATE_LAYER_GROW_TRANSITION;
  const shrink = reducedMotion ? { duration: 0 } : STATE_LAYER_SHRINK_TRANSITION;
  const detailText = c.detail ?? (!c.subDone && !c.subProgress ? (c.ok ? 'Ready.' : 'Needs attention.') : undefined);
  return (
    <motion.div ref={cardRef} layout initial={false} transition={grow}
      style={{ position: 'relative', overflow: 'hidden', background: p.Base.Surface[1], borderRadius: R.L, boxSizing: 'border-box', minWidth: 0, ...getBorder1px(diffusedBorderColor(p.Base.Content[1])), ...(headerFocused ? getOutline2px(p.Focus.Content[1]) : {}) }}>
      <StateLayer color={p.Accent.Surface[1]} opacity={shadeTokens.Opacity.Hover} parentRef={cardRef} />
      <motion.div layout="position" transition={grow} style={{ position: 'relative' }}>
        <Button variant="tertiary" size="M" customRadius={R.L}
          aria-expanded={expanded} aria-controls={regionId}
          aria-label={`${c.label}, ${c.ok ? 'ready' : c.waiting ? 'waiting' : 'needs attention'}`}
          whileHover={{ scale: 1, y: 0 }} whileTap={{ scale: 1, y: 0 }} animate={{ scale: 1, y: 0 }}
          onClick={onToggle} onFocus={() => setHeaderFocused(true)} onBlur={() => setHeaderFocused(false)}
          style={{ width: '100%', height: 'auto', minHeight: S['5XL'], minWidth: S['5XL'], padding: S.L, fontFamily: shadeFonts.Readable, textAlign: 'left', justifyContent: 'flex-start' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: S.M, minWidth: 0, width: '100%', paddingRight: S.XL, boxSizing: 'border-box' }}>
            {c.ok ? (
              <span aria-hidden="true" style={{ flex: 'none', width: S.XL + S.XS, height: S.XL + S.XS, borderRadius: '50%', background: p.Success.Surface[1], color: p.Success.Content[1], display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Check size={S.L} weight="bold" />
              </span>
            ) : (
              <Circle aria-hidden="true" size={S.XL + S.XS} weight="bold" color={expanded ? p.Success.Content[1] : p.Base.Content[2]} style={{ flex: 'none' }} />
            )}
            <span style={{ minWidth: 0, color: c.ok || expanded ? p.Base.Content[1] : p.Base.Content[2], fontSize: T.Body.L.fontSize, lineHeight: T.Body.L.lineHeight }}>{c.label}</span>
            <motion.span aria-hidden="true" initial={false} animate={{ rotate: expanded ? 180 : 0 }} transition={grow}
              style={{ marginLeft: 'auto', flex: 'none', display: 'flex', color: p.Base.Content[2] }}>
              <CaretDown size={S.L} weight="bold" />
            </motion.span>
          </span>
        </Button>
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div key="region" id={regionId} role="region" aria-label={c.label} layout
              initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0, transition: shrink }}
              transition={grow} style={{ overflow: 'hidden' }}>
              <motion.div layout="position" transition={grow}
                style={{ padding: `0 ${S.L}px ${S.L}px ${S['6XL']}px`, boxSizing: 'border-box' }}>
                {detailText && <p style={{ margin: 0, color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight }}>{detailText}</p>}
                {c.subDone && <div style={{ marginTop: S.S, color: p.Success.Content[1], fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight }}>✓ {c.subDone}</div>}
                {c.subProgress && <div style={{ marginTop: S.S, color: p.Base.Content[2], fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight }}>{c.subProgress}</div>}
                {!c.ok && c.actionLabel && c.onAction && <div style={{ marginTop: S.L }}>
                  <Button variant={actionVariant} size="L" label={c.actionLabel} onClick={c.onAction} />
                </div>}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

export type PodShellProps = {
  name: string;
  icon: React.ReactNode;
  mode: ShadeResolvedTheme;
  onToggleMode: () => void;
  page: string; // 'home' | 'settings'
  onPage: (page: string) => void;
  paused: boolean;
  pauseBody: string;
  onPauseToggle: () => void;
  alert?: { text: string; actionLabel: string; onAction: () => void };
  pairingCode: string;
  pairingHelper: string;
  codeCopied?: boolean;
  onCopyCode: () => void;
  onNewCode: () => void;
  newCodeLabel?: string;
  /* Adapter slot inside Access & Protection (scope lives with access). */
  accessExtra?: React.ReactNode;
  mcpUrl: string;
  urlCopied?: boolean;
  onCopyUrl: () => void;
  onShareUrl: () => void;
  agentPrompt?: PodAgentPrompt;
  clients: PodClient[];
  onRevoke: (client: PodClient) => void;
  onRevokeAll: () => void;
  guard: PodToggleRow;
  control: PodToggleRow;
  screenshots: { label: string; body: string; actionLabel: string; onAction: () => void; done?: boolean };
  homeExtra?: React.ReactNode;
  network: {
    value: string;
    options: { id: string; title: string }[];
    helper: string;
    onChange: (id: string) => void;
    hostnameLabel: string;
    hostname: string;
    onHostname: (v: string) => void;
    onSaveHostname: () => void;
  };
  /* Diagnostics live in the Network card (BrowserPod e26ff83):
     report + Copy + Check after the hostname divider, never in
     the debug console. */
  diagnostics?: {
    text: string; copied?: boolean; onCopy: () => void;
    checkLabel: string; onCheck: () => void;
  };
  keepScreen: PodToggleRow;
  webhook: {
    status: string; body: string; url: string; secret: string; apps: string;
    onUrl: (v: string) => void; onSecret: (v: string) => void; onApps: (v: string) => void;
    onSave: () => void; onTest: () => void; note: string;
  };
  checks: PodCheck[];
  /* One setup first screen, identical in the phone WebView and web
     /owner: shown until every check passes or the owner continues. */
  setup?: { intro: string; canSkip: boolean; onContinue: () => void;
    restricted?: { title: string; body: string; actionLabel: string; onAction: () => void };
    tailnetHint?: { text: string; onClick: () => void } };
  settingsExtra?: React.ReactNode;
  notice?: string;
  maxWidth?: number;
};

export default function PodShell(props: PodShellProps) {
  const { mode, page, paused } = props;
  const [checksChoice, setChecksChoice] = useState<boolean | null>(null);
  // null = auto-expand first todo; -1 = all collapsed by hand.
  const [manualStep, setManualStep] = useState<number | null>(null);
  const [manualSettingsStep, setManualSettingsStep] = useState<number | null>(null);
  // Progressive disclosure: advanced detail stays collapsed until asked.
  const [diagOpen, setDiagOpen] = useState(false);
  const p = getShadePalette(mode);
  const S = shadeTokens.Space, R = shadeTokens.Radius, T = shadeTokens.Type.Readable;
  const card: React.CSSProperties = { background: p.Base.Surface[2], borderRadius: R.XL, padding: S.XL, boxSizing: 'border-box', minWidth: 0, ...getBorder1px(diffusedBorderColor(p.Base.Content[1])) };
  const banner = (tone: 'warning' | 'success'): React.CSSProperties => ({
    background: tone === 'warning' ? p.Warning.Surface[1] : p.Success.Surface[1],
    borderRadius: R.XL, padding: S.XL, boxSizing: 'border-box', minWidth: 0,
    ...getBorder1px(diffusedBorderColor(tone === 'warning' ? p.Warning.Content[1] : p.Success.Content[1], diffusedBorderStrongOpacity)),
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L,
    transition: 'background-color var(--shade-time-3x) ease-out, box-shadow var(--shade-time-3x) ease-out',
  });
  const title = (s: string) => <h2 style={{ margin: 0, color: p.Base.Content[1], fontFamily: shadeFonts.Readable, fontSize: T.Title.M.fontSize, fontWeight: T.Title.M.fontWeight, lineHeight: T.Title.M.lineHeight }}>{s}</h2>;
  const body = (s: string) => <p style={{ margin: `${S.XS}px 0 0`, color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight }}>{s}</p>;
  const label = (s: string) => <span style={{ color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Label.L.fontSize, fontWeight: T.Label.L.fontWeight, letterSpacing: T.Label.L.letterSpacing }}>{s}</span>;
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const diagRegionId = `pod-diagnostics-${uid}`, checksRegionId = `pod-system-checks-${uid}`;
  const hostnameId = `pod-hostname-${uid}`, webhookUrlId = `pod-webhook-url-${uid}`, webhookSecretId = `pod-webhook-secret-${uid}`, webhookAppsId = `pod-webhook-apps-${uid}`;
  const fieldLabel = (s: string, top: number = S.L, htmlFor?: string) => {
    const style: React.CSSProperties = { display: 'block', margin: `${top}px 0 ${S.S}px`, color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Label.L.fontSize, fontWeight: T.Label.L.fontWeight };
    return htmlFor ? <label htmlFor={htmlFor} style={style}>{s}</label> : <div style={style}>{s}</div>;
  };
  const divider = <div aria-hidden="true" style={{ height: 0, margin: `${S.L}px 0`, ...getBorder1pxEdge(diffusedBorderColor(p.Base.Content[1]), 'bottom') }} />;
  // Text actions reuse the exact Shade-DS Button (tertiary), never a
  // raw button element: same StateLayer hover (Time.3x), no tap highlight.
  // Inline text actions (Copy/Hide in a row) use negative margins so the
  // glyph aligns to the row edge. Standalone actions (Hide options,
  // Continue) must NOT: the visible hover pill would stick out past the
  // card inset and nearly touch the field above (optical misalignment,
  // 2026-12-29). Standalone = margin 0, pill edge aligns with the card
  // content edge / input edge, glyph inset Space.L inside the pill.
  const textLink = (text: string, onClick: () => void, state: 'default' | 'error' | 'success' = 'default', a11y?: { ariaLabel?: string; expanded?: boolean; controls?: string; standalone?: boolean }) => (
    <Button layout variant="tertiary" state={state} size="S" label={text} onClick={onClick}
      aria-label={a11y?.ariaLabel} aria-expanded={a11y?.expanded} aria-controls={a11y?.controls}
      style={{ height: 'auto', minHeight: S['5XL'], minWidth: S['5XL'], padding: `${S.M}px ${S.L}px`, margin: a11y?.standalone ? 0 : `-${S.M}px -${S.L}px`, fontFamily: shadeFonts.Readable, fontSize: T.Label.L.fontSize, fontWeight: T.Label.L.fontWeight, lineHeight: T.Label.L.lineHeight, whiteSpace: 'nowrap' }} />
  );
  const toggleRow = (r: PodToggleRow) => (
    <Morph layout="position" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: S.L, marginTop: S.L }}>
      <div style={{ flex: 1, minWidth: 0 }}><div style={{ color: p.Base.Content[1], fontFamily: shadeFonts.Readable, fontSize: T.Title.S.fontSize, fontWeight: T.Title.S.fontWeight, lineHeight: T.Title.S.lineHeight }}>{r.label}</div>{body(r.body)}</div>
      <div style={{ flex: 'none', height: T.Title.S.lineHeight, display: 'flex', alignItems: 'center' }}><Toggle ariaLabel={r.label} isOn={r.on} onToggle={r.onToggle} /></div>
    </Morph>
  );
  // Screenshot settings live in Home's Access & Protection card,
  // reusing the exact Shade-DS Button + tokens (no duplicate card).
  const screenshotsRow = (
    <Morph layout="position" style={{ display: 'flex', flexDirection: 'column', marginTop: S.L }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: T.Title.S.fontSize, fontWeight: T.Title.S.fontWeight }}>{props.screenshots.label}</div>
        {body(props.screenshots.body)}
      </div>
      <Expand open={!props.screenshots.done}>
        <div style={{ flex: 'none', alignSelf: 'flex-start', marginTop: S.M }}><Button variant="primary" size="L" label={props.screenshots.actionLabel} onClick={props.screenshots.onAction} /></div>
      </Expand>
    </Morph>
  );
  const ready = props.checks.filter(c => c.ok).length;
  const firstTodo = props.checks.findIndex(c => !c.ok);
  // A step completing auto-advances the expanded card (morph, no
  // jumpcut); a hand-picked card holds until the todo moves.
  const prevFirstTodo = useRef(firstTodo);
  useEffect(() => {
    if (prevFirstTodo.current !== firstTodo) {
      prevFirstTodo.current = firstTodo;
      setManualStep(null);
      setManualSettingsStep(null);
    }
  }, [firstTodo]);
  const activeStep = manualStep !== null && manualStep < props.checks.length ? manualStep : firstTodo;
  const settingsStep = manualSettingsStep !== null && manualSettingsStep < props.checks.length ? manualSettingsStep : firstTodo;
  const restrictedVisible = !!props.setup?.restricted && (activeStep === 1 || activeStep === 2);
  // Quiet when ready, expanded when action is needed; tap overrides.
  const checksOpen = checksChoice ?? ready < props.checks.length;
  const setChecksOpen = (v: boolean) => setChecksChoice(v);

  /* Check/step items are upstream CheckCards (expandable cards,
     full-card StateLayer, never button rows) nested inside
     MorphSection + LayoutGroup below: a card expanding morphs
     its height-only region, siblings glide via layout and the
     card ancestor morphs - nested both ways, zero fade. */

  const setupVisible = !!props.setup && page === 'home' && ready < props.checks.length;

  return (
    <main style={{ minHeight: '100dvh', background: p.Base.Surface[1], color: p.Base.Content[1], fontFamily: shadeFonts.Readable, padding: `${S.L}px ${S.L}px ${S.XL}px`, boxSizing: 'border-box' }}>
      {/* Exact Starfall custom scrollbar (styles.css): Space.XS bar,
          Content 3 diffused, no track/buttons/corner, short centered
          thumb, deepens hover/drag. Tokens from theme.ts. */}
      <style>{`
        html { scrollbar-gutter: stable; -webkit-tap-highlight-color: transparent; }
        * { -webkit-tap-highlight-color: transparent; }
        button, a, input, [role="button"] { transition: background-color var(--shade-time-3x) ease-out, color var(--shade-time-3x) ease-out; }
        button:active, a:active, [role="button"]:active { -webkit-tap-highlight-color: transparent; }
        @supports not selector(::-webkit-scrollbar) {
          * { scrollbar-width: thin; scrollbar-color: var(--shade-scrollbar-thumb) transparent; }
        }
        *::-webkit-scrollbar { width: var(--shade-scrollbar-size); height: 0; }
        *::-webkit-scrollbar-track, *::-webkit-scrollbar-corner { background: transparent; }
        *::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
        *::-webkit-scrollbar-thumb {
          --scrollbar-thumb-current: var(--shade-scrollbar-thumb);
          background: linear-gradient(to bottom, transparent 0 calc(50% - var(--shade-space-4xl)), var(--scrollbar-thumb-current) calc(50% - var(--shade-space-4xl)) calc(50% + var(--shade-space-4xl)), transparent calc(50% + var(--shade-space-4xl)) 100%);
          border-radius: var(--shade-radius-s);
        }
        *::-webkit-scrollbar-thumb:hover { --scrollbar-thumb-current: var(--shade-scrollbar-thumb-hover); }
        *::-webkit-scrollbar-thumb:active { --scrollbar-thumb-current: var(--shade-scrollbar-thumb-active); }
      `}</style>
      {/* One LayoutGroup: framer layout propagation (cards, rows,
          segmented tabs) is scoped to this shell, nested both
          ways — child expands morph ancestors/siblings, parent
          morphs carry Morph children. Zero fade everywhere. */}
      <LayoutGroup id="pod-shell">
      <div style={{ maxWidth: props.maxWidth ?? (S['14XL'] + S['13XL'] + S['3XL']), width: '100%', margin: '0 auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: S.XL, boxSizing: 'border-box' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: S.S }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: S.S, minWidth: 0 }}>
            <div style={{ flex: 'none', display: 'flex' }}>{props.icon}</div>
            <h1 style={{ margin: 0, fontSize: T.Title.M.fontSize, lineHeight: T.Title.M.lineHeight, fontWeight: T.Title.M.fontWeight, whiteSpace: 'nowrap' }}>{props.name}</h1>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: S.M }}>
            {/* Theme toggle fill = tab container div fill (Base Surface[3],
                SegmentedTab track): adjacent header controls read as one
                group, never Surface[2] beside Surface[3] (2026-12-29). */}
            <div style={{ flex: 'none' }}><Button variant="secondary" size="M" style={{ width: S['5XL'], height: S['5XL'], minWidth: S['5XL'], minHeight: S['5XL'], flex: 'none' }} aria-label={mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              icon={mode === 'dark' ? <Sun size={S.XL - S.XS} weight="bold" /> : <Moon size={S.XL - S.XS} weight="bold" />} onClick={props.onToggleMode} /></div>
            <div style={{ width: `min(${S['9XL'] + S['5XL']}px, calc(100vw - ${S['9XL'] + S['5XL'] + S['5XL'] + S.XL + S.L + S.S}px))`, flex: 'none' }}>
              <SegmentedTab ariaLabel={`${props.name} pages`} layoutId="pod-pages" activeTab={page} onTabClick={props.onPage}
                tabs={[{ id: 'home', title: 'Home' }, { id: 'settings', title: 'Settings' }]} />
            </div>
          </div>
        </header>

        <Expand open={!!props.notice} collapseGap={S.XL}>
          <Morph role="status" style={{ ...card, padding: `${S.L}px ${S.XL}px`, background: p.Success.Surface[1], color: p.Success.Content[1], fontSize: T.Body.M.fontSize }}>{props.notice}</Morph>
        </Expand>

        <MorphSwap swapKey={setupVisible ? 'setup' : page}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: S.XL, boxSizing: 'border-box' }}>
        {setupVisible && props.setup ? <>
          <MorphSection style={card} aria-label="Finish setup">
            <Morph layout="position" style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: S.L }}>
              {title('Finish setup')}
              <span style={{ color: p.Base.Content[2], fontSize: T.Body.M.fontSize, whiteSpace: 'nowrap' }}>{ready} of {props.checks.length} ready</span>
            </Morph>
            {body(props.setup.intro)}
            <Expand open={restrictedVisible && !!props.setup.restricted}>
              {props.setup.restricted && (
                <Morph style={{ marginTop: S.L, background: p.Warning.Surface[1], borderRadius: R.L, padding: S.L, ...getBorder1px(diffusedBorderColor(p.Warning.Content[1], diffusedBorderStrongOpacity)) }}>
                  <div style={{ color: p.Warning.Content[1], fontSize: T.Body.L.fontSize, fontWeight: T.Title.S.fontWeight }}>{props.setup.restricted.title}</div>
                  {body(props.setup.restricted.body)}
                  <div style={{ marginTop: S.L }}><Button variant="primary" size="L" label={props.setup.restricted.actionLabel} onClick={props.setup.restricted.onAction} /></div>
                </Morph>)}
            </Expand>
            <LayoutGroup id="pod-setup-checks">
            <motion.div layout role="group" aria-label="Setup steps" style={{ display: 'grid', gap: S.S, marginTop: S.L }}>
              {props.checks.map((c, i) => (
                <CheckCard key={c.label} check={c} mode={mode} regionId={`pod-setup-check-${i}`}
                  expanded={i === activeStep}
                  onToggle={() => setManualStep(activeStep === i ? -1 : i)}
                  actionVariant={restrictedVisible ? 'secondary' : 'primary'} />
              ))}
            </motion.div>
            </LayoutGroup>
            <Expand open={!!props.setup.tailnetHint}><div style={{ marginTop: S.L }}>{props.setup.tailnetHint && <Button variant="tertiary" size="M" onClick={props.setup.tailnetHint.onClick}
              style={{ width: '100%', height: 'auto', padding: `${S.M}px ${S.L}px`, margin: `-${S.M}px -${S.L}px`, justifyContent: 'flex-start', fontFamily: shadeFonts.Readable, fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight, textAlign: 'left', whiteSpace: 'normal' }}>
              <span style={{ display: 'block', flex: 1, minWidth: 0, whiteSpace: 'normal', textAlign: 'left' }}>{props.setup.tailnetHint.text}</span>
            </Button>}</div></Expand>
            <Expand open={props.setup.canSkip}><div style={{ marginTop: S.M }}>{textLink('Continue without all permissions →', props.setup.onContinue, 'default', { standalone: true })}</div></Expand>
          </MorphSection>
        </> : page === 'home' ? <>
          <MorphSection style={banner(paused ? 'warning' : 'success')} aria-label="Status">
            <div role="status" aria-live="polite">
              <div style={{ display: 'flex', alignItems: 'center', gap: S.S, flexWrap: 'nowrap', whiteSpace: 'nowrap' }}>
                <span aria-hidden="true" style={{ flex: 'none', width: S.S, height: S.S, borderRadius: '50%', background: paused ? p.Warning.Surface[1] : p.Success.Surface[1], ...getBorder1px(diffusedBorderColor(paused ? p.Warning.Content[1] : p.Success.Content[1])), transition: 'background-color var(--shade-time-3x) ease-out' }} />
                <span style={{ color: paused ? p.Warning.Content[1] : p.Success.Content[1], fontSize: T.Title.M.fontSize, fontWeight: T.Title.M.fontWeight, transition: 'color var(--shade-time-3x) ease-out' }}>{paused ? 'Paused' : 'Live'}</span>
              </div>
              {body(props.pauseBody)}
            </div>
            <div style={{ flex: 'none' }}><Button layout variant="primary" size="L" label={paused ? 'Resume' : 'Pause'} onClick={props.onPauseToggle} /></div>
          </MorphSection>

          <Expand open={!!props.alert} collapseGap={S.XL}>
            {props.alert && <MorphSection style={banner('warning')} aria-label="Needs attention">
              <span style={{ color: p.Warning.Content[1], fontSize: T.Body.L.fontSize }}>{props.alert.text}</span>
              <div style={{ flex: 'none' }}><Button layout variant="secondary" size="L" label={props.alert.actionLabel} onClick={props.alert.onAction} /></div>
            </MorphSection>}
          </Expand>

          <MorphSection style={card} aria-label="Pairing">
            <Morph layout="position" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L }}>
              {label('Pairing code')}
              <div style={{ display: 'flex', gap: S.L }}>
                {textLink(props.codeCopied ? 'Copied' : 'Copy', props.onCopyCode, props.codeCopied ? 'success' : 'default', { ariaLabel: props.codeCopied ? 'Pairing code copied' : 'Copy pairing code' })}
                {textLink(props.newCodeLabel ?? 'New', props.onNewCode, 'default', { ariaLabel: 'New pairing code' })}
              </div>
            </Morph>
            <Morph layout="position" style={{ fontFamily: shadeFonts.Readable, fontSize: S['3XL'], lineHeight: `${S['5XL']}px`, fontWeight: T.Title.M.fontWeight, letterSpacing: S.S, color: p.Base.Content[1], margin: `${S.M}px 0 0` }}>{props.pairingCode}</Morph>
            {body(props.pairingHelper)}
            {divider}
            <Morph layout="position" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L }}>
              {label('MCP URL')}
              <div style={{ display: 'flex', gap: S.L }}>
                {textLink(props.urlCopied ? 'Copied' : 'Copy', props.onCopyUrl, props.urlCopied ? 'success' : 'default', { ariaLabel: props.urlCopied ? 'MCP URL copied' : 'Copy MCP URL' })}
                {textLink('Share', props.onShareUrl, 'default', { ariaLabel: 'Share MCP URL' })}
              </div>
            </Morph>
            <Morph layout="position" style={{ fontFamily: shadeFonts.Data, fontSize: T.Body.M.fontSize, marginTop: S.S, overflowWrap: 'anywhere' }}>{props.mcpUrl}</Morph>
            <Expand open={!!props.agentPrompt}>
              {props.agentPrompt && <Morph layout="position" style={{ marginTop: S.L }}>
                <Button layout variant="secondary" state={props.agentPrompt.copied ? 'success' : 'default'} size="M" label={props.agentPrompt.copied ? 'Copied' : props.agentPrompt.label} onClick={props.agentPrompt.onCopy} />
                {body(props.agentPrompt.hint)}
              </Morph>}
            </Expand>
          </MorphSection>

          <MorphSection style={card} aria-label="Access and protection">
            {title('Access & Protection')}
            <Morph layout="position" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L, marginTop: S.L }}>
              <div>
                <div style={{ fontSize: T.Title.S.fontSize, fontWeight: T.Title.S.fontWeight }}>Connected clients</div>
                {props.clients.length === 0 && body('No clients connected yet.')}
              </div>
              <ExpandX open={props.clients.length > 0} collapseGap={S.L}>
                <div style={{ width: 'max-content' }}><Button variant="primary" state="error" size="M" label="Revoke All" onClick={props.onRevokeAll} /></div>
              </ExpandX>
            </Morph>
            <Expand open={props.clients.length > 0}>
              {/* Gestalt common-region: no inner bordered box inside the
                  card; proximity + row dividers group the clients. */}
              <Morph style={{ marginTop: S.S }}>
                <AnimatePresence initial={false}>
                {props.clients.map((c, i) => (
                  <MorphListItem key={c.id}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L, padding: `${S.L}px 0`, ...(i > 0 ? getBorder1pxEdge(diffusedBorderColor(p.Base.Content[1]), 'top') : {}) }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: T.Body.L.fontSize }}>{c.name}</div>
                        <div style={{ color: p.Base.Content[2], fontSize: T.Body.S.fontSize, marginTop: S.XS }}>{c.meta}</div>
                      </div>
                      {/* Canonical primary+error pill Button exact, same as
                          Revoke All: Button size M owns Space.M/Space.XL
                          padding, never a bare text link with negative
                          margins eating its visible padding. */}
                      <div style={{ flex: 'none', width: 'max-content' }}>
                        <Button variant="primary" state="error" size="M" label="Revoke" aria-label={`Revoke ${c.name}`} onClick={() => props.onRevoke(c)} />
                      </div>
                    </div>
                  </MorphListItem>
                ))}
                </AnimatePresence>
              </Morph>
            </Expand>
            <Expand open={!!props.accessExtra}><>{divider}{props.accessExtra}</></Expand>
            {toggleRow(props.guard)}
            {toggleRow(props.control)}
            {toggleRow(props.keepScreen)}
            {screenshotsRow}
          </MorphSection>
          {props.homeExtra}
        </> : page === 'settings' ? <>
          <MorphSection style={card} aria-label="Network">
            {title('Network')}
            <Morph layout="position" style={{ marginTop: S.L }}>
              <SegmentedTab ariaLabel="Network" layoutId="pod-network" activeTab={props.network.value} onTabClick={props.network.onChange} tabs={props.network.options} />
            </Morph>
            <div style={{ marginTop: S.XS }}>{body(props.network.helper)}</div>
            {divider}
            {fieldLabel(props.network.hostnameLabel, 0, hostnameId)}
            <Morph layout="position" style={{ display: 'flex', gap: S.M, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Input id={hostnameId} autoComplete="off" style={{ boxSizing: 'border-box' }} ariaLabel={props.network.hostnameLabel} value={props.network.hostname} onChange={e => props.network.onHostname(e.target.value)} />
              </div>
              <div style={{ flex: 'none' }}><Button variant="primary" size="M" label="Save & Restart" onClick={props.network.onSaveHostname} /></div>
            </Morph>
            <Expand open={!!props.diagnostics}>
            {props.diagnostics && <>
              {divider}
              <Morph layout="position" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L }}>
                {fieldLabel('Diagnostics', 0)}
                {textLink(diagOpen ? 'Hide' : 'Show', () => setDiagOpen(!diagOpen), 'default', { ariaLabel: diagOpen ? 'Hide diagnostics' : 'Show diagnostics', expanded: diagOpen, controls: diagRegionId })}
              </Morph>
              <Expand open={diagOpen}><Morph layout="position" id={diagRegionId} role="region" aria-label="Diagnostics">
              {/* No inner bordered pre box inside the card (Gestalt). */}
              <pre aria-label="Diagnostics log" style={{ margin: 0, padding: `${S.S}px 0`, color: p.Base.Content[2], fontFamily: shadeFonts.Data, fontSize: T.Body.S.fontSize, lineHeight: T.Body.M.lineHeight, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: S['13XL'] + S['3XL'], overflow: 'auto' }}>{props.diagnostics.text}</pre>
              <div style={{ display: 'flex', gap: S.M, flexWrap: 'wrap', marginTop: S.M }}>
                <Button layout variant="secondary" state={props.diagnostics.copied ? 'success' : 'default'} size="M" label={props.diagnostics.copied ? 'Copied' : 'Copy diagnostics'} onClick={props.diagnostics.onCopy} />
                <Button layout variant="secondary" size="M" label={props.diagnostics.checkLabel} onClick={props.diagnostics.onCheck} />
              </div>
              </Morph></Expand>
            </>}
            </Expand>
          </MorphSection>

          <MorphSection style={card} aria-label="System checks">
            <Morph layout="position" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L }}>
              {title('System checks')}
              {textLink(`${ready}/${props.checks.length} ready · ${checksOpen ? 'Hide' : 'Show'}`, () => setChecksOpen(!checksOpen), ready === props.checks.length ? 'success' : 'default', { ariaLabel: `System checks, ${ready} of ${props.checks.length} ready, ${checksOpen ? 'hide' : 'show'}`, expanded: checksOpen, controls: checksRegionId })}
            </Morph>
            <Expand open={checksOpen}>
                <LayoutGroup id="pod-settings-checks">
                <motion.div layout id={checksRegionId} role="group" aria-label="System check cards" style={{ display: 'grid', gap: S.S, marginTop: S.L }}>
                  {props.checks.map((c, i) => (
                    <CheckCard key={c.label} check={c} mode={mode} regionId={`pod-settings-check-${i}`}
                      expanded={i === settingsStep}
                      onToggle={() => setManualSettingsStep(settingsStep === i ? -1 : i)}
                      actionVariant="secondary" />
                  ))}
                </motion.div>
                </LayoutGroup>
            </Expand>
          </MorphSection>
          <MorphSection style={card} aria-label="Notification webhook">
            <Morph layout="position" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L }}>
              {title('Notification webhook')}{label(props.webhook.status)}
            </Morph>
            {body(props.webhook.body)}
            {fieldLabel('Webhook URL', S.L, webhookUrlId)}
            <Input id={webhookUrlId} autoComplete="off" style={{ boxSizing: 'border-box' }} ariaLabel="Webhook URL" value={props.webhook.url} placeholder="https://example.com/hook" onChange={e => props.webhook.onUrl(e.target.value)} />
            {/* Shade-DS Accordion exact (ported 2026-12-29): canonical
                disclosure, header aligns card inset, no bespoke link. */}
            <div style={{ marginTop: S.M }}><Accordion title="More options" defaultOpen={!!props.webhook.apps}>
            {fieldLabel('Signing secret (optional)', S.S, webhookSecretId)}
            <Input id={webhookSecretId} autoComplete="new-password" style={{ boxSizing: 'border-box' }} ariaLabel="Signing secret" type="password" value={props.webhook.secret} placeholder="Signs each delivery with HMAC-SHA256" onChange={e => props.webhook.onSecret(e.target.value)} />
            {fieldLabel('Apps filter (optional)', S.L, webhookAppsId)}
            <Input id={webhookAppsId} autoComplete="off" style={{ boxSizing: 'border-box' }} ariaLabel="Apps filter" value={props.webhook.apps} placeholder="com.whatsapp, com.kakao.talk" onChange={e => props.webhook.onApps(e.target.value)} />
            <div style={{ marginTop: S.XS }}>{body('Leave blank to send every app allowed by Sensitive App Guard.')}</div>
            </Accordion></div>
            <Morph layout="position" style={{ display: 'flex', gap: S.M, marginTop: S.L }}>
              <div style={{ flex: 1, flexBasis: 0, minWidth: 0 }}><Button variant="primary" size="L" style={{ width: '100%' }} label="Save" aria-label="Save notification webhook" onClick={props.webhook.onSave} /></div>
              <ExpandFlex open={props.webhook.status === 'On'} collapseGap={S.M}>
                <Button variant="secondary" size="L" style={{ width: '100%', whiteSpace: 'nowrap' }} label="Send Test" onClick={props.webhook.onTest} />
              </ExpandFlex>
            </Morph>
            <Expand open={!!props.webhook.note}><Morph layout="position" style={{ marginTop: S.S }}>{body(props.webhook.note)}</Morph></Expand>
          </MorphSection>
          {props.settingsExtra}
        </> : null}
        </div>
        </MorphSwap>
      </div>
      </LayoutGroup>
    </main>
  );
}
