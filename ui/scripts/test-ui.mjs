import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const shell=readFileSync('src/PodShell.tsx','utf8');
const app=readFileSync('src/App.tsx','utf8')+shell;
const spacing=[...shell.matchAll(/(?:margin|padding|gap|width|height|fontSize|letterSpacing)(?:Left|Right|Top|Bottom)?\s*:\s*(\d+)/g)].map(m=>+m[1]);
const checks={
  'exact Button/Toggle/SegmentedTab/Input': ["components/core/Button","components/core/Toggle","components/core/SegmentedTab","components/core/Input"].every(s=>shell.includes(s)),
  'Shade tokens + getBorder1px, no plain border': shell.includes('shadeTokens') && shell.includes('getBorder1px') && !/border\s*:\s*['"`]?\d/.test(app),
  'Home/Settings header + theme toggle': ['Home','Settings','Switch to light theme'].every(s=>shell.includes(s)),
  'exact DroidPod home layout': ['Paused','Resume','Accessibility service is off.','Fix','Pairing code','Copy','New','MCP URL','Share','Access & Protection','Connected clients','Revoke All','Revoke','Protect sensitive apps','Control indicator','Screenshots (Android 10 and older)','Enable screenshots'].every(s=>app.includes(s)),
  'exact DroidPod settings layout': ['Network','Public Funnel','Tailnet Only','Tailscale hostname','Save & Restart','Keep screen on while controlling','Notification webhook','Webhook URL','Signing secret (optional)','Apps filter (optional)','Send Test','System checks','Notifications','Accessibility service','Notification access','Battery optimization','Tailscale & Funnel','Open Settings'].every(s=>app.includes(s)),
  'Live/Paused one row, no duplicate': shell.includes("flexWrap: 'nowrap'") && !app.includes('● Live'),
  'no bottom/footer text': !app.includes('<footer') && !app.includes('fork proposal') && !app.includes('v0.7.2'),
  '4px spacing system': spacing.every(n=>n%4===0),
};
let fail=0; for(const [k,v] of Object.entries(checks)){console.log(v?'ok':'FAIL',k); if(!v)fail++}
process.exit(fail?1:0);
