# DroidPod Design System

## Direction

Shade-DS is the design system for the owner UI (Shifat Masud's
[Shade-DS](https://github.com/shifatmasud/Shade-DS)): one familiar,
calm surface, high-contrast typography hierarchy, pill shape only
for buttons + search (inputs/rows/badges/toggle tracks use Radius.L/M),
and every token from Theme.tsx — colors, type,
spacing, radius, motion, and borders. Reuse the shared components
exact with their dependencies; never invent near-equivalents or
hardcode one-offs. The canonical design linter enforces this in CI.

Surfaces, in order of truth:

1. **Owner UI (primary):** React + Framer Motion in `ui/`
   (`ui/src/shared/` is the shared pod surface — PodShell, Button,
   Input, Toggle, SegmentedTab, MorphLayout), built by
   `npm --prefix ui run build` into `tsfunnel/ownerui/` and served
   embedded at `/owner`. The committed bundle must always be rebuilt
   from current source in the same change that touches `ui/src`.
2. **Native Android app** (`MainActivity.java`) and the **browser
   OAuth consent page** (`tsfunnel/authorize.go`) still carry the
   legacy palette table below. They are continuity surfaces, not the
   design-system source; new UI work lands in the Shade-DS owner UI.

## Owner UI tokens (Shade-DS Theme.tsx, copied exact)

Token source of truth in this repo: `ui/src/shared/theme.ts`
(light/dark palettes, Space/Radius/Time/Opacity/Height/Type scales),
adapted to Core components by
`ui/src/shared/components/core/sub-components/theme-shim.ts`.
Borders only via the Theme.tsx custom `getBorder1px` /
`getBorder1pxEdge` box-shadow technique and focus rings only via
`getOutline2px` (Focus Content token) — never plain CSS borders.

- **Light semantic contrast (Shade-DS `1ff5878`, 2026-12-29):**
  Success Content `#137333` on Surface `#E6F4EA` (5.24:1), Warning
  Content `#935200` on Surface `#FFF8E1` (5.73:1). The linter's
  `semantic-contrast` rule guards every semantic Content-on-Surface
  pair at WCAG 4.5; `ui/src/shared/theme.ts` is an explicit
  design-lint root so the guard actually scans it.
- **Typography:** titles Base Content 1, body/labels Content 2;
  Content 3 is for borders/scrollbars only, never text.
- **Spacing/proximity:** approved card gaps are locked — cards
  Space.XL padding and Space.XL between cards, Space.L/S/XS inside;
  inside-card gaps never exceed the card-to-card gap. Related things
  read as one unit, separate things never merge.

## Owner UI interaction law

- **Buttons:** auto width/height, minimum Space.5XL (48px) both
  ways, Shade padding, pill Radius.Full, one full-area StateLayer
  hover (scale-only at constant Opacity.Hover, 300ms Time.3x
  ease-out grow / ease-in shrink, one free layer per container that
  glides item to item without retrigger) plus soft RippleLayer
  (Opacity.Pressed). Content is never cut off.
- **SegmentedTab:** the old perfect tabs (restored 2026-12-29) —
  Radius.M track (Surface 3, Shade 1px border Surface 3), active
  Surface 1 at calc(Radius.M − Space.2XS), identical in header and
  card-nested (no variant, no pill/StateLayer/ripple redesign).
  Figure-ground: cards are Surface 2, so the segmented track is
  Surface 3 — card and segmented surfaces always differ.
  The active surface glides by shared `layoutId` on the StateLayer
  grow transition, each tab ≥48px, keyboard `focus-visible`
  getOutline2px Focus ring, reduced motion is instant. Touch scrub
  across columns is kept.
- **Accordion:** Shade-DS exact port (`ui/src/shared/components/core/Accordion.tsx`,
  2026-12-29, no Shade-DS write) — Radius.M, header Space.M/Space.L,
  uppercase Label.S title, Plus rotates 45°, height-only morph zero
  fade, native button aria-expanded/controls, ≥48px, reduced motion
  instant. Used for webhook More options disclosure.
- **Toggle:** 48×48 hit area, Radius.M track with circle thumb
  (pill shape only buttons), keyboard `focus-visible`
  getOutline2px Focus ring on the 48px hit wrapper; pointer focus shows no ring.
  Reduced motion is instant (no spring/clip reveal).
- **A11y/Gestalt (2026-12-29):** disclosures carry
  aria-expanded/aria-controls, repeated visible labels (Copy/Revoke/
  Remove/Save) get specific aria-labels, field labels are associated
  (`label for` + input id), Input focus shows the getOutline2px Focus
  ring, Live/Paused is a polite live region. One surface level per
  group: no inner bordered clients/diagnostics boxes inside cards,
  toggle rows group by proximity (Space.L) not divider lines, and
  each status is stated in exactly one place.
- **Check items are expandable cards, not button rows:** the card
  carries surface + Shade 1px border + Radius.L, the header is
  disclosure semantics only (aria-expanded/aria-controls, ≥48px),
  and the one visible StateLayer is clipped to the full card.
- **Morph layout:** every layout size/position change morph-animates
  with Framer Motion native `layout` / `LayoutGroup` /
  `AnimatePresence`, propagating through nested layers up and down —
  no jumpcuts, zero fade/opacity animation anywhere, fully opaque,
  reduced motion is instant.
- **Dead UI is removed, not kept:** a component with no importer and
  no export is deleted (HoverPillRows, 2026-12-29); check cards
  above are the one pattern for expandable rows.
- **Proof:** real UI only — headless real-build screenshots labelled
  as headless, all states shown (open/closed, selected, hover,
  focus, disabled, empty/loading/error where relevant); mockups are
  never proof. Real-device (Galaxy M02s) feel is verified separately
  and never claimed from headless shots.

## Design lint (canonical, vendored byte-identical)

`scripts/design-lint.mjs` + `scripts/design-lint.test.mjs` are
vendored byte-identical from Shade-DS (re-vendored at `1ff5878` +
zero-fade `00c0918`,
2026-12-29) and configured by `design-lint.config.json`
(roots `ui/src` + `ui/src/shared/theme.ts`). Fix the shared
component/token, not the call site; every allowlist entry needs a
reason. Run: `node scripts/design-lint.test.mjs && node scripts/design-lint.mjs`
plus `npm --prefix ui test`.

## Legacy native + OAuth palette (continuity only)

The Android app and OAuth consent page predate the Shade-DS owner
UI and still use this palette token-for-token between themselves.
Do not extend it to new surfaces.

### Legacy color tokens

| Role | Token | Hex | Usage |
| --- | --- | --- | --- |
| Ground | `bg` | `#141619` | Root activity window, OAuth page body, input field interiors |
| Surface | `surface` | `#1C2026` | Primary cards (`Connect`, `Access & Protection`, `Network`, `Notification webhook`, OAuth card) |
| Surface Alt | `surfaceAlt` | `#1E2227` | Top segmented tab track (`Home \| Settings`) |
| Stroke | `stroke` | `#2A3038` | `1dp` / `1px` card borders and hairline dividers |
| Control Fill | `button` | `#262C34` | Secondary buttons (`Pause`, `Save`, `Send Test`, `Open App Info`) |
| Control Stroke | `buttonStroke` | `#353D47` | Secondary button and text input borders |
| Text Primary | `text` | `#F1F3F5` | Headings, pairing code, active values |
| Text Secondary | `textDim` | `#9AA4B0` | Body copy, descriptions, field labels (≥6.4:1 on `#1C2026`) |
| Text Hint | `hint` | `#8B96A3` | Input hints, footer caption (≥4.5:1 WCAG AA on `#1C2026`) |
| Primary Action | `greenPrimary` | `#1F7A31` | Primary setup CTAs, active `Public Funnel` / `Tailnet Only` toggle, OAuth `Approve and connect` (`#196829` hover) |
| Live Accent | `green` / `greenText` | `#3FB950` / `#56D364` | Live status indicator dot, live banner title, OAuth input focus ring, switch thumb |
| Live Surface | `greenSurface` / `greenStroke` | `#16281E` / `#274835` | Tinted `Live` hero status banner |
| Caution / Paused | `amberText` / `amberSurface` / `amberStroke` | `#F0B072` / `#292014` / `#543D1D` | `Paused` banner, Android 13+ restricted-settings guide, OAuth inline error alert |
| Inline Link | `blue` | `#6CB6FF` | Inline card actions (`Copy`, `New`, `Share`) |
| Destructive | `red` | `#F87171` | `Revoke All` button label |

### Legacy typography

- **UI Sans:** System sans (`Roboto` on Android, system sans stack on OAuth web) with `sans-serif-medium` for headings, tabs, buttons, and row titles.
- **Data / Monospace:** System monospace (`Typeface.MONOSPACE` on Android, `ui-monospace` stack with `font-variant-numeric: tabular-nums` on OAuth web) reserved strictly for the 6-digit pairing code, MCP URL, hostname/webhook inputs, and OAuth metadata values.
- **Scale:** App title `20sp`, section headings `16–18sp`, primary status `16sp`, body/controls `13–14sp`, helper captions `12sp`, pairing code `32sp` bold (`26px` on OAuth input).

## Layout, spacing & native ergonomics

- **Information Architecture:**
  - **First-Run Setup (`activeTab == HOME` before initial 5/5):** Shows completed steps as compact single-line checks and expands only the single active blocking step (surfacing the Android 13+ Restricted Settings card directly above Accessibility / Notification Access). Automatically transitions to **Home** at 5/5.
  - **Home:** Top bar (`DroidPod` icon + `Home | Settings` switch) → full-width tinted status banner with `Pause` / `Resume` → inline warning banner (only when a permission drops) → `Connect` card (Pairing code + MCP URL) → `Access & Protection` card (`Revoke All` + `Protect sensitive apps`). Fits cleanly above the fold with zero scroll on standard phone heights.
  - **Settings:** `Network` (`Public Funnel` / `Tailnet Only` + hostname) → `Notification webhook` → collapsible `System checks` (`5/5 ready · Show/Hide`) → version/security footer.
- **Android Platform Guarantees:** Edge-to-edge `WindowInsets` (status bar, cutout, gesture bar, IME keyboard reveal), `600dp` centered `maxWidth` container for tablets and landscape viewports, aligned `16dp` vertical rail across Setup steps, multi-stage Let's Encrypt certificate provisioning progress indicator with elapsed seconds, `OnBackInvokedCallback` (API 33+) + `onBackPressed` fallback returning from `Settings` to `Home`, `44–48dp` touch targets, and `sp` scaling verified at `font_scale=1.3`.
- **Dialogs:** every `AlertDialog` takes `R.style.Dialog` (`res/values/styles.xml`) from the app theme: `surface` fill, `16dp` corners, `18sp` medium title, sentence-case `blue` text buttons, `green` for a checked choice. A question whose yes takes something away goes through `MainActivity.askDanger`, which makes that button `red`.
- **GitHub Pages Landing (`docs/index.html`):** Zero-dependency static single-page landing with English default + Korean toggle (`EN | 한국어`). Muse-first hero: a dual-device stage pairing the agent's own chat UI (`Muse` / `Dots` / `Grok Bot`, official logos) with a `9:19.5` Android handset across three scenes (reply, use apps, forward alerts). Below the hero every section leads with a UI specimen and one-line copy: agent → direct encrypted tunnel → phone flow with `Public Funnel` / `Tailnet Only` toggle cards, a numbered screen-to-tree lens with the 13 tools grouped as `Screen` / `Input` / `Apps` / `Notifications` chips, security specimens (pairing code, Sensitive App Guard switch, `protected_ui`, `Pause` / `Revoke All`), and a four-step quick start beside a tabbed one-click-copy prompt block (install prompt, Claude Code CLI, first prompt). `1280×640` OG preview at `docs/assets/og-card.png`.

## Brand & Iconography

- **Master App Icon:** Satin-3D matte emerald Android dome head with dark circular eyes seated directly above a brushed off-white server deck bar (emerald LED left, dual recessed slots right) on deep charcoal (`#161A1E`), cropped to maximize legibility at `48dp` while clearing Circle and Squircle adaptive masks.
- **Assets:**
  - Adaptive Icon: `android-app/res/mipmap-anydpi-v26/ic_launcher.xml` & `ic_launcher_round.xml` (`ic_launcher_background.xml` + `mipmap-*/ic_launcher_foreground.png` + Android 13+ `ic_launcher_monochrome.xml`).
  - Legacy Launcher Icons: `android-app/res/mipmap-*/ic_launcher.png` & `ic_launcher_round.png`.
  - Ongoing Notification Status Icon: `android-app/res/drawable/ic_stat_droidpod.xml` (`24dp` monochrome vector).
  - Browser OAuth Mark: Self-contained inline SVG in `tsfunnel/authorize.go` (`consentBrandMark`).
  - README Mark: `docs/assets/droidpod-icon.png` (`512×512`).

## Security UI Invariants

- Pairing code `TextView` retains `IMPORTANT_FOR_ACCESSIBILITY_NO` in addition to `PhoneAccessibilityService.ownSafe` redaction.
- `setRecentsScreenshotEnabled(false)` remains active on API 33+.
- Webhook URL (`TYPE_TEXT_VARIATION_VISIBLE_PASSWORD`) and Signing Secret (`TYPE_TEXT_VARIATION_PASSWORD`) retain password-type masking and redaction.
