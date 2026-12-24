import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const shell=readFileSync('src/PodShell.tsx','utf8');
const app=readFileSync('src/App.tsx','utf8')+shell;
const spacing=[...shell.matchAll(/(?:margin|padding|gap|width|height|fontSize|letterSpacing)(?:Left|Right|Top|Bottom)?\s*:\s*(\d+)/g)].map(m=>+m[1]);
const checks={
  'exact Button/Toggle/SegmentedTab/Input': ["components/core/Button","components/core/Toggle","components/core/SegmentedTab","components/core/Input"].every(s=>shell.includes(s)),
  'Shade tokens + getBorder1px, no plain border': shell.includes('shadeTokens') && shell.includes('getBorder1px') && !/border\s*:\s*['"`]?\d/.test(app),
  'Home/Settings header + theme toggle': ['Home','Settings','Switch to light theme'].every(s=>shell.includes(s)),
  'exact DroidPod home layout': ['Paused','Resume','Accessibility service is off.','Fix','Pairing code','Copy','New','MCP URL','Share','Access & Protection','Connected clients','Revoke All','Revoke','Protect sensitive apps','Control indicator',].every(s=>app.includes(s)),
  'exact DroidPod settings layout': ['Network','Public Funnel','Tailnet Only','Tailscale hostname','Save & Restart','Keep screen on while controlling','Notification webhook','Webhook URL','Signing secret (optional)','Apps filter (optional)','Send Test','System checks','Notifications','Accessibility service','Notification access','Battery optimization','Tailscale & Funnel','Open Accessibility Settings','Open Notification Access','Allow Background Use','Allow Notifications','Screenshots (Android 10 and older)','Enable screenshots'].every(s=>app.includes(s)) && !app.includes('Confirm screenshot permission.') && shell.indexOf('props.screenshots.label') > shell.indexOf("page === 'settings'"),
  'one setup first screen, exact phone flow': ['Finish setup','of {props.checks.length} ready','Complete these steps once to turn this phone into a standalone MCP server.','Continue without all permissions','Allow restricted settings first (Android 13+)','Want private tailnet-only access instead of Public Funnel?','setup_completed_once','canSkip: live','Connecting to Tailscale'].every(x=>app.includes(x)),
  'no native phone UI': !app.includes('open_native') && !app.includes('Phone settings'),
  'Live/Paused one row, no duplicate': shell.includes("flexWrap: 'nowrap'") && !app.includes('● Live'),
  'no bottom/footer text': !app.includes('<footer') && !app.includes('fork proposal') && !app.includes('v0.7.2'),
  '4px spacing system': spacing.every(n=>n%4===0),
};
let fail=0; for(const [k,v] of Object.entries(checks)){console.log(v?'ok':'FAIL',k); if(!v)fail++}
process.exit(fail?1:0);
