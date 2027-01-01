import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import PodShell, { agentSetupPrompt, agentFirstPrompt, agentPromptHint, type PodClient } from './shared/PodShell';
import { Expand, ExpandX, Morph, MorphListItem, MorphSection, MorphSwap } from './shared/MorphLayout';
import Button from './shared/components/core/Button';
import Input from './shared/components/core/Input';
import Toggle from './shared/components/core/Toggle';
import { createDroidPodAdapter } from './platform/adapter';
import podIconDark from './assets/pod-icon-dark.png';
import podIconLight from './assets/pod-icon-light.png';
import { applyShadeTokens, diffusedBorderColor, getBorder1px, getShadePalette, shadeFonts, shadeTokens, type ShadeResolvedTheme } from './shared/theme';

/* DroidPod owner UI: shared visual surface (src/shared) + platform
   adapter transport (src/platform) + this wiring (which checks and
   extras DroidPod passes to PodShell). Real state only: no mock/demo mode. */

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
  cert_error?: string; guard_apps?: string[]; hardware_pause?: boolean; diagnostics?: string; app_version?: string; service_running?: boolean; rpc_listening?: boolean; control_result?: string; last_status?: string; update_latest?: string; update_phase?: string; update_error?: string; update_checking?: boolean; update_check_failed?: boolean; update_checks?: boolean; agent_updates?: boolean; sentry_enabled?: boolean; sentry_dsn_set?: boolean; activity_last_at?: number; activity_last_client?: string;
};
type Control = {
  clients: { client_id: string; client_name: string; created_at: number; scopes?: string }[];
  paused: boolean; script_policy: string; effective_script_policy: string;
  pairing: { failures: number; locked_for_ms: number };
  webhook: { last_status?: string; last_error?: string };
  scripts?: { name: string; description: string; approved: boolean; enabled: boolean }[];
};
type Activity = { kind: string; tool?: string; client_name?: string; result?: string; error_code?: string; detail?: string; first_at?: number; last_at?: number; count?: number };
type OwnerState = { activity?: Activity[]; csrf: string; mcp_url: string; control: Control; phone?: Phone; phone_error?: string; version?: string; theme_mode?: string };

const fmtCode = (c: string) => c.replace(/(\d{3})(\d{3})/, '$1 $2');

/* Platform adapter only: transport/native bridge live in
   platform/adapter.ts; everything visual is src/shared. */
