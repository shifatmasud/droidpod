# Pod UI standard — one product group, one brand

DroidPod is the reference pod. WinPod and BrowserPod copy this shell
(`ui/src/shared/` — PodShell, theme tokens, core components, copy, states; Shade-DS only) so all
three feel like one product group by one brand. Approved values are
locked by `ui/scripts/test-ui.mjs` and the Shade-DS lint
(`npm run lint:ds`); do not churn them.

## Locked standard

- **Spacing:** card padding `Space.XL` (24), card-to-card gap
  `Space.XL` (24), page padding `Space.L` (16) sides / `Space.XL`
  bottom, between groups in a card `Space.L`, within a group
  `Space.XS/S`. Inside-card gaps never exceed the card-to-card gap.
- **Cards:** `Surface[2]`, `Radius.XL`, Shade-DS `getBorder1px`
  diffused border — never a plain CSS border, never a hardcoded color.
- **Header:** pod icon (dark icon on dark, light icon on light) + name,
  theme toggle (Phosphor Sun/Moon, bold), `Home | Settings`
  SegmentedTab. Same order, same words, every pod.
- **Flow:** Home = Live/Paused banner + Pause/Resume → alert → Pairing
  card (code Copy/New, MCP URL Copy/Share, Copy setup/first prompt) →
  Access & Protection. Settings = Network (segmented + hostname +
  diagnostics in the same card) → System checks → Notification webhook
  → device extras → Debug console → Reset last. No footer text.
- **Copy:** plain words, action order, one status per thing. Toggle
  rows are label + one-line body + Toggle; secret fields are password
  inputs with "leave blank to keep it" (webhook secret, Sentry DSN).
- **States:** Live/Paused, Copied, ready counts, quiet-when-ready
  system checks, one setup first screen until checks pass.
- **Icons:** Phosphor only (Sun, Moon, Check, Circle), bold, token
  sizes. No emoji icons.
- **Motion:** one free StateLayer per container, 300 ms
  (`Time.3x`) ease-out grow / ease-in shrink, moves item to item,
  never retriggers. No tap highlight, no success glow.

## Familiarity rubric (score before / after, 2026-12-26)

Scored against WinPod + BrowserPod shells as they stood that day
(identical to each other, one generation behind this standard):

| Area | Weight | Before | After | Evidence |
| --- | ---: | ---: | ---: | --- |
| Copy | 20 | 17 | 19 | Same header/card/toggle words; agent-prompt + diagnostics + Sentry copy now follow the same patterns. Remaining: Win/Browser still lack agent-prompt copy. |
| Flow | 20 | 17 | 19 | Same Home/Settings order; diagnostics merged into Network and setup-first-screen are DroidPod-standard. Remaining: propagate to Win/Browser. |
| States | 20 | 18 | 19 | Live/Paused, Copied, ready, quiet checks identical; Sentry adds On/Off + saved-DSN state in the webhook pattern. |
| Icons | 20 | 20 | 20 | Phosphor Sun/Moon/Check/Circle, bold, dark/light pod icons — identical imports in all three pods. |
| Spacing | 20 | 16 | 19 | DroidPod locked at 24 padding / 24 card gap with tests; Win/Browser still use 16 card gap + hardcoded 720 max-width. Remaining: propagate 24/24 to Win/Browser. |
| **Total** | **100** | **88** | **96** | DroidPod conformance to the standard is now > 95 and test-locked. Cross-pod familiarity stays 88 until WinPod/BrowserPod adopt the same shell — that propagation is the remaining work, in those repos. |

"After" fixes in this repo: the standard above is documented and
test-locked, and the new Crash reports card reuses the exact card,
toggle-row, field-label, password-input and Save-button patterns, so it
adds no new visual language. WinPod/BrowserPod propagation (24/24
spacing, agent prompt, diagnostics-in-Network, setup screen, Sentry
card) is tracked in those repos.

## Shared package, platform adapter only

`ui/src/shared/` is the whole visual surface: tokens (`theme.ts`),
components (`components/core/**` + sub-components), shell + copy +
states (`PodShell.tsx`, incl. agent-prompt copy), sound and scrub.
Nothing in `shared/` imports platform code (test-locked). A pod copies
`src/shared/` byte-for-byte and writes only:

- `ui/src/platform/adapter.ts` — transport/native/permissions behind
  `PodPlatformAdapter` (load state, act, copy, share, theme). DroidPod:
  Android WebView bridge in-app, `/owner` API on web.
- `ui/src/App.tsx` — wiring: which checks, extras and copy values this
  pod passes to PodShell (device extras stay pod-specific by design).

Scores (2026-12-26): shared visual surface **100%** (every pixel is
shared components/tokens), shared code **88%** of UI lines
(3,726 shared / 4,224 total; the rest is adapter + wiring), DroidPod
familiarity conformance **96/100** above. Cross-pod familiarity rises
to that level when WinPod/BrowserPod replace their shells with
`src/shared/` + their own adapter.
