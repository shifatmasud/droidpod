import React, { useCallback, useEffect, useRef, useState } from 'react';
import PodShell, { type PodClient } from './PodShell';
import podIconDark from './assets/pod-icon-dark.png';
import podIconLight from './assets/pod-icon-light.png';
import { applyShadeTokens, getShadePalette, type ShadeResolvedTheme } from './theme';

/* DroidPod owner web UI, served by tsfunnel at /owner.
   State: GET /owner/api/state (owner session). Actions: POST
   /owner/api/action with the session CSRF token. ?mock=1 renders sample
   data for screenshots/design only; real use never mocks. */

type Phone = {
  paused: boolean; pairing_code: string; mcp_url: string; funnel_ready: boolean;
  network_mode: string; hostname: string; sensitive_guard: boolean;
  show_overlay: boolean; keep_screen_on: boolean; webhook_url: string;
  webhook_secret_set: boolean; webhook_packages: string;
  accessibility_enabled: boolean; notification_listener_enabled: boolean;
  battery_optimization_ignored: boolean; post_notifications_granted: boolean;
  screenshot_consent?: string; model?: string; android?: string;
};
type Control = {
  clients: { client_id: string; client_name: string; created_at: number }[];
  paused: boolean; script_policy: string; effective_script_policy: string;
  pairing: { failures: number; locked_for_ms: number };
  webhook: { last_status?: string; last_error?: string };
};
type OwnerState = { csrf: string; mcp_url: string; control: Control; phone?: Phone; phone_error?: string; version?: string; theme_mode?: string };

const MOCK: OwnerState = {
  csrf: 'mock', mcp_url: 'https://droidpod.your-tailnet.ts.net/mcp', version: '0.13.0',
  control: {
    paused: false, script_policy: 'saved_only', effective_script_policy: 'saved_only',
    pairing: { failures: 0, locked_for_ms: 0 }, webhook: {},
    clients: [
      { client_id: 'muse-1', client_name: 'Muse', created_at: 1765600000 },
      { client_id: 'upsy', client_name: 'Upsy', created_at: 1766000000 },
    ],
  },
  phone: {
    paused: false, pairing_code: '482913', mcp_url: 'https://droidpod.your-tailnet.ts.net/mcp',
    funnel_ready: true, network_mode: 'funnel', hostname: 'droidpod',
    sensitive_guard: true, show_overlay: true, keep_screen_on: true,
    webhook_url: '', webhook_secret_set: false, webhook_packages: '',
    accessibility_enabled: true, notification_listener_enabled: true,
    battery_optimization_ignored: true, post_notifications_granted: true,
    screenshot_consent: 'not_granted', model: 'SM-M025F', android: '10',
  },
};

const fmtCode = (c: string) => c.replace(/(\d{3})(\d{3})/, '$1 $2');

/* Hybrid native shell: inside the Android app the exact same owner UI
   runs in a WebView; window.DroidPodNative is the privileged bridge
   (state + actions) provided by MainActivity. On the web it is absent
   and the /owner HTTP API is used. One UI, two transports. */
type NativeBridge = {
  state: () => string;
  action: (json: string) => string;
  copy: (text: string) => void;
  share: (text: string) => void;
};
const nativeBridge = (): NativeBridge | undefined =>
  (window as unknown as { DroidPodNative?: NativeBridge }).DroidPodNative;
const nativeTheme = (): ShadeResolvedTheme | undefined => {
  try {
    const b = nativeBridge();
    if (!b) return undefined;
    const t = (JSON.parse(b.state()) as { theme_mode?: string }).theme_mode;
    return t === 'light' || t === 'dark' ? t : undefined;
  } catch { return undefined; }
};

