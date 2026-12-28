import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const shell=readFileSync('src/shared/PodShell.tsx','utf8');
const app=readFileSync('src/App.tsx','utf8')+shell;
const stateLayer=readFileSync('src/shared/components/core/sub-components/StateLayer.tsx','utf8');
const hoverRows=readFileSync('src/shared/components/core/HoverPillRows.tsx','utf8');
const button=readFileSync('src/shared/components/core/Button.tsx','utf8');
const segmented=readFileSync('src/shared/components/core/SegmentedTab.tsx','utf8');
const theme=readFileSync('src/shared/theme.ts','utf8');
const spacing=[...shell.matchAll(/(?:margin|padding|gap|width|height|fontSize|letterSpacing)(?:Left|Right|Top|Bottom)?\s*:\s*(\d+)/g)].map(m=>+m[1]);
const checks={
  'exact Button/Toggle/SegmentedTab/Input': ["components/core/Button","components/core/Toggle","components/core/SegmentedTab","components/core/Input"].every(s=>shell.includes(s)),
  'Shade tokens + getBorder1px, no plain border': shell.includes('shadeTokens') && shell.includes('getBorder1px') && !/border\s*:\s*['"`]?\d/.test(app),
  'Home/Settings header + theme toggle': ['Home','Settings','Switch to light theme'].every(s=>shell.includes(s)),
  'exact DroidPod home layout': ['Paused','Resume','Accessibility service is off.','Fix','Pairing code','Copy','New','MCP URL','Share','Access & Protection','Connected clients','Revoke All','Revoke','Protect sensitive apps','Control indicator',].every(s=>app.includes(s)),
  'exact DroidPod settings layout': ['Network','Public Funnel','Tailnet Only','Tailscale hostname','Save & Restart','Keep screen on while controlling','Notification webhook','Webhook URL','Signing secret (optional)','Apps filter (optional)','Send Test','System checks','Notifications','Accessibility service','Notification access','Battery optimization','Tailscale & Funnel','Open Accessibility Settings','Open Notification Access','Allow Background Use','Allow Notifications'].every(s=>app.includes(s)) && !app.includes('Confirm screenshot permission.'),
  'diagnostics merged into Network card, one home, not Debug console': shell.indexOf("fieldLabel('Diagnostics', 0)") > shell.indexOf('Save & Restart') && shell.indexOf("fieldLabel('Diagnostics', 0)") < shell.indexOf('System checks') && (app.match(/Copy diagnostics/g)||[]).length===1 && (app.match(/Check Funnel/g)||[]).length===1 && (app.match(/Diagnostics log/g)||[]).length===1,
  'screenshot settings in Home Access & Protection, no duplicate': ['Screenshots (Android 10 and older)','Enable screenshots'].every(s=>app.includes(s)) && shell.indexOf('{screenshotsRow}') > shell.indexOf('Access & Protection') && shell.indexOf('{screenshotsRow}') < shell.indexOf("page === 'settings'") && (shell.match(/screenshotsRow/g)||[]).length===2,
  'one setup first screen, exact phone flow': ['Finish setup','of {props.checks.length} ready','Complete these steps once to turn this phone into a standalone MCP server.','Continue without all permissions','Allow restricted settings first (Android 13+)','Want private tailnet-only access instead of Public Funnel?','setup_completed_once','canSkip: live','Connecting to Tailscale'].every(x=>app.includes(x)),
  'no native phone UI': !app.includes('open_native') && !app.includes('Phone settings'),
  'Live/Paused one row, no duplicate': shell.includes("flexWrap: 'nowrap'") && !app.includes('● Live'),
  'no bottom/footer text': !app.includes('<footer') && !app.includes('fork proposal') && !app.includes('v0.7.2'),
  '4px spacing system': spacing.every(n=>n%4===0),
  'proximity grouping scale: within XS/S, between groups L, between cards XL': shell.includes('Proximity scale') && shell.includes("gridTemplateColumns: 'minmax(0, 1fr)', gap: S.XL") && shell.includes('margin: `${S.L}px 0`, ...getBorder1pxEdge') && !shell.includes("display: 'flex', gap: S.XL") && shell.includes("fieldLabel(props.network.hostnameLabel, 0)") && shell.includes("fieldLabel('Diagnostics', 0)"),
  'StateLayer ease-out grow / ease-in shrink, exactly Time 3x (300ms)': theme.includes('"3x": 300') && (stateLayer.match(/shadeTokens\.Time\["3x"\] \/ 1000/g)||[]).length===2 && stateLayer.includes('ease: [0.22, 1, 0.36, 1]') && stateLayer.includes('ease: [0.4, 0, 1, 1]') && stateLayer.includes('STATE_LAYER_MOVE_TRANSITION = STATE_LAYER_GROW_TRANSITION'),
  'one free StateLayer per container, reused not retriggered': stateLayer.includes('prev.length') && !stateLayer.includes('[...prev,') && hoverRows.includes('hover-state-layer-${generation}') && !hoverRows.includes("type: 'spring'"),
  'every hover surface reuses shared 300ms transition, no fast springs': [hoverRows,button,segmented].every(s=>s.includes('STATE_LAYER_GROW_TRANSITION')) && hoverRows.includes('STATE_LAYER_SHRINK_TRANSITION') && !button.includes('stiffness: 400') && !segmented.includes('stiffness: 400') && segmented.includes("theme.time['Time.3x']"),
  'pod standard locked: 24 card padding, 24 card gap, Phosphor icons': shell.includes('padding: S.XL') && shell.includes('gap: S.XL') && theme.includes('XL: 24') && shell.includes("from '@phosphor-icons/react'") && ['Sun','Moon','Check','Circle'].every(s=>shell.includes(s)),
  'crash reports card reuses familiar patterns, off by default copy': ['Crash reports (Sentry)','Off by default','Send crash reports','Sentry DSN','save_sentry','sentry_dsn_set','never screen text, typed text, clipboard, files or tokens'].every(s=>app.includes(s)) && app.indexOf('Crash reports (Sentry)') < app.indexOf('Reset Tailscale node'),
  '100% shared surface: shared imports no platform, App is adapter+wiring only': !shell.includes('platform/') && !theme.includes('platform/') && app.includes("from './platform/adapter'") && app.includes("from './shared/PodShell'") && !app.includes('DroidPodNative') && !app.includes('/owner/api/'),
  'progressive disclosure: one primary per step/card, advanced collapsed': ['diagOpen','webhookMore','activityOpen','restrictedVisible','More options','Turn it on to add your Sentry DSN.'].every(x=>app.includes(x)) && shell.includes("variant={restrictedVisible ? 'secondary' : 'primary'}") && shell.includes("props.webhook.status === 'On'") && shell.includes('!props.screenshots.done') && !shell.includes("variant=\"primary\" size=\"M\" label={props.diagnostics.copied"),
  'access scope list + client scopes + agent-updates toggle, backend-real': ['phone:read phone:control','Read only · phone:read','scopeLabel(c.scopes)','Let agents update DroidPod','set_agent_updates','agent_updates'].every(s=>app.includes(s)),
  'global hover CSS 300ms token, Framer owns transform': shell.includes('var(--shade-time-3x) ease-out') && !shell.includes('transform var(--shade-time-3x)') && !shell.includes('opacity var(--shade-time-3x)'),
  'canonical HoverPillRows: one free layer, transform glide, scale-only, keyboard focus': hoverRows.includes('animate={{ x: rect.left, y: rect.top }}') && hoverRows.includes('animate={{ scale: visible ? 1 : 0 }}') && hoverRows.includes('onFocusCapture: handleFocus') && !hoverRows.includes('animate={{\n        top:') && !/width: visible/.test(hoverRows) && stateLayer.includes('animate={{ scale: layer.isActive ? 1 : 0 }}'),
  'PodShell check/step rows use HoverPillRows Radius.Full': (shell.match(/<HoverPillRows pillRadius=\{R\.Full\}/g)||[]).length===2 && (shell.match(/data-hover-row/g)||[]).length===4,
  'no opacity animation in ui/src': !/(?:animate|initial|exit)=\{\{[^}]*opacity/.test(app+hoverRows+stateLayer+segmented) && !segmented.includes('opacity: isActive'),
  'buttons >=48 auto Shade padding, soft ripple kept': shell.includes("minHeight: S['5XL'], minWidth: S['5XL']") && shell.includes("width: S['5XL'], height: S['5XL']") && button.includes("minHeight: theme.space['Space.5XL']") && button.includes('RippleLayer'),
};
let fail=0; for(const [k,v] of Object.entries(checks)){console.log(v?'ok':'FAIL',k); if(!v)fail++}
process.exit(fail?1:0);
