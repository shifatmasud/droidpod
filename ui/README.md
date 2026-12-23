# DroidPod UI — Shade-DS (fork proposal)

Full React Shade-DS UI. No phone-downgraded variant (Shifat, 2026-12-23: Galaxy M02s has great React support).

Exact Starfall/Shade-DS components copied with dependencies: Button (+StateLayer/RippleLayer/SuccessLayer/AnimatedCheckIcon/useHost), Toggle, SegmentedTab, HoverPillRows, theme.ts tokens, touch-scrub, soundService. All colors/type/spacing/radius/motion from Theme tokens; borders only via getBorder1px custom technique; Phosphor icons.

Surfaces: Status (Live/Paused, Pause/Resume, Pair agent + code, sensitive-app guard Toggle, typed-text never recorded), Clients (scopes, last seen, Revoke, Revoke all), Activity (tool/outcome/timing only), Health & update (accessibility, notifications, Tailscale, battery, version, ABI, check update, health check, rollback). Dark/light.

Run: npm install && npm test && npm run build. Dist ~468K, JS gzip ~152K.
States for screenshots: ?theme=light|dark &tab=status|clients|activity|health &state=paused|pairing

Integration (upstream HyunSeob ownership respected): propose as fork PR, separate from PR #2 speed observe work (no duplicate). Serve built UI from tsfunnel owner page / phone companion; wire actions only through existing ownerGate + sealed control API. Pairing code must stay out of screenshots/accessibility tree (ownSafe/protected_ui invariants). Pause stays persistent KEY_PAUSED. Revoke all bumps authGen. No new static credentials, no plain loopback routes.

Blocker: local droidpod-32bit/src content failed execution-risk check, so APK build/test and GitHub PR actions were not run here. Parent: use Muse browser for GitHub fork PR; build armeabi-v7a APK in CI and verify lib/armeabi-v7a/ inside before sending install link.