export default function App() {
  const csrfRef = useRef<string | undefined>(undefined);
  const adapterRef = useRef(createDroidPodAdapter<OwnerState>(() => csrfRef.current));
  const adapter = adapterRef.current;
  const nativeBridge = () => adapter.isNative() ? true : undefined;
  const params = new URLSearchParams(location.search);
  const [mode, setMode] = useState<ShadeResolvedTheme>(
    params.get('theme') === 'light' ? 'light'
    : params.get('theme') === 'dark' ? 'dark'
    : adapter.initialTheme()
    ?? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const [page, setPage] = useState(params.get('page') === 'settings' ? 'settings' : 'home');
  const [state, setState] = useState<OwnerState | null>(null);
  const [notice, setNotice] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [copied, setCopied] = useState('');
  const [hostname, setHostname] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookApps, setWebhookApps] = useState('');
  const [guardEntry, setGuardEntry] = useState('');
  const [sentryDsn, setSentryDsn] = useState('');
  const [activityOpen, setActivityOpen] = useState(false);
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
    try {
      const s = await adapter.loadState();
      if (s) { setLoadFailed(false); apply(s); }
      else setLoadFailed(true);
    } catch { setLoadFailed(true); setNotice('Could not reach DroidPod. Check the phone is online.'); }
  }, [apply]); // eslint-disable-line react-hooks/exhaustive-deps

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
    csrfRef.current = state?.csrf;
    try {
      const out = await adapter.act(body);
      if (out.error) { setNotice(`That did not work: ${out.error}`); }
      else {
        setNotice(done);
        if (out.state) { apply(out.state); return; }
      }
    } catch { setNotice('Could not reach DroidPod. Check the phone is online.'); }
    void load();
  }, [state, apply, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (key: string, text: string) => {
    await adapter.copy(text);
    setCopied(key); setTimeout(() => setCopied(''), 2000);
  };

  const p = getShadePalette(mode);
  if (!state) {
    return <MorphSwap swapKey="loading"><main style={{ minHeight: '100dvh', background: p.Base.Surface[1], color: p.Base.Content[2], display: 'grid', placeItems: 'center', fontFamily: shadeFonts.Readable, padding: shadeTokens.Space.XL, boxSizing: 'border-box', textAlign: 'center' }}>
      <Morph>
        <p style={{ margin: 0 }}>{loadFailed ? 'Could not reach DroidPod. Check the phone is online.' : 'Loading DroidPod…'}</p>
        <Expand open={loadFailed}>
          <div style={{ marginTop: shadeTokens.Space.L }}>
            <Button variant="primary" size="M" label="Retry" onClick={() => { setLoadFailed(false); void load(); }} />
          </div>
        </Expand>
      </Morph>
    </main></MorphSwap>;
  }
  const phone = state.phone;
  const paused = phone?.paused ?? state.control.paused;
  const mcpUrl = phone?.mcp_url || state.mcp_url;
  const scopeLabel = (s?: string) => s && !s.includes('phone:control') ? 'Read only · phone:read' : 'Read + write (full access) · phone:read phone:control';
  const clients: PodClient[] = state.control.clients.map(c => ({
    id: c.client_id, name: c.client_name,
    meta: `${scopeLabel(c.scopes)}${c.created_at ? ` · Paired ${new Date(c.created_at * 1000).toLocaleString()}` : ''}`,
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

  const S = shadeTokens.Space, R = shadeTokens.Radius, T = shadeTokens.Type.Readable;
  const sectionCard: React.CSSProperties = { background: p.Base.Surface[2], borderRadius: R.XL, padding: S.XL, boxSizing: 'border-box', minWidth: 0, ...getBorder1px(diffusedBorderColor(p.Base.Content[1])) };
  const sectionTitle: React.CSSProperties = { margin: 0, color: p.Base.Content[1], fontFamily: shadeFonts.Readable, fontSize: T.Title.M.fontSize, fontWeight: T.Title.M.fontWeight, lineHeight: T.Title.M.lineHeight };
  const sectionBody: React.CSSProperties = { color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight, margin: `${S.XS}px 0 ${S.L}px` };
  const actionRow: React.CSSProperties = { display: 'flex', gap: S.S, flexWrap: 'wrap' };
  const splitRow: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: S.S, padding: `${S.S}px 0` };
  const rowLabel: React.CSSProperties = { color: p.Base.Content[1], fontFamily: shadeFonts.Readable, fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight };

  return <MorphSwap swapKey="shell"><PodShell
    name="DroidPod"
    icon={<img src={mode === 'dark' ? podIconDark : podIconLight} alt="" width={shadeTokens.Space.XL + shadeTokens.Space.XS} height={shadeTokens.Space.XL + shadeTokens.Space.XS} style={{ borderRadius: shadeTokens.Radius.M - shadeTokens.Space['2XS'] / 2, display: 'block' }} />}
    mode={mode} onToggleMode={() => {
      const next = mode === 'dark' ? 'light' : 'dark';
      setMode(next);
      // In the app the choice is persisted natively so the native
      // screen and this shell always agree (the activity recreates).
      adapter.setThemeMode(next);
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
    onShareUrl={() => adapter.share('DroidPod MCP', mcpUrl)}
    agentPrompt={{
      hint: agentPromptHint(clients.length > 0, (phone?.network_mode ?? 'funnel') === 'tailnet'),
      label: clients.length > 0 ? 'Copy first prompt' : 'Copy setup prompt',
      copied: copied === 'prompt',
      onCopy: () => copy('prompt', clients.length > 0
        ? agentFirstPrompt({ device: 'my Android phone', pod: 'DroidPod', statusTool: 'phone_status', skill: 'https://raw.githubusercontent.com/shifatmasud/droidpod/main/SKILL.md', demo: 'Calculator' })
        : agentSetupPrompt({ device: 'my Android phone', pod: 'DroidPod', url: mcpUrl, guide: 'https://raw.githubusercontent.com/shifatmasud/droidpod/main/docs/agent-setup.md', tailnet: (phone?.network_mode ?? 'funnel') === 'tailnet', scopes: 'phone:read phone:control', statusTool: 'phone_status', skill: 'https://raw.githubusercontent.com/shifatmasud/droidpod/main/SKILL.md' })),
    }}
    clients={clients}
    onRevoke={c => act({ action: 'revoke', client_id: c.id }, `${c.name} revoked.`)}
    onRevokeAll={() => act({ action: 'revoke_all' }, 'All clients revoked. Sign in again to keep managing.')}
    accessExtra={<Morph layout="position"><div style={{ fontSize: T.Title.S.fontSize, fontWeight: T.Title.S.fontWeight }}>Default access</div><p style={{ margin: `${S.XS}px 0 0`, color: p.Base.Content[2], fontSize: T.Body.M.fontSize, lineHeight: T.Body.M.lineHeight }}>New clients get full access by default. Pick Read only on the consent page when pairing to narrow one agent; each client above shows the scope it actually holds.</p></Morph>}
    guard={{ label: 'Protect sensitive apps', body: 'Blocks banking, 2FA authenticators, password managers, and wallets', on: phone?.sensitive_guard ?? true, onToggle: () => act({ action: 'set_guard', on: !(phone?.sensitive_guard ?? true) }, 'Sensitive app guard updated.') }}
    control={{ label: 'Control indicator', body: 'Shows a glowing screen border, a status label, and a cursor that glides to each tap and swipe while an agent is in control. Inputs wait up to 0.3 s for the cursor.', on: phone?.show_overlay ?? true, onToggle: () => act({ action: 'set_overlay', on: !(phone?.show_overlay ?? true) }, 'Control indicator updated.') }}
    screenshots={{
      label: 'Screenshots (Android 10 and older)',
      body: phone?.screenshot_consent === 'granted'
        ? 'Screenshot permission is on. Nothing is captured until an agent asks, and pausing or revoking access turns this off.'
        : 'This Android version needs your permission before DroidPod can take screenshots for a paired agent. Tap Enable, then confirm in the app on your phone.',
      actionLabel: phone?.screenshot_consent === 'granted' ? 'Enabled' : 'Enable screenshots',
      done: phone?.screenshot_consent === 'granted',
      onAction: () => act({ action: nativeBridge() ? 'enable_screenshots' : 'open_app' }, ''),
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
    diagnostics={{
      text: phone?.diagnostics || 'Diagnostics unavailable until phone answers.',
      copied: copied === 'diag',
      onCopy: () => copy('diag', phone?.diagnostics || ''),
      checkLabel: 'Check Funnel',
      onCheck: () => act({ action: 'check_funnel' }, 'Funnel check started. Refresh in a few seconds.'),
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
        : '',
    }}
    checks={checks}
    setup={setup}
    settingsExtra={<>
      <MorphSection aria-label="Script policy" style={sectionCard}>
        <h2 style={sectionTitle}>Script policy</h2>
        <p style={sectionBody}>What agents may do with saved scripts.{state.control.effective_script_policy !== state.control.script_policy ? ` Effective now: ${state.control.effective_script_policy.replaceAll('_', ' ')}.` : ''}</p>
        <Morph layout="position" style={actionRow}>
          {['off', 'saved_only', 'run_approve_save', 'full'].map(pol => (
            <Button layout key={pol} variant={state.control.script_policy === pol ? 'primary' : 'secondary'} size="M" customFill={state.control.script_policy === pol ? undefined : p.Base.Surface[1]}
              label={pol.replaceAll('_', ' ')} aria-pressed={state.control.script_policy === pol}
              onClick={() => act({ action: 'set_script_policy', script_policy: pol }, `Script policy: ${pol.replaceAll('_', ' ')}.`)} />
          ))}
        </Morph>
        <Expand open={state.control.pairing.locked_for_ms > 0}>
          <p style={{ ...sectionBody, margin: `${S.L}px 0 0` }}>
            Pairing is locked after wrong codes.{' '}
            <Button variant="tertiary" size="S" label="Unlock pairing" customColor={p.Focus.Content[1]}
              style={{ height: 'auto', minHeight: S['5XL'], minWidth: S['5XL'], padding: `${S.M}px ${S.L}px`, margin: `-${S.M}px -${S.L}px`, color: p.Focus.Content[1], fontSize: T.Label.L.fontSize, lineHeight: T.Label.L.lineHeight }}
              onClick={() => act({ action: 'pairing_unlock' }, 'Pairing unlocked.')} />
          </p>
        </Expand>
      </MorphSection>
      <MorphSection aria-label="Phone" style={sectionCard}>
        <h2 style={sectionTitle}>Phone</h2>
        <p style={sectionBody}>Update and black screen run on the phone. Same screen here and in the app.</p>
        <Morph layout="position" style={splitRow}>
          <span style={rowLabel}>Let agents update DroidPod</span>
          <Toggle ariaLabel="Let agents update DroidPod" isOn={phone?.agent_updates ?? true}
            onToggle={() => act({ action: 'set_agent_updates', on: !(phone?.agent_updates ?? true) }, phone?.agent_updates === false ? 'Agents may update DroidPod.' : 'Agents cannot update DroidPod.')} />
        </Morph>
        <p style={{ ...sectionBody, margin: `0 0 ${S.S}px` }}>On by default. A paired full-access agent may install a newer signed release; turning this off stops an agent update already under way.</p>
        <Morph layout="position" style={splitRow}>
          <span style={rowLabel}>Volume Down pause</span>
          <Toggle ariaLabel="Volume Down pause" isOn={phone?.hardware_pause ?? false}
            onToggle={() => act({ action: 'set_hardware_pause', on: !phone?.hardware_pause }, phone?.hardware_pause ? 'Volume Down pause off.' : 'Volume Down pause on.')} />
        </Morph>
        <Morph layout="position" style={{ ...actionRow, marginTop: S.S }}>
          <Button layout variant="primary" size="M" label={phone?.update_checking ? 'Checking…' : phone?.update_latest ? `Update to ${phone.update_latest}` : 'Check for update'}
            onClick={() => act({ action: nativeBridge() ? 'start_update' : 'open_app' }, 'Checking GitHub for a newer DroidPod…')} />
          <Button variant="secondary" size="M" customFill={p.Base.Surface[1]} label="Black screen"
            onClick={() => act({ action: nativeBridge() ? 'black_screen' : 'open_app' }, 'Black screen started on your phone.')} />
          <Button variant="secondary" size="M" customFill={p.Base.Surface[1]} label="End take control"
            onClick={() => act({ action: nativeBridge() ? 'end_take_control' : 'open_app' }, 'Take control ended.')} />
        </Morph>
        {(phone?.update_checking || phone?.update_error || phone?.update_latest || (phone?.update_phase && phone.update_phase !== 'idle')) && (
          <p style={{ ...sectionBody, margin: `${S.S}px 0 0` }} role="status">
            {phone?.update_checking ? 'Checking GitHub for a newer version…'
              : phone?.update_phase === 'downloading' ? `Downloading DroidPod ${phone.update_latest ?? ''}…`
              : phone?.update_phase === 'installing' ? 'Installing… DroidPod restarts by itself.'
              : phone?.update_phase === 'waiting_for_confirmation' ? 'Android asks you to confirm the installation.'
              : phone?.update_error === 'update_check_failed' ? 'Could not reach GitHub to check. Tap Check for update to try again.'
              : phone?.update_error === 'update_permission_missing' ? 'Android has to let DroidPod install apps first. Tap the update button and switch it on; the update then continues by itself.'
              : phone?.update_error === 'update_not_official' ? 'This copy is not signed like the releases, so it cannot update itself.'
              : phone?.update_error ? `The update did not finish (${phone.update_error}). Tap Check for update to try again.`
              : `DroidPod ${phone?.update_latest} is available.`}
          </p>
        )}
      </MorphSection>
      <MorphSection aria-label="Protected apps" style={sectionCard}>
        <h2 style={sectionTitle}>Protected apps</h2>
        <p style={sectionBody}>Apps agents can never see or control. Add a package name or prefix.</p>
        <AnimatePresence initial={false}>
        {(phone?.guard_apps ?? []).map(entry => (
          <MorphListItem key={entry}>
            <div style={splitRow}>
              <span style={rowLabel}>{entry}</span>
              <Button variant="tertiary" size="S" label="Remove" aria-label={`Remove ${entry} from protected apps`} customColor={p.Error.Content[1]}
                style={{ height: 'auto', minHeight: S['5XL'], minWidth: S['5XL'], padding: `${S.M}px ${S.L}px`, margin: `-${S.M}px -${S.L}px`, color: p.Error.Content[1], fontSize: T.Label.L.fontSize, lineHeight: T.Label.L.lineHeight }}
                onClick={() => act({ action: 'set_guard_app', entry, on: false }, `${entry} unprotected.`)} />
            </div>
          </MorphListItem>
        ))}
        </AnimatePresence>
        <Morph layout="position" style={{ display: 'flex', gap: S.S, alignItems: 'center', marginTop: S.M }}>
          <Input ariaLabel="Package name to protect" autoComplete="off" value={guardEntry} placeholder="com.example.bank"
            wrapperStyle={{ flex: 1, minWidth: 0 }}
            style={{ boxSizing: 'border-box', borderRadius: R.L, backgroundColor: p.Base.Surface[1] }}
            onChange={e => setGuardEntry(e.target.value)} />
          <Button variant="primary" size="M" label="Protect" aria-label="Protect this package"
            onClick={() => { if (guardEntry.trim()) { void act({ action: 'set_guard_app', entry: guardEntry.trim(), on: true }, `${guardEntry.trim()} protected.`); setGuardEntry(''); } }} />
        </Morph>
      </MorphSection>
      <Expand open={(state.control.scripts?.length ?? 0) > 0} collapseGap={S.XL}>
        <MorphSection aria-label="Saved scripts" style={sectionCard}>
          <h2 style={sectionTitle}>Saved scripts</h2>
          <AnimatePresence initial={false}>
          {(state.control.scripts ?? []).map(sc => (
            <MorphListItem key={sc.name}>
              <p style={sectionBody}>{sc.name} — {sc.description} ({sc.approved ? 'approved' : 'not approved'}, {sc.enabled ? 'enabled' : 'disabled'})</p>
            </MorphListItem>
          ))}
          </AnimatePresence>
          <Button variant="destructive" size="M" label="Stop running scripts"
            onClick={() => act({ action: nativeBridge() ? 'stop_scripts' : 'open_app' }, 'Running scripts stopped.')} />
        </MorphSection>
      </Expand>
      <MorphSection aria-label="Debug console" style={sectionCard}>
        <h2 style={sectionTitle}>Debug console</h2>
        <p style={sectionBody}>v{phone?.app_version || state.version || ''} · Service {phone?.service_running ? 'running' : 'stopped'} · RPC {phone?.rpc_listening ? 'listening' : 'off'} · Control {phone?.control_result || 'unknown'}{phone?.last_status && !['Live', 'Paused'].includes(phone.last_status) ? ` · ${phone.last_status}` : ''}</p>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: S.L, margin: `${S.L}px 0 ${S.S}px` }}>
          <h3 style={{ ...sectionTitle, fontSize: T.Title.S.fontSize, lineHeight: T.Title.S.lineHeight, margin: 0 }}>Recent activity</h3>
          <Button layout variant="tertiary" size="S" label={activityOpen ? 'Hide' : 'Show'} aria-label={activityOpen ? 'Hide recent activity' : 'Show recent activity'} aria-expanded={activityOpen} aria-controls="droidpod-recent-activity" customColor={p.Focus.Content[1]}
            style={{ height: 'auto', minHeight: S['5XL'], minWidth: S['5XL'], padding: `${S.M}px ${S.L}px`, margin: `-${S.M}px -${S.L}px`, color: p.Focus.Content[1], fontSize: T.Label.L.fontSize, lineHeight: T.Label.L.lineHeight }}
            onClick={() => setActivityOpen(!activityOpen)} />
        </div>
        <Expand open={activityOpen}><div id="droidpod-recent-activity" role="region" aria-label="Recent activity">
        <AnimatePresence initial={false}>
        {(state.activity ?? []).slice(0, 30).map((a, i) => (
          <MorphListItem key={`${a.kind}-${a.tool ?? ''}-${a.first_at ?? i}`}>
            <p style={{ color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Body.S.fontSize, lineHeight: T.Body.S.lineHeight, margin: `${S.XS}px 0` }}>
              {a.last_at ? new Date(a.last_at).toLocaleString() : ''} · {a.kind}{a.tool ? ` ${a.tool}` : ''}{a.client_name ? ` · ${a.client_name}` : ''}{a.result ? ` · ${a.result}` : ''}{a.error_code ? ` · ${a.error_code}` : ''}{(a.count ?? 1) > 1 ? ` ×${a.count}` : ''}
            </p>
          </MorphListItem>
        ))}
        </AnimatePresence>
        <Expand open={(state.activity ?? []).length === 0}><p style={{ color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Body.S.fontSize, lineHeight: T.Body.S.lineHeight, margin: `${S.XS}px 0` }}>No activity yet.</p></Expand>
        <div style={{ marginTop: S.L }}>
          <Button variant="destructive" size="M" label="Clear activity"
            onClick={() => { if (confirm('Clear recent activity?')) void act({ action: 'clear_activity' }, 'Activity cleared.'); }} />
        </div>
        </div></Expand>
        <Morph layout="position" style={{ ...splitRow, paddingTop: S.L }}>
          <span style={rowLabel}>Automatic update checks{phone?.update_latest ? ` · ${phone.update_latest} available` : ''}</span>
          <Toggle ariaLabel="Automatic update checks" isOn={phone?.update_checks ?? false}
            onToggle={() => act({ action: 'set_update_checks', on: !phone?.update_checks }, 'Update checks updated.')} />
        </Morph>
      </MorphSection>
      <MorphSection aria-label="Crash reports" style={sectionCard}>
        <h2 style={sectionTitle}>Crash reports (Sentry)</h2>
        <p style={sectionBody}>Off by default. When on, DroidPod sends only crash and MCP error codes to your own Sentry project — never screen text, typed text, clipboard, files or tokens.</p>
        <Morph layout="position" style={splitRow}>
          <span style={rowLabel}>Send crash reports</span>
          <Toggle ariaLabel="Send crash reports" isOn={phone?.sentry_enabled ?? false}
            onToggle={() => act({ action: 'save_sentry', on: !phone?.sentry_enabled, dsn: sentryDsn }, phone?.sentry_enabled ? 'Crash reports off.' : 'Crash reports on.')} />
        </Morph>
        <Expand open={!!(phone?.sentry_enabled || phone?.sentry_dsn_set)}><>
        <label htmlFor="droidpod-sentry-dsn" style={{ display: 'block', margin: `${S.L}px 0 ${S.S}px`, color: p.Base.Content[2], fontFamily: shadeFonts.Readable, fontSize: T.Label.L.fontSize, fontWeight: T.Label.L.fontWeight }}>Sentry DSN</label>
        <Input id="droidpod-sentry-dsn" autoComplete="new-password" style={{ boxSizing: 'border-box' }} ariaLabel="Sentry DSN" type="password" value={sentryDsn}
          placeholder={phone?.sentry_dsn_set ? 'Saved — leave blank to keep it' : 'https://…@o….ingest.sentry.io/…'}
          onChange={e => { touch(); setSentryDsn(e.target.value); }} />
        <Morph layout="position" style={{ ...actionRow, marginTop: S.L }}>
          <Button layout variant="primary" size="M" label="Save" aria-label="Save Sentry DSN"
            onClick={() => act({ action: 'save_sentry', on: phone?.sentry_enabled ?? false, dsn: sentryDsn }, 'Sentry DSN saved.')} />
          <ExpandX open={!!phone?.sentry_dsn_set} collapseGap={S.S}>
            <div style={{ width: 'max-content' }}>
              <Button variant="secondary" size="M" customFill={p.Base.Surface[1]} label="Remove DSN"
                onClick={() => { setSentryDsn(''); void act({ action: 'save_sentry', on: false, dsn: '', clear_dsn: true }, 'Sentry DSN removed. Crash reports off.'); }} />
            </div>
          </ExpandX>
        </Morph>
        </></Expand>
        <Expand open={!(phone?.sentry_enabled || phone?.sentry_dsn_set)}>
          <p style={{ ...sectionBody, margin: `${S.L}px 0 0` }}>Turn it on to add your Sentry DSN.</p>
        </Expand>
      </MorphSection>
      <MorphSection aria-label="Reset Tailscale" style={sectionCard}>
        <h2 style={sectionTitle}>Reset Tailscale node</h2>
        <p style={sectionBody}>Clears node keys and cached certificates, keeps permissions and paired clients, then signs in clean. Use when Tailscale is stuck connecting.</p>
        <Button variant="destructive" size="M" label="Reset node"
          onClick={() => { if (confirm('Reset the Tailscale node? DroidPod will restart and sign in clean.')) void act({ action: 'reset_tailscale' }, 'Tailscale reset started.'); }} />
      </MorphSection>
    </>}
  /></MorphSwap>;
}