export default function App() {
  const params = new URLSearchParams(location.search);
  const mock = params.get('mock') === '1';
  const [mode, setMode] = useState<ShadeResolvedTheme>(
    params.get('theme') === 'light' ? 'light'
    : params.get('theme') === 'dark' ? 'dark'
    : nativeTheme()
    ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const [page, setPage] = useState(params.get('page') === 'settings' ? 'settings' : 'home');
  const [state, setState] = useState<OwnerState | null>(mock ? MOCK : null);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState('');
  const [hostname, setHostname] = useState(mock ? MOCK.phone!.hostname : '');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookApps, setWebhookApps] = useState('');
  const fieldsTouched = useRef(false);

  useEffect(() => { applyShadeTokens(document.documentElement, mode); }, [mode]);

  const apply = useCallback((s: OwnerState) => {
    setState(s);
    if (!fieldsTouched.current && s.phone) {
      setHostname(s.phone.hostname);
      setWebhookUrl(s.phone.webhook_url);
      setWebhookApps(s.phone.webhook_packages);
    }
  }, []);

  const load = useCallback(async () => {
    if (mock) return;
    const bridge = nativeBridge();
    if (bridge) {
      try { apply(JSON.parse(bridge.state()) as OwnerState); } catch { /* keep last state */ }
      return;
    }
    try {
      const r = await fetch('/owner/api/state', { credentials: 'same-origin' });
      if (r.status === 401) { location.reload(); return; }
      apply(await r.json());
    } catch { setNotice('Could not reach DroidPod. Check the phone is online.'); }
  }, [mock, apply]);

  useEffect(() => { void load(); }, [load]);
  // Native shell: poll bridge state so funnel/setup progress is live.
  useEffect(() => {
    if (!nativeBridge()) return;
    const id = setInterval(() => { void load(); }, 2000);
    return () => clearInterval(id);
  }, [load]);

  const act = useCallback(async (body: Record<string, unknown>, done: string) => {
    if (mock) { setNotice(done); return; }
    const bridge = nativeBridge();
    if (bridge) {
      try {
        const out = JSON.parse(bridge.action(JSON.stringify(body))) as { ok?: boolean; error?: string };
        if (!out.ok) { setNotice(`That did not work: ${out.error ?? 'unknown'}`); return; }
        setNotice(done);
      } catch { setNotice('That did not work.'); }
      void load();
      return;
    }
    if (!state) { setNotice(done); return; }
    try {
      const r = await fetch('/owner/api/action', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF': state.csrf },
        body: JSON.stringify(body),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { setNotice(out.error ? `That did not work: ${out.error}` : 'That did not work.'); return; }
      if (out.state) apply(out.state);
      setNotice(done);
    } catch { setNotice('Could not reach DroidPod. Check the phone is online.'); }
  }, [mock, state, apply, load]);

  const copy = async (key: string, text: string) => {
    const bridge = nativeBridge();
    if (bridge) bridge.copy(text);
    else try { await navigator.clipboard.writeText(text); } catch { /* copy by hand */ }
    setCopied(key); setTimeout(() => setCopied(''), 2000);
  };

  const p = getShadePalette(mode);
  if (!state) {
    return <main style={{ minHeight: '100dvh', background: p.Base.Surface[1], color: p.Base.Content[2], display: 'grid', placeItems: 'center', fontFamily: 'system-ui' }}>Loading DroidPod…</main>;
  }
  const phone = state.phone;
  const paused = phone?.paused ?? state.control.paused;
  const mcpUrl = phone?.mcp_url || state.mcp_url;
  const clients: PodClient[] = state.control.clients.map(c => ({
    id: c.client_id, name: c.client_name,
    meta: c.created_at ? `Paired ${new Date(c.created_at * 1000).toLocaleString()}` : 'Paired',
  }));
  const touch = () => { fieldsTouched.current = true; };

  return <PodShell
    name="DroidPod"
    icon={<img src={mode === 'dark' ? podIconDark : podIconLight} alt="" width={28} height={28} style={{ borderRadius: 7, display: 'block' }} />}
    mode={mode} onToggleMode={() => {
      const next = mode === 'dark' ? 'light' : 'dark';
      setMode(next);
      // In the app the choice is persisted natively so the native
      // screen and this shell always agree (the activity recreates).
      nativeBridge()?.action(JSON.stringify({ action: 'set_theme_mode', mode: next }));
    }}
    page={page} onPage={setPage} paused={paused} notice={notice || state.phone_error}
    pauseBody={paused ? 'Remote access and webhooks are off until you resume.' : 'Remote access and webhooks are on. Agents can use this phone within granted scopes.'}
    onPauseToggle={() => act({ action: 'set_paused', paused: !paused }, paused ? 'Resumed. Agents can connect again.' : 'Paused. All agent calls are refused.')}
    alert={phone && !phone.accessibility_enabled ? { text: 'Accessibility service is off.', actionLabel: 'Fix', onAction: () => act({ action: 'open_accessibility_settings' }, 'Accessibility settings opened on your phone.') } : undefined}
    pairingCode={phone ? fmtCode(phone.pairing_code) : '··· ···'}
    pairingHelper="Enter this code on the browser consent page when connecting a new client."
    codeCopied={copied === 'code'} onCopyCode={() => phone && copy('code', phone.pairing_code)}
    onNewCode={() => act({ action: 'rotate_pairing_code' }, 'New pairing code ready.')}
    mcpUrl={mcpUrl} urlCopied={copied === 'url'} onCopyUrl={() => copy('url', mcpUrl)}
    onShareUrl={async () => { const b = nativeBridge(); if (b) { b.share(mcpUrl); return; } try { await navigator.share({ title: 'DroidPod MCP', url: mcpUrl }); } catch { copy('url', mcpUrl); } }}
    clients={clients}
    onRevoke={c => act({ action: 'revoke', client_id: c.id }, `${c.name} revoked.`)}
    onRevokeAll={() => act({ action: 'revoke_all' }, 'All clients revoked. Sign in again to keep managing.')}
    guard={{ label: 'Protect sensitive apps', body: 'Blocks banking, 2FA authenticators, password managers, and wallets', on: phone?.sensitive_guard ?? true, onToggle: () => act({ action: 'set_guard', on: !(phone?.sensitive_guard ?? true) }, 'Sensitive app guard updated.') }}
    control={{ label: 'Control indicator', body: 'Shows a glowing screen border, a status label, and a cursor that glides to each tap and swipe while an agent is in control. Inputs wait up to 0.3 s for the cursor.', on: phone?.show_overlay ?? true, onToggle: () => act({ action: 'set_overlay', on: !(phone?.show_overlay ?? true) }, 'Control indicator updated.') }}
    screenshots={{
      label: 'Screenshots (Android 10 and older)',
      body: phone?.screenshot_consent === 'granted'
        ? 'Screenshot permission is on. Nothing is captured until an agent asks, and pausing or revoking access turns this off.'
        : 'This Android version needs your permission before DroidPod can take screenshots for a paired agent. Tap Enable, then confirm in the app on your phone.',
      actionLabel: phone?.screenshot_consent === 'granted' ? 'Enabled' : 'Enable screenshots',
      onAction: () => act({ action: nativeBridge() ? 'enable_screenshots' : 'open_app' }, nativeBridge() ? 'Confirm screenshot permission.' : 'DroidPod opened on your phone. Tap Enable screenshots there.'),
    }}
    network={{
      value: phone?.network_mode ?? 'funnel',
      options: [{ id: 'funnel', title: 'Public Funnel' }, { id: 'tailnet', title: 'Tailnet Only' }],
      helper: 'Public Funnel: for Claude, ChatGPT, Meta Muse · Tailnet Only: private to your Tailscale devices',
      onChange: id => act({ action: 'set_network_mode', mode: id }, id === 'funnel' ? 'Public Funnel on. Restarting…' : 'Tailnet Only on. Restarting…'),
      hostnameLabel: 'Tailscale hostname', hostname,
      onHostname: v => { touch(); setHostname(v); },
      onSaveHostname: () => act({ action: 'set_hostname', hostname }, `Hostname ${hostname} saved. Restarting DroidPod…`),
    }}
    keepScreen={{ label: 'Keep screen on while controlling', body: 'Keeps an unlocked screen on for up to 30 seconds after each control action. Reading does not extend it. Pause releases it immediately.', on: phone?.keep_screen_on ?? true, onToggle: () => act({ action: 'set_keep_screen', on: !(phone?.keep_screen_on ?? true) }, 'Keep screen on updated.') }}
    webhook={{
      status: webhookUrl ? 'On' : 'Off',
      body: 'Pushes each new notification as JSON to a public or tailnet endpoint.',
      url: webhookUrl, secret: webhookSecret, apps: webhookApps,
      onUrl: v => { touch(); setWebhookUrl(v); },
      onSecret: v => { touch(); setWebhookSecret(v); },
      onApps: v => { touch(); setWebhookApps(v); },
      onSave: () => act({ action: 'save_webhook', url: webhookUrl, secret: webhookSecret, packages: webhookApps }, webhookUrl ? 'Notification webhook saved.' : 'Notification webhook off.'),
      onTest: () => act({ action: 'test_webhook' }, 'Test notification sent.'),
      note: phone?.webhook_secret_set && !webhookSecret
        ? 'A signing secret is saved. Leave the field blank to keep it.'
        : webhookUrl ? 'On. New notifications are pushed as they arrive.' : 'Off. Add a URL to push new notifications as they arrive.',
    }}
    checks={[
      { label: 'Notifications', ok: phone?.post_notifications_granted ?? false, detail: 'Allow notifications so DroidPod can stay reachable.', actionLabel: 'Allow', onAction: () => act({ action: 'request_notifications' }, 'Notification permission requested.') },
      { label: 'Accessibility service', ok: phone?.accessibility_enabled ?? false, detail: 'Turn on DroidPod Accessibility to read and operate the screen.', actionLabel: 'Open Settings', onAction: () => act({ action: 'open_accessibility_settings' }, 'Accessibility settings opened on your phone.') },
      { label: 'Notification access', ok: phone?.notification_listener_enabled ?? false, detail: 'Allow notification access to read and reply to notifications.', actionLabel: 'Open Settings', onAction: () => act({ action: 'open_notification_access' }, 'Notification access settings opened.') },
      { label: 'Battery optimization', ok: phone?.battery_optimization_ignored ?? false, detail: 'Exempt DroidPod so Android does not stop it in the background.', actionLabel: 'Allow', onAction: () => act({ action: 'request_battery' }, 'Battery exemption requested.') },
      { label: 'Tailscale & Funnel', ok: phone?.funnel_ready ?? false },
    ]}
    settingsExtra={<>
      <section aria-label="Script policy" style={{ background: p.Base.Surface[2], borderRadius: 16, padding: 24 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Script policy</h2>
        <p style={{ color: p.Base.Content[2], fontSize: 14 }}>What agents may do with saved scripts. Current: {state.control.effective_script_policy.replaceAll('_', ' ')}.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {['off', 'saved_only', 'run_approve_save', 'full'].map(pol => (
            <button key={pol} type="button" onClick={() => act({ action: 'set_script_policy', script_policy: pol }, `Script policy: ${pol.replaceAll('_', ' ')}.`)}
              style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: state.control.script_policy === pol ? p.Base.Content[1] : p.Base.Surface[1], color: state.control.script_policy === pol ? p.Base.Surface[1] : p.Base.Content[1] }}>
              {pol.replaceAll('_', ' ')}
            </button>
          ))}
        </div>
        {state.control.pairing.locked_for_ms > 0 && (
          <p style={{ color: p.Base.Content[2], fontSize: 14 }}>
            Pairing is locked after wrong codes.{' '}
            <button type="button" onClick={() => act({ action: 'pairing_unlock' }, 'Pairing unlocked.')} style={{ background: 'none', border: 'none', color: p.Focus.Content[1], cursor: 'pointer', fontSize: 14 }}>Unlock pairing</button>
          </p>
        )}
      </section>
      {nativeBridge() && (
        <section aria-label="Phone settings" style={{ background: p.Base.Surface[2], borderRadius: 16, padding: 24 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Phone settings</h2>
          <p style={{ color: p.Base.Content[2], fontSize: 14 }}>Updates, protected apps, activity, diagnostics, black screen and saved scripts live on the phone screen.</p>
          <button type="button" onClick={() => act({ action: 'open_native' }, 'Phone settings opened.')}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Content[1], color: p.Base.Surface[1] }}>
            Open phone settings
          </button>
        </section>
      )}
      <section aria-label="Reset Tailscale" style={{ background: p.Base.Surface[2], borderRadius: 16, padding: 24 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Reset Tailscale node</h2>
        <p style={{ color: p.Base.Content[2], fontSize: 14 }}>Clears node keys and cached certificates, keeps permissions and paired clients, then signs in clean. Use when Tailscale is stuck connecting.</p>
        <button type="button" onClick={() => { if (confirm('Reset the Tailscale node? DroidPod will restart and sign in clean.')) void act({ action: 'reset_tailscale' }, 'Tailscale reset started.'); }}
          style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Error.Surface[1], color: p.Error.Content[1] }}>
          Reset node
        </button>
      </section>
    </>}
  />;
}
