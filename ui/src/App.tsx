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
  screenshot_consent?: string; model?: string; android?: string; sdk?: number;
  setup_completed_once?: boolean; accessibility_unbound?: boolean;
  notification_listener_granted?: boolean; auth_url?: string; setup_error?: string;
  funnel_help_url?: string; ts_start_error?: string; cert_provisioning?: boolean;
  cert_error?: string; guard_apps?: string[]; hardware_pause?: boolean; diagnostics?: string; app_version?: string; service_running?: boolean; rpc_listening?: boolean; control_result?: string; last_status?: string; update_latest?: string; update_phase?: string; update_checks?: boolean; activity_last_at?: number; activity_last_client?: string;
};
type Control = {
  clients: { client_id: string; client_name: string; created_at: number }[];
  paused: boolean; script_policy: string; effective_script_policy: string;
  pairing: { failures: number; locked_for_ms: number };
  webhook: { last_status?: string; last_error?: string };
  scripts?: { name: string; description: string; approved: boolean; enabled: boolean }[];
};
type Activity = { kind: string; tool?: string; client_name?: string; result?: string; error_code?: string; detail?: string; first_at?: number; last_at?: number; count?: number };
type OwnerState = { activity?: Activity[]; csrf: string; mcp_url: string; control: Control; phone?: Phone; phone_error?: string; version?: string; theme_mode?: string };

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
    screenshot_consent: 'not_granted', model: 'SM-M025F', android: '10', sdk: 29, setup_completed_once: true, diagnostics: 'DroidPod 0.13.1 · Android API 29\nUTC · 2026-12-24 10:00:00\nLocal · Public Funnel · Paused No · Service Yes · RPC Yes\nAccessibility · configured Yes · connected Yes\nListener ready Yes · certificate No', app_version: '0.13.1', service_running: true, rpc_listening: true, control_result: 'ok', last_status: 'Live', update_checks: true,
  },
  activity: [{ kind: 'call', tool: 'phone_observe', client_name: 'Muse', result: 'ok', last_at: 1766550000000, count: 3 }, { kind: 'paired', client_name: 'Upsy', result: 'ok', last_at: 1766540000000 }],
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
  const mockState: OwnerState = params.get('setup') === '1'
    ? { ...MOCK, phone: { ...MOCK.phone!, setup_completed_once: false, sdk: 34, funnel_ready: false,
        post_notifications_granted: true, accessibility_enabled: false,
        notification_listener_enabled: false, battery_optimization_ignored: false } }
    : MOCK;
  const [state, setState] = useState<OwnerState | null>(mock ? mockState : null);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState('');
  const [hostname, setHostname] = useState(mock ? MOCK.phone!.hostname : '');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookApps, setWebhookApps] = useState('');
  const [guardEntry, setGuardEntry] = useState('');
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
  const completedSent = useRef(false);
  useEffect(() => {
    const ph = state?.phone;
    if (!ph || ph.setup_completed_once || completedSent.current) return;
    if (ph.post_notifications_granted && ph.accessibility_enabled && ph.notification_listener_enabled
        && ph.battery_optimization_ignored && ph.funnel_ready) {
      completedSent.current = true;
      void act({ action: 'complete_setup' }, 'Setup complete.');
    }
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // Exact phone setup flow (MainUi): order, states, skip only when live,
  // setup shown until completed once, then Home warning/checks take over.
  const live = phone?.funnel_ready ?? false;
  const tailnetOnly = (phone?.network_mode ?? 'funnel') === 'tailnet';
  const openUrl = (url: string) => nativeBridge()
    ? act({ action: 'open_url', url }, 'Opened.')
    : window.open(url, '_blank', 'noopener');
  const tsCheck = (() => {
    const label = tailnetOnly ? 'Tailscale (Tailnet only)' : 'Tailscale & Funnel';
    if (live) return { label, ok: true };
    if (phone?.auth_url) return { label, ok: false, detail: 'Sign in to add this device to your Tailscale tailnet. If sign-in fails (such as an IPv6 address error), check the admin console or reset the Tailscale node in Settings.', actionLabel: 'Open Tailscale Login', onAction: () => openUrl(phone.auth_url!) };
    if (phone?.setup_error && tailnetOnly) return { label, ok: false, detail: 'Enable MagicDNS and HTTPS certificates in the Tailscale admin console.', actionLabel: 'Open DNS Settings', onAction: () => openUrl('https://login.tailscale.com/admin/dns') };
    if (phone?.setup_error) return { label, ok: false, detail: phone.setup_error.includes('HTTPS') ? 'HTTPS certificates are off. Enable HTTPS and Funnel in the Tailscale admin console.' : 'Funnel is not enabled for this node yet. Allow it in the Tailscale admin console.', actionLabel: 'Open Funnel Settings', onAction: () => openUrl(phone.funnel_help_url || 'https://login.tailscale.com/admin/dns') };
    if (phone?.ts_start_error) return { label, ok: false, detail: 'Tailscale could not start. Retry or reset the Tailscale node in Settings.', actionLabel: 'Open Network Settings', onAction: () => setPage('settings') };
    return { label, ok: false, waiting: true,
      subDone: phone?.cert_provisioning || mcpUrl ? 'Tailscale connected' : undefined,
      subProgress: phone?.cert_provisioning
        ? (phone.cert_error || "Issuing HTTPS certificate via Let's Encrypt…")
        : mcpUrl ? (tailnetOnly ? 'Starting Tailnet-only HTTPS listener…' : 'Opening Tailscale Funnel…')
        : 'Connecting to Tailscale…' };
  })();
  const checks = [
    { label: 'Notifications', ok: phone?.post_notifications_granted ?? false, detail: 'Shows the persistent status notification that keeps the server alive.', actionLabel: 'Allow Notifications', onAction: () => act({ action: nativeBridge() ? 'request_notifications' : 'open_app' }, nativeBridge() ? 'Notification permission requested.' : 'DroidPod opened on your phone. Tap Allow Notifications there.') },
    { label: 'Accessibility service', ok: phone?.accessibility_enabled ?? false, detail: phone?.accessibility_unbound ? 'DroidPod is on in Accessibility settings, but Android has not connected it. If the problem persists, turn DroidPod off and back on there.' : 'Lets connected agents read the screen and perform taps. Turn on DroidPod Accessibility.', actionLabel: 'Open Accessibility Settings', onAction: () => act({ action: 'open_accessibility_settings' }, 'Accessibility settings opened on your phone.') },
    { label: 'Notification access', ok: phone?.notification_listener_enabled ?? false, detail: phone?.notification_listener_granted ? 'Notification access is on, but Android has not connected DroidPod yet. If this stays, turn DroidPod Notifications off and on again.' : 'Lets agents read incoming notifications and send inline replies. Turn on DroidPod Notifications.', actionLabel: 'Open Notification Access', onAction: () => act({ action: 'open_notification_access' }, 'Notification access settings opened.') },
    { label: 'Battery optimization', ok: phone?.battery_optimization_ignored ?? false, detail: 'Prevents Android from freezing the server while the device sits idle.', actionLabel: 'Allow Background Use', onAction: () => act({ action: 'request_battery' }, 'Battery exemption requested.') },
    tsCheck,
  ];
  const doneCount = checks.filter(c => c.ok).length;
  const setup = phone && !phone.setup_completed_once && doneCount < 5 ? {
    intro: 'Complete these steps once to turn this phone into a standalone MCP server.',
    canSkip: live,
    onContinue: () => act({ action: 'complete_setup' }, 'Setup skipped. Finish it anytime in Settings.'),
    restricted: (phone.sdk ?? 0) >= 33 && ((!phone.accessibility_enabled && !phone.accessibility_unbound) || (!phone.notification_listener_enabled && !phone.notification_listener_granted)) ? {
      title: 'Allow restricted settings first (Android 13+)',
      body: 'Android blocks Accessibility and Notification access for sideloaded apps. Open App info → top-right ⋮ menu → Allow restricted settings. If missing, try switching Accessibility on once and return.',
      actionLabel: 'Open App Info',
      onAction: () => act({ action: 'open_app_info' }, 'App info opened on your phone.'),
    } : undefined,
    tailnetHint: !live && !tailnetOnly ? { text: 'Want private tailnet-only access instead of Public Funnel? Switch mode in Settings →', onClick: () => setPage('settings') } : undefined,
  } : undefined;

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
    checks={checks}
    setup={setup}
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
      <section aria-label="Phone" style={{ background: p.Base.Surface[2], borderRadius: 16, padding: 24 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Phone</h2>
        <p style={{ color: p.Base.Content[2], fontSize: 14 }}>Update, black screen and diagnostics run on the phone. Same screen here and in the app.</p>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 0' }}>
          <span style={{ fontSize: 14 }}>Volume Down pause</span>
          <button type="button" onClick={() => act({ action: 'set_hardware_pause', on: !phone?.hardware_pause }, phone?.hardware_pause ? 'Volume Down pause off.' : 'Volume Down pause on.')}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: phone?.hardware_pause ? p.Base.Content[1] : p.Base.Surface[1], color: phone?.hardware_pause ? p.Base.Surface[1] : p.Base.Content[1] }}>{phone?.hardware_pause ? 'On' : 'Off'}</button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => act({ action: nativeBridge() ? 'start_update' : 'open_app' }, 'Update check started on your phone.')}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Content[1], color: p.Base.Surface[1] }}>Check for update</button>
          <button type="button" onClick={() => act({ action: nativeBridge() ? 'black_screen' : 'open_app' }, 'Black screen started on your phone.')}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Surface[1], color: p.Base.Content[1] }}>Black screen</button>
          <button type="button" onClick={() => act({ action: nativeBridge() ? 'copy_diagnostics' : 'open_app' }, 'Diagnostics copied on your phone.')}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Surface[1], color: p.Base.Content[1] }}>Copy diagnostics</button>
          <button type="button" onClick={() => act({ action: nativeBridge() ? 'end_take_control' : 'open_app' }, 'Take control ended.')}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Surface[1], color: p.Base.Content[1] }}>End take control</button>
        </div>
      </section>
      <section aria-label="Protected apps" style={{ background: p.Base.Surface[2], borderRadius: 16, padding: 24 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Protected apps</h2>
        <p style={{ color: p.Base.Content[2], fontSize: 14 }}>Apps agents can never see or control. Add a package name or prefix.</p>
        {(phone?.guard_apps ?? []).map(entry => (
          <div key={entry} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 0' }}>
            <span style={{ fontSize: 14 }}>{entry}</span>
            <button type="button" onClick={() => act({ action: 'set_guard_app', entry, on: false }, `${entry} unprotected.`)}
              style={{ background: 'none', border: 'none', color: p.Error.Content[1], cursor: 'pointer', fontSize: 14 }}>Remove</button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input aria-label="Package name" value={guardEntry} onChange={e => setGuardEntry(e.target.value)} placeholder="com.example.bank"
            style={{ flex: 1, minWidth: 0, padding: '10px 14px', borderRadius: 999, border: 'none', background: p.Base.Surface[1], color: p.Base.Content[1] }} />
          <button type="button" onClick={() => { if (guardEntry.trim()) { void act({ action: 'set_guard_app', entry: guardEntry.trim(), on: true }, `${guardEntry.trim()} protected.`); setGuardEntry(''); } }}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Content[1], color: p.Base.Surface[1] }}>Protect</button>
        </div>
      </section>
      {(state.control.scripts?.length ?? 0) > 0 && (
        <section aria-label="Saved scripts" style={{ background: p.Base.Surface[2], borderRadius: 16, padding: 24 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Saved scripts</h2>
          {state.control.scripts!.map(sc => (
            <p key={sc.name} style={{ color: p.Base.Content[2], fontSize: 14 }}>{sc.name} — {sc.description} ({sc.approved ? 'approved' : 'not approved'}, {sc.enabled ? 'enabled' : 'disabled'})</p>
          ))}
          <button type="button" onClick={() => act({ action: nativeBridge() ? 'stop_scripts' : 'open_app' }, 'Running scripts stopped.')}
            style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Error.Surface[1], color: p.Error.Content[1] }}>Stop running scripts</button>
        </section>
      )}
      <section aria-label="Debug console" style={{ background: p.Base.Surface[2], borderRadius: 16, padding: 24 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Debug console</h2>
        <p style={{ color: p.Base.Content[2], fontSize: 14 }}>{phone?.last_status || 'Status'} · v{phone?.app_version || state.version || ''} · Service {phone?.service_running ? 'running' : 'stopped'} · RPC {phone?.rpc_listening ? 'listening' : 'off'} · Control {phone?.control_result || 'unknown'}</p>
        <pre aria-label="Diagnostics log" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: p.Base.Surface[1], color: p.Base.Content[1], borderRadius: 12, padding: 16, fontSize: 12, lineHeight: 1.6, maxHeight: 320, overflow: 'auto' }}>{phone?.diagnostics || 'Diagnostics unavailable until phone answers.'}</pre>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => copy('diag', phone?.diagnostics || '')} style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Content[1], color: p.Base.Surface[1] }}>{copied === 'diag' ? 'Copied' : 'Copy diagnostics'}</button>
          <button type="button" onClick={() => act({ action: 'check_funnel' }, 'Funnel check started. Refresh in a few seconds.')} style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Surface[1], color: p.Base.Content[1] }}>Check Funnel</button>
          <button type="button" onClick={() => copy('prompt', `Connect to DroidPod MCP at ${mcpUrl} and observe my phone.`)} style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Base.Surface[1], color: p.Base.Content[1] }}>Copy first prompt</button>
        </div>
        <h3 style={{ fontSize: 14, margin: '20px 0 8px' }}>Recent activity</h3>
        {(state.activity ?? []).slice(0, 30).map((a, i) => (
          <p key={i} style={{ color: p.Base.Content[2], fontSize: 13, margin: '6px 0' }}>
            {a.last_at ? new Date(a.last_at).toLocaleString() : ''} · {a.kind}{a.tool ? ` ${a.tool}` : ''}{a.client_name ? ` · ${a.client_name}` : ''}{a.result ? ` · ${a.result}` : ''}{a.error_code ? ` · ${a.error_code}` : ''}{(a.count ?? 1) > 1 ? ` ×${a.count}` : ''}
          </p>
        ))}
        {(state.activity ?? []).length === 0 && <p style={{ color: p.Base.Content[2], fontSize: 13 }}>No activity yet.</p>}
        <button type="button" onClick={() => { if (confirm('Clear recent activity?')) void act({ action: 'clear_activity' }, 'Activity cleared.'); }} style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: p.Error.Surface[1], color: p.Error.Content[1] }}>Clear activity</button>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingTop: 16 }}>
          <span style={{ fontSize: 14 }}>Automatic update checks{phone?.update_latest ? ` · ${phone.update_latest} available` : ''}</span>
          <button type="button" onClick={() => act({ action: 'set_update_checks', on: !phone?.update_checks }, 'Update checks updated.')} style={{ padding: '10px 14px', borderRadius: 999, border: 'none', cursor: 'pointer', background: phone?.update_checks ? p.Base.Content[1] : p.Base.Surface[1], color: phone?.update_checks ? p.Base.Surface[1] : p.Base.Content[1] }}>{phone?.update_checks ? 'On' : 'Off'}</button>
        </div>
      </section>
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
