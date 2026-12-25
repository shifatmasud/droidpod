# DroidPod UI — Shade-DS (fork proposal)

Full React Shade-DS UI. No phone-downgraded variant (Shifat, 2026-12-23: Galaxy M02s has great React support).

Exact Starfall/Shade-DS components copied with dependencies: Button (+StateLayer/RippleLayer/SuccessLayer/AnimatedCheckIcon/useHost), Toggle, SegmentedTab, HoverPillRows, theme.ts tokens, touch-scrub, soundService. All colors/type/spacing/radius/motion from Theme tokens; borders only via getBorder1px custom technique; Phosphor icons.

Surfaces: Status (Live/Paused, Pause/Resume, Pair agent + code, sensitive-app guard Toggle, typed-text never recorded), Clients (scopes, last seen, Revoke, Revoke all), Activity (tool/outcome/timing only), Health & update (accessibility, notifications, Tailscale, battery, version, ABI, check update, health check, rollback). Dark/light.

Run: npm install && npm test && npm run build. Dist ~468K, JS gzip ~152K.
States for screenshots: ?theme=light|dark &tab=status|clients|activity|health &state=paused|pairing

Wired (fork): tsfunnel serves this React app at /owner (embedded from tsfunnel/ownerui, synced by npm run build), owner-session + CSRF gated, works while paused. GET /owner/api/state + POST /owner/api/action; phone settings via sealed local RPC owner_state/owner_action (OwnerControl.java, never MCP tools), clients/revoke/script-policy/pairing-unlock in tsfunnel under ownerGate. Webhook secret never leaves phone (secret_set only). Screenshot consent + accessibility Fix open the app/settings on the phone, never granted remotely. ?mock=1 is screenshots-only sample data.

Landing: fork only via Muse browser GitHub; zip must be adapted onto current fork main (local tree is older), CI + armeabi APK prerelease, uninstall official first + re-pair (debug signature).

Design-system lint: `npm run lint:ds` (CI `ui` job) fails on hardcoded colors, spacing, plain CSS borders (except `none` resets; use `getBorder1px`/`getBorder1pxEdge`/`getOutline2px`), literal fonts, and raw `<button>`/`<input>` outside `src/shared/components/core/**`. Raw values live only in `src/shared/theme.ts` (+ its `theme-shim.ts` adapter); pages/shells reuse Button/Input/Toggle/SegmentedTab and `shadeTokens`.

Shared package: `src/shared/` is 100% of the visual surface (tokens/components/copy/states), copied byte-for-byte by WinPod/BrowserPod. Pod-specific code is only `src/platform/adapter.ts` (transport/native) + `src/App.tsx` wiring. See `../docs/pod-ui-standard.md`.
