import React, { useEffect, useState } from 'react';
import PodShell, { type PodClient } from './PodShell';
import podIcon from './assets/pod-icon.png';
import { applyShadeTokens, getShadePalette, type ShadeResolvedTheme } from './theme';

const initialClients: PodClient[] = [
  { id: 'muse-1', name: 'Muse', meta: 'Paired Dec 13, 13:30 · phone:read · phone:control' },
  { id: 'muse-2', name: 'Muse', meta: 'Paired Dec 13, 13:33 · phone:read' },
  { id: 'upsy', name: 'Upsy', meta: 'Paired Dec 18, 16:27 · phone:read · phone:control' },
];
const MCP_URL = 'https://droidpod.your-tailnet.ts.net/mcp';

export default function App() {
  const params = new URLSearchParams(location.search);
  const [mode, setMode] = useState<ShadeResolvedTheme>(params.get('theme') === 'light' ? 'light' : 'dark');
  const [page, setPage] = useState(params.get('page') === 'settings' ? 'settings' : 'home');
  const [paused, setPaused] = useState(params.get('state') !== 'live');
  const [clients, setClients] = useState(initialClients);
  const [code, setCode] = useState('482 913');
  const [guard, setGuard] = useState(true);
  const [control, setControl] = useState(true);
  const [accessibilityOk, setAccessibilityOk] = useState(params.get('state') === 'live');
  const [keepScreen, setKeepScreen] = useState(true);
  const [network, setNetwork] = useState('funnel');
  const [hostname, setHostname] = useState('droidpod');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookApps, setWebhookApps] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => { applyShadeTokens(document.documentElement, mode); }, [mode]);
  const p = getShadePalette(mode);
  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); } catch { /* copy by hand */ }
    setCopied(key); setTimeout(() => setCopied(''), 2000);
  };

  return <PodShell
    name="DroidPod"
    icon={<img src={podIcon} alt="" width={28} height={28} style={{borderRadius:7,display:'block'}} />}
    mode={mode} onToggleMode={() => setMode(mode === 'dark' ? 'light' : 'dark')}
    page={page} onPage={setPage} paused={paused} notice={notice}
    pauseBody={paused ? 'Remote access and webhooks are off until you resume.' : 'Remote access and webhooks are on. Agents can use this phone within granted scopes.'}
    onPauseToggle={() => { setPaused(!paused); setNotice(paused ? 'Resumed. Agents can connect again.' : 'Paused. All agent calls are refused.'); }}
    alert={!accessibilityOk ? { text: 'Accessibility service is off.', actionLabel: 'Fix', onAction: () => { setAccessibilityOk(true); setNotice('Accessibility fixed. Screen reading is on.'); } } : undefined}
    pairingCode={code}
    pairingHelper="Enter this code on the browser consent page when connecting a new client."
    codeCopied={copied === 'code'} onCopyCode={() => copy('code', code.replace(' ', ''))}
    onNewCode={() => { setCode(String(Math.floor(100000 + Math.random() * 900000)).replace(/(\d{3})(\d{3})/, '$1 $2')); setNotice('New pairing code ready.'); }}
    mcpUrl={MCP_URL} urlCopied={copied === 'url'} onCopyUrl={() => copy('url', MCP_URL)}
    onShareUrl={async () => { try { await navigator.share({ title: 'DroidPod MCP', url: MCP_URL }); } catch { copy('url', MCP_URL); } }}
    clients={clients}
    onRevoke={c => { setClients(clients.filter(x => x.id !== c.id)); setNotice(`${c.name} revoked.`); }}
    onRevokeAll={() => { setClients([]); setNotice('All clients revoked.'); }}
    guard={{ label: 'Protect sensitive apps', body: 'Blocks banking, 2FA authenticators, password managers, and wallets', on: guard, onToggle: () => setGuard(!guard) }}
    control={{ label: 'Control indicator', body: 'Shows a glowing screen border, a status label, and a cursor that glides to each tap and swipe while an agent is in control. Inputs wait up to 0.3 s for the cursor.', on: control, onToggle: () => setControl(!control) }}
    screenshots={{ label: 'Screenshots (Android 10 and older)', body: 'This Android version needs your permission before DroidPod can take screenshots for a paired agent. Nothing is captured until a screenshot is requested, and pausing or revoking access turns this off.', actionLabel: 'Enable screenshots', onAction: () => setNotice('Screenshot permission requested. Nothing is captured until an agent asks.') }}
    network={{
      value: network,
      options: [{ id: 'funnel', title: 'Public Funnel' }, { id: 'tailnet', title: 'Tailnet Only' }],
      helper: 'Public Funnel: for Claude, ChatGPT, Meta Muse · Tailnet Only: private to your Tailscale devices',
      onChange: id => { setNetwork(id); setNotice(id === 'funnel' ? 'Public Funnel on.' : 'Tailnet Only on.'); },
      hostnameLabel: 'Tailscale hostname', hostname, onHostname: setHostname,
      onSaveHostname: () => setNotice(`Hostname ${hostname} saved. Restarting DroidPod…`),
    }}
    keepScreen={{ label: 'Keep screen on while controlling', body: 'Keeps an unlocked screen on for up to 30 seconds after each control action. Reading does not extend it. Pause releases it immediately.', on: keepScreen, onToggle: () => setKeepScreen(!keepScreen) }}
    webhook={{
      status: webhookUrl ? 'On' : 'Off',
      body: 'Pushes each new notification as JSON to a public or tailnet endpoint.',
      url: webhookUrl, secret: webhookSecret, apps: webhookApps,
      onUrl: setWebhookUrl, onSecret: setWebhookSecret, onApps: setWebhookApps,
      onSave: () => setNotice('Notification webhook saved.'),
      onTest: () => setNotice(webhookUrl ? 'Test notification sent.' : 'Add a URL first, then send a test.'),
      note: webhookUrl ? 'On. New notifications are pushed as they arrive.' : 'Off. Add a URL to push new notifications as they arrive.',
    }}
    checks={[
      { label: 'Notifications', ok: true },
      { label: 'Accessibility service', ok: accessibilityOk, detail: 'Turn on DroidPod Accessibility to read and operate the screen.', actionLabel: 'Open Settings', onAction: () => { setAccessibilityOk(true); setNotice('Accessibility fixed. Screen reading is on.'); } },
      { label: 'Notification access', ok: true },
      { label: 'Battery optimization', ok: true },
      { label: 'Tailscale & Funnel', ok: true },
    ]}
  />;
}
