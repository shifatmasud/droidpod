/* Platform adapter — the ONLY pod-specific UI code besides App wiring.
   Shared UI (src/shared) never touches transport, native bridges or
   permissions; it receives state and callbacks. Each pod implements
   this interface its own way:
   - DroidPod: Android WebView bridge (window.DroidPodNative) in-app,
     /owner HTTP API on the web. One UI, two transports.
   - WinPod / BrowserPod: their local companion/extension transport. */
import type { ShadeResolvedTheme } from '../shared/theme';

export interface PodPlatformAdapter<State> {
  /** True when running inside the native shell (phone app / companion). */
  isNative(): boolean;
  /** Theme the native shell persisted, if any. */
  initialTheme(): ShadeResolvedTheme | undefined;
  /** Load owner state; resolves null when unreachable. */
  loadState(): Promise<State | null>;
  /** Send one owner action; resolves an error string, or null on success.
   *  May return fresh state when the transport provides it. */
  act(body: Record<string, unknown>): Promise<{ error: string | null; state?: State }>;
  copy(text: string): Promise<void>;
  share(title: string, url: string): Promise<void>;
  /** Persist a theme choice natively (no-op on web). */
  setThemeMode(mode: ShadeResolvedTheme): void;
}

type NativeBridge = {
  state: () => string;
  action: (json: string) => string;
  copy: (text: string) => void;
  share: (text: string) => void;
};

const nativeBridge = (): NativeBridge | undefined =>
  (window as unknown as { DroidPodNative?: NativeBridge }).DroidPodNative;

/** DroidPod adapter: native bridge in-app, /owner API on the web. */
export function createDroidPodAdapter<State extends { csrf: string }>(
  getCsrf: () => string | undefined,
): PodPlatformAdapter<State> {
  return {
    isNative: () => !!nativeBridge(),
    initialTheme() {
      try {
        const b = nativeBridge();
        if (!b) return undefined;
        const t = (JSON.parse(b.state()) as { theme_mode?: string }).theme_mode;
        return t === 'light' || t === 'dark' ? t : undefined;
      } catch { return undefined; }
    },
    async loadState() {
      const bridge = nativeBridge();
      if (bridge) {
        try { return JSON.parse(bridge.state()) as State; } catch { return null; }
      }
      const r = await fetch('/owner/api/state', { credentials: 'same-origin' });
      if (r.status === 401) { location.reload(); return null; }
      return (await r.json()) as State;
    },
    async act(body) {
      const bridge = nativeBridge();
      if (bridge) {
        try {
          const out = JSON.parse(bridge.action(JSON.stringify(body))) as { ok?: boolean; error?: string };
          return { error: out.ok ? null : (out.error ?? 'unknown') };
        } catch { return { error: 'unknown' }; }
      }
      const csrf = getCsrf();
      if (!csrf) return { error: null };
      const r = await fetch('/owner/api/action', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF': csrf },
        body: JSON.stringify(body),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) return { error: out.error ?? 'unknown' };
      return { error: null, state: out.state as State | undefined };
    },
    async copy(text) {
      const bridge = nativeBridge();
      if (bridge) bridge.copy(text);
      else try { await navigator.clipboard.writeText(text); } catch { /* copy by hand */ }
    },
    async share(title, url) {
      const b = nativeBridge();
      if (b) { b.share(url); return; }
      try { await navigator.share({ title, url }); }
      catch { await this.copy(url); }
    },
    setThemeMode(mode) {
      nativeBridge()?.action(JSON.stringify({ action: 'set_theme_mode', mode }));
    },
  };
}
