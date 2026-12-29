# Global Stylesheets and SillyTavern Visual Theme — Behavior & Visual Contract

Clean-room specification for replacing the 5 legacy stylesheet files in `src/styles/`:

1. `src/styles/globals/00-mobile-world-widgets.css`
2. `src/styles/globals/01-tailwind-theme.css`
3. `src/styles/globals/02-theme-tokens.css`
4. `src/styles/globals/03-base-shell.css`
5. `src/styles/themes/sillytavern.css`

All rules below must preserve exact selector names, CSS custom property names, visual appearance, responsive breakpoints, accessibility focus outlines, and unit-test contracts. Keep all files Prettier-formatted and free of unused/invalid CSS.

---

## 1. `src/styles/globals/00-mobile-world-widgets.css`

Loaded before the rest of the globals in `src/styles/globals.css`.

- Media query: `max-width: 767px`.
- `.world-widget`: equal flex sizing across mobile world/tracker widgets:
  - `min-width: 0 !important`, `width: 0 !important`, `max-width: none !important`, `flex: 1 1 0% !important`, `height: 2rem !important`.
- `.world-widget > div` (nested wrapper inside composite widgets such as a tracker relative container): `width: 100%`.
- `.world-widget > div > button` (widget trigger button inside the wrapper): `width: 100% !important`, `min-width: 0 !important`.

---

## 2. `src/styles/globals/01-tailwind-theme.css`

Configures Tailwind CSS v4 dark variant binding and `@theme` utility token mappings.

- Custom dark variant: `@custom-variant dark` matching elements inside or equal to `[data-theme="dark"]` (`&:where([data-theme="dark"], [data-theme="dark"] *)`).
- `@theme` block mapping CSS custom properties to Tailwind utility tokens:
  - Semantic color tokens (`--color-<name>: var(--<name>)`):
    `background`, `foreground`, `card`, `card-foreground`, `popover`, `popover-foreground`, `primary`, `primary-foreground`, `secondary`, `secondary-foreground`, `muted`, `muted-foreground`, `accent`, `accent-foreground`, `destructive`, `destructive-foreground`, `border`, `input`, `ring`, `sidebar`, `sidebar-foreground`, `sidebar-border`, `sidebar-accent`, `sidebar-accent-foreground`.
  - Y2K decorative color tokens (`--color-y2k-*`):
    `y2k-pink`, `y2k-purple`, `y2k-blue`, `y2k-mint`, `y2k-peach`, `y2k-lavender`, `y2k-yellow`.
  - Pastel decorative color tokens (`--color-pastel-*`):
    `pastel-rose`, `pastel-lilac`, `pastel-sky`, `pastel-mint`, `pastel-coral`, `pastel-peach`, `pastel-lavender`, `pastel-periwinkle`.
  - RGB decorative color tokens (`--color-rgb-*`):
    `rgb-red`, `rgb-orange`, `rgb-yellow`, `rgb-green`, `rgb-cyan`, `rgb-blue`, `rgb-indigo`, `rgb-violet`.
  - Glow tokens: `--color-glow-primary: var(--glow-primary)`, `--color-glow-accent: var(--glow-accent)`.
  - Border radius scale derived from `--radius`:
    - `--radius-sm`: `calc(var(--radius) - 0.25rem)`
    - `--radius-md`: `calc(var(--radius) - 0.125rem)`
    - `--radius-lg`: `var(--radius)`
    - `--radius-xl`: `calc(var(--radius) + 0.25rem)`
  - Font family token: `--font-y2k: var(--font-y2k)`.

---

## 3. `src/styles/globals/02-theme-tokens.css`

Defines default dark-mode (`:root, [data-theme="dark"]`) and light-mode (`[data-theme="light"]`) semantic/decorative custom properties plus light-mode component overrides. Note: `src/styles/themes/pond.css` is imported last in `globals.css` and overrides the same `:root` / `[data-theme]` specificity.

### 3.1 Dark Theme Tokens (`:root, [data-theme="dark"]`)

- `color-scheme: dark`
- Core UI tokens:
  - `--background: #071116`, `--foreground: #eee9df`
  - `--card: #102129`, `--card-foreground: #eee9df`
  - `--popover: #152a33`, `--popover-foreground: #eee9df`
  - `--primary: #ff996b`, `--primary-foreground: #211008`
  - `--secondary: #162d35`, `--secondary-foreground: #c7ddd8`
  - `--muted: #11242c`, `--muted-foreground: #a8b8b9`
  - `--accent: #1b3c43`, `--accent-foreground: #e6f2ed`
  - `--destructive: #ff9585`, `--destructive-foreground: #28100c`
  - `--border: #2b4148`, `--input: #61777e`, `--ring: #ff996b`, `--radius: 0.75rem`
  - `--sidebar: #09171d`, `--sidebar-foreground: #d7dfda`, `--sidebar-border: #253a42`, `--sidebar-accent: #30231e`, `--sidebar-accent-foreground: #ffae85`
  - `--convo-background: #0b1c23`
  - `--rp-assistant-bubble-rgb: 16, 33, 41`
  - `--rp-user-bubble-rgb: 24, 44, 52`
- Reading surface tokens:
  - `--de-koi-reading-surface: var(--background)`
  - `--de-koi-reading-ink: var(--foreground)`
  - `--de-koi-surface-raised: var(--card)`
  - `--de-koi-text-secondary: var(--muted-foreground)`
  - `--de-koi-reading-measure: 68ch`
- Glow base tokens:
  - `--glow-primary: rgba(255, 137, 87, 0.16)`, `--glow-accent: rgba(82, 225, 218, 0.12)`
- Tracker card material & ink tokens (using sRGB `color-mix` and `oklch`):
  - `--tracker-card-neutral-surface-top`: mix of (66% `--secondary`, 34% `--accent`) at 91% with 9% `--primary`
  - `--tracker-card-neutral-surface-bottom`: mix of (78% `--secondary`, 22% `--accent`) at 94% with 6% `--muted-foreground`
  - `--tracker-card-neutral-material`: mix of (68% `--secondary`, 32% `--accent`) at 89% with 11% `--primary`
  - `--tracker-card-neutral-lift`: 72% `--muted-foreground` mixed with 28% `--primary`
  - `--tracker-card-active-surface-top`: 72% `--card` / 28% `--background`
  - `--tracker-card-active-surface-bottom`: 74% `--background` / 26% `--card`
  - `--tracker-card-active-surface-material`: 52% `--card` / 48% `--background`
  - `--tracker-card-active-surface-lift`: 90% `--card` / 10% `--card-foreground`
  - `--tracker-card-material-bright-target: oklch(0.975 0.012 315)`
  - `--tracker-card-material-dark-target: oklch(0.055 0.014 300)`
  - `--tracker-card-readable-light-ink: oklch(0.94 0.012 315)`
  - `--tracker-card-readable-dark-ink: oklch(0.18 0.024 300)`
  - `--tracker-card-muted-light-ink: oklch(0.76 0.018 315)`
  - `--tracker-card-muted-dark-ink: oklch(0.36 0.026 300)`
  - `--tracker-card-nameplate-base-top`: mix of (72% `--card`, 28% `--background`) at 90% with 10% `--primary`
  - `--tracker-card-nameplate-base-mid`: mix of (56% `--card`, 44% `--background`) at 92% with 8% `--primary`
  - `--tracker-card-nameplate-base-bottom`: mix of (82% `--background`, 18% `--card`) at 94% with 6% `--primary`
  - `--tracker-card-nameplate-text-base`: 92% `--card-foreground` / 8% `--primary`
- Glass tokens:
  - `--glass-bg`: 145deg linear gradient from `rgba(4, 14, 21, 0.88)` (0%) through `rgba(8, 42, 54, 0.68)` (52%) to `rgba(44, 78, 84, 0.28)` (100%)
  - `--glass-border: rgba(55, 213, 202, 0.2)`
  - `--glass-strong-bg`: 145deg linear gradient from `rgba(4, 14, 21, 0.96)` (0%) through `rgba(8, 42, 54, 0.78)` (52%) to `rgba(79, 58, 41, 0.34)` (100%)
  - `--glass-strong-border: rgba(82, 225, 218, 0.2)`
  - `--glass-strong-shadow: 0 18px 46px rgba(0, 0, 0, 0.48), inset 0 1px rgba(255, 230, 194, 0.12)`
- Glow effect colors:
  - `--glow-color-1: rgba(255, 137, 87, 0.24)`, `--glow-color-2: rgba(82, 225, 218, 0.16)`, `--glow-color-3: rgba(255, 216, 150, 0.08)`
  - `--glow-sm-1: rgba(255, 137, 87, 0.16)`, `--glow-sm-2: rgba(82, 225, 218, 0.1)`
- Scrollbar tokens:
  - `--scrollbar-track: #071b2640`, `--scrollbar-border: #0a0a0a66`
- Custom cursor SVG data URI:
  - `--cursor-pink`: inline SVG 24x24 arrow pointer (`M3 3L10 20L12 12L20 10L3 3Z`) filled `#FF8957` with `#000` 1px stroke.
- Y2K palette:
  - `--y2k-pink: #ff8957`, `--y2k-pink-rgb: 255, 137, 87`, `--y2k-purple: #52e1da`, `--y2k-blue: #a8a196`, `--y2k-mint: #8af2ea`, `--y2k-peach: #ffd6a6`, `--y2k-lavender: #fff0dc`, `--y2k-yellow: #d9aa57`
- Pastel palette:
  - `--pastel-rose: #ff9e70`, `--pastel-lilac: #52e1da`, `--pastel-sky: #8af2ea`, `--pastel-mint: #b5f7f1`, `--pastel-coral: #ff755f`, `--pastel-peach: #ffd6a6`, `--pastel-lavender: #fff0dc`, `--pastel-periwinkle: #9fb0ad`
- RGB palette:
  - `--rgb-red: #ff755f`, `--rgb-orange: #ff8957`, `--rgb-yellow: #d9aa57`, `--rgb-green: #8af2ea`, `--rgb-cyan: #52e1da`, `--rgb-blue: #6fb8d8`, `--rgb-indigo: #0f6475`, `--rgb-violet: #ffd6a6`
- Typography & layout tokens:
  - `--font-y2k`: `"Straight Quotes"`, `var(--font-user, "Inter")`, `-apple-system`, `BlinkMacSystemFont`, `"Segoe UI"`, `Roboto`, `"Apple Color Emoji"`, `"Segoe UI Emoji"`, `"Noto Color Emoji"`, `"Twemoji Mozilla"`, `sans-serif`.
    - **Test contract (`src/styles/globals/theme-fonts.spec.ts`):** `Apple Color Emoji`, `Segoe UI Emoji`, and `Noto Color Emoji` MUST appear in `--font-y2k` before generic `sans-serif`.
  - `--app-font-size: 0.875rem`
  - `--mobile-navbar-height: 3.5rem`

### 3.2 Light Theme Tokens (`[data-theme="light"]`)

- `color-scheme: light`
- Core UI tokens (tuned for >= 4.5:1 contrast on `--background`, `--secondary`, and white primary button text):
  - `--background: #f7f4ed`, `--foreground: #243238`
  - `--card: #fffdf8`, `--card-foreground: #243238`
  - `--popover: #fffdf8`, `--popover-foreground: #243238`
  - `--primary: #a8441b`, `--primary-foreground: #ffffff`
  - `--secondary: #e8efeb`, `--secondary-foreground: #315b55`
  - `--muted: #ecefe8`, `--muted-foreground: #566762`
  - `--accent: #dfebe5`, `--accent-foreground: #243238`
  - `--destructive: #b83d2d`, `--destructive-foreground: #ffffff`
  - `--border: #cbd5ce`, `--input: #7a8d84`, `--ring: #a8441b`
  - `--sidebar: #edf1eb`, `--sidebar-foreground: #344d48`, `--sidebar-border: #ccd7cf`, `--sidebar-accent: #f3e4d8`, `--sidebar-accent-foreground: #943b18`
  - `--convo-background: #fffdf8`
  - `--rp-assistant-bubble-rgb: 255, 253, 248`, `--rp-user-bubble-rgb: 234, 240, 235`
  - `--glow-primary: rgba(173, 75, 28, 0.1)`, `--glow-accent: rgba(95, 178, 168, 0.08)`
- Light tracker card tokens:
  - `--tracker-card-neutral-surface-top`: 84% `--card` / 16% `--accent`
  - `--tracker-card-neutral-surface-bottom`: 86% `--secondary` / 14% `--primary`
  - `--tracker-card-neutral-material`: 88% `--secondary` / 12% `--primary`
  - `--tracker-card-neutral-lift`: 70% `--muted-foreground` / 30% `--primary`
  - `--tracker-card-active-surface-top`: 92% `--card` / 8% `--background`
  - `--tracker-card-active-surface-bottom`: 90% `--background` / 10% `--card-foreground`
  - `--tracker-card-active-surface-material`: 94% `--card` / 6% `--card-foreground`
  - `--tracker-card-active-surface-lift`: 90% `--card` / 10% `--card-foreground`
  - `--tracker-card-readable-dark-ink: oklch(0.17 0.026 300)`
  - `--tracker-card-muted-dark-ink: oklch(0.34 0.028 300)`
  - `--tracker-card-nameplate-base-top`: 84% `--card` / 16% `--primary`
  - `--tracker-card-nameplate-base-mid`: 88% `--secondary` / 12% `--card`
  - `--tracker-card-nameplate-base-bottom`: 92% `--secondary` / 8% `--card-foreground`
  - `--tracker-card-nameplate-text-base`: 94% `--card-foreground` / 6% `--primary`
- Light glass tokens:
  - `--glass-bg`: 135deg linear gradient `rgba(255, 255, 255, 0.64)` → `rgba(232, 239, 233, 0.68)`
  - `--glass-border: rgba(0, 0, 0, 0.06)`
  - `--glass-strong-bg`: 135deg linear gradient `rgba(255, 255, 255, 0.78)` → `rgba(232, 239, 233, 0.78)`
  - `--glass-strong-border: rgba(0, 0, 0, 0.08)`
  - `--glass-strong-shadow: 0 4px 16px rgba(0, 0, 0, 0.06), inset 0 1px rgba(255, 255, 255, 0.5)`
- Light glow effect colors:
  - `--glow-color-1: rgba(173, 75, 28, 0.2)`, `--glow-color-2: rgba(95, 178, 168, 0.15)`, `--glow-color-3: rgba(90, 117, 112, 0.08)`
  - `--glow-sm-1: rgba(173, 75, 28, 0.15)`, `--glow-sm-2: rgba(95, 178, 168, 0.08)`
- Light scrollbar tokens:
  - `--scrollbar-track: rgba(95, 178, 168, 0.12)`, `--scrollbar-border: rgba(0, 0, 0, 0.1)`
- Light Y2K palette overrides:
  - `--y2k-pink: #ad4b1c`, `--y2k-pink-rgb: 173, 75, 28`, `--y2k-purple: #5a9d94`, `--y2k-blue: #526c67`, `--y2k-mint: #74b8af`, `--y2k-peach: #d8b77b`, `--y2k-lavender: #f2e5d2`, `--y2k-yellow: #d4a94a`

### 3.3 Light Theme Component Overrides (`[data-theme="light"] ...`)

- `.glass`: 135deg white/sage translucent gradient (`0.64`/`0.68`) + `1px solid rgba(0, 0, 0, 0.06)` border.
- `.glass-strong`: 135deg white/sage gradient (`0.78`/`0.78`) + `1px solid rgba(0, 0, 0, 0.08)` border + soft shadow `0 4px 16px rgba(0, 0, 0, 0.06), inset 0 1px rgba(255, 255, 255, 0.5)`.
- `.geometric-grid`: horizontal + vertical 1px lines in `rgba(95, 178, 168, 0.08)`.
- `.texting-bubble-other`: `rgba(255, 255, 255, 0.9)` background, `rgba(0, 0, 0, 0.08)` border color, `0 1px 3px rgba(0, 0, 0, 0.05)` box-shadow.
- `.retro-glow-text`: subtle warm/teal text-shadow (`0 0 5px rgba(173, 75, 28, 0.25), 0 0 10px rgba(95, 178, 168, 0.15)`).
- `.os-window-btn`: `border-color: rgba(0, 0, 0, 0.15)`.
- `.retro-scanlines::after` and `.noise-bg::before`: `opacity: 0`.
- `::-webkit-scrollbar-track`: `background: var(--scrollbar-track)`.
- `::-webkit-scrollbar-thumb`: vertical linear gradient `--y2k-pink` to `--y2k-purple`, `border-color: rgba(0, 0, 0, 0.1)`.
- `.shimmer`: 90deg linear gradient `#e8efe9` 25% / `#dde9e7` 50% / `#e8efe9` 75% with `background-size: 200% 100%`.

---

## 4. `src/styles/globals/03-base-shell.css`

Base reset, typography, range sliders, koi pond backdrop, desktop/mobile titlebar & shell chrome, chat message markdown formatting, custom cursors, scrollbars, and `.hit-slop`.

### 4.1 Reset, Focus, Inputs & Range Sliders

- Universal `*`: `cursor: var(--cursor-pink), auto;` and `-webkit-tap-highlight-color: transparent;`.
- `@layer base`:
  - `*`: `@apply border-[var(--border)];`
  - `:where(button, a, input, textarea, select, [role="tab"], [role="button"]):focus-visible`: `outline: 2px solid var(--ring); outline-offset: 2px;`.
- `input, select, textarea`: `cursor: var(--cursor-pink), auto`, text selection enabled (`user-select: text`, `-webkit-user-select: text`, `-webkit-touch-callout: default`).
- `input[type="range"]`:
  - Custom properties: `--range-progress: 0%`, `--range-track-color: color-mix(in srgb, var(--muted) 72%, transparent)`, `--range-fill-color: var(--primary)`, `--range-thumb-color: oklch(0.97 0.006 315)`, `--range-track-height: 0.25rem`, `--range-thumb-size: 0.875rem`, `--range-thumb-shadow: 0 0 0 0.1875rem color-mix(in srgb, var(--background) 70%, transparent)`.
  - `appearance: none`, `height: 1rem`, transparent background, `accent-color: var(--range-fill-color)`, custom cursor.
  - WebKit runnable track: pill radius, linear-gradient split at `--range-progress` between `--range-fill-color` and `--range-track-color`.
  - WebKit & Mozilla thumbs: circular (`--range-thumb-size`), borderless, hidden by default (`opacity: 0`) and shown at `opacity: 1` + `transform: scale(1.05)` on `:hover`, `:focus`, and `:active` with 120ms ease-out transition. WebKit thumb vertically centered via negative `margin-top: calc((var(--range-track-height) - var(--range-thumb-size)) / 2)`.
  - Mozilla track (`--range-track-color`) and progress (`--range-fill-color`) styled identically.
  - Disabled range input: `opacity: 0.55`.

### 4.2 Root Sizing, Straight Quotes Font, Body & `.koi-pond-surface`

- `html, body, #root`: `width: 100%`, `min-width: 100%`, `height: 100%`, `min-height: 100%`, `background: var(--background)`. Inside `@supports (height: 100dvh)`, set `min-height: 100dvh`.
- `@font-face` `"Straight Quotes"`: maps ASCII quote characters `unicode-range: U+0022, U+0027` to local sans-serif fonts (`Arial`, `Helvetica Neue`, `Helvetica`, `Segoe UI`, `Roboto`, `sans-serif`) so quotes render straight rather than curly.
- `body`: deep pond dark radial + linear gradient background (`#03111b` / `#01050a` with teal top ellipse and subtle coral bottom-left glow), `color: var(--foreground)`, `font-family: var(--font-y2k)`, antialiased font smoothing.
- `.koi-pond-surface`: `position: relative; isolation: isolate;` with layered deep-pond radial gradients.
  - `::before`: full-bleed non-interactive (`pointer-events: none; z-index: 0`) colorful radial/linear gradient masked by `/koi-bg.svg` (`mask-position: center 50%`, `mask-repeat: no-repeat`, `mask-size: min(1280px, 132vw) auto`, `opacity: 0.58`, subtle coral/teal drop-shadows; include `-webkit-mask-*` prefixes).
  - `::after`: full-bleed non-interactive vignette gradient darkening edges and bottom while keeping center readable.
  - `.koi-pond-surface > *`: `position: relative; z-index: 1;`.
- Light-theme overrides (`[data-theme="light"]`):
  - `body`: subtle teal/terracotta radials over `var(--background)`.
  - `.koi-pond-surface`: warm rice-paper radial gradient (`#fbf8f1` → `#f4f0e6` → `#ece6d8`) with subtle teal/terracotta highlights.
  - `.koi-pond-surface::before`: `opacity: 0.22; filter: none;`.
  - `.koi-pond-surface::after`: warm rice-paper center wash (`rgba(250, 246, 238, 0.7)` → transparent) + subtle bottom teal tint.
- Mobile (`max-width: 640px`): `.koi-pond-surface::before` sets `opacity: 0.44`, `mask-position: center 34%`, `mask-size: 220vw auto` (with `-webkit-` prefixes).

### 4.3 App Chrome, Titlebar, Mobile Topbar & Window Controls

- `.mari-app-chrome`: translucent sidebar-to-card vertical gradient over `var(--sidebar)`, `backdrop-filter: blur(14px) saturate(135%)`, bottom border `color-mix(in srgb, var(--sidebar-border) 58%, transparent)`, inset highlight + dark drop shadow (softer shadow in `[data-theme="light"]`).
- `.mari-topbar`, `.mari-window-titlebar`: transparent background, `backdrop-filter: none`, `user-select: none`. `.mari-window-titlebar` has `border-bottom: 0`, `min-height: 2.375rem`, `padding: 0.125rem 0`. `.mari-app-chrome .mari-topbar` clears border-top and box-shadow.
- Window drag regions:
  - `.mari-title-drag-region` and descendants: `-webkit-app-region: drag;` (and custom cursor on `.mari-title-drag-region`).
  - `.mari-window-controls`, `.mari-window-control`, `.mari-window-actions`, `.mari-window-actions button`, `.mari-topbar button`, `.mari-topbar a`, `.mari-title-home-button`: `-webkit-app-region: no-drag;`.
- Layout & icon controls:
  - `.mari-window-actions`: `padding-left: 0.35rem`.
  - `.mari-titlebar-content`: `transition: margin-left 200ms cubic-bezier(0.16, 1, 0.3, 1)`.
  - `.mari-chat-title-controls, .mari-window-actions, .mari-panel-nav`: `align-items: center`.
  - **CRITICAL TEST CONTRACT (`src/app/shell/titlebar-navigation-css.spec.ts`):**
    1. Keep a rule whose exact selector text is `.mari-chat-title-controls button,\n.mari-panel-nav button` (across two consecutive lines) declaring `display: inline-flex; width: 1.875rem; height: 1.875rem; align-items: center; justify-content: center; padding: 0;`.
    2. Keep a rule for `.mari-title-home-button` declaring `-webkit-app-region: no-drag; display: inline-flex; width: 2.125rem; height: 1.875rem; align-items: center; justify-content: center; padding: 0;`.
  - `.mari-chat-title-controls svg, .mari-panel-nav svg`: `display: block`.
- `.mari-titlebar-action` hover/active animations: smooth `color`/`filter` transition (160ms), drop-shadow glow on hover, child `svg`/`img` rotates `-8deg` + scales `1.12` + shifts `-1px` Y on hover (origin `50% 56%`, 220ms), scales `0.98` on `:active`. `.mari-titlebar-action-active` applies a subtle currentColor drop-shadow.
- Mobile topbar controls (`>= 44px` touch targets, `touch-action: manipulation`):
  - `.mari-mobile-topbar-button` and `.mari-mobile-topbar-tools`: inline-flex, `min-width` / `height` `max(2.55rem, 44px)`, gap `0.35rem`, rounded `0.95rem`, translucent border/card fill, muted foreground, smooth transitions; `.mari-mobile-topbar-tools` widens to `min-width: 4.95rem; padding: 0 0.65rem; font-size: 0.75rem; font-weight: 700; letter-spacing: 0.01em`.
  - Hover / `.mari-mobile-topbar-button-active`: primary-tinted border/background and `color: var(--primary)`. Active scales to `0.97`. Focus-visible uses `2px solid color-mix(in srgb, var(--primary) 72%, transparent)` with `2px` offset.
  - `.mari-mobile-topbar-button img`: `1.8rem × 1.8rem` with primary-tinted ring shadow.
  - `.mari-titlebar-avatar-icon` and `.mari-mobile-topbar-button .mari-titlebar-avatar-icon`: `0.95rem × 0.95rem` with subtle primary ring shadow.
  - `.mari-mobile-topbar-button svg`, `.mari-mobile-topbar-tools svg`, `.mari-mobile-tools-item svg`: `flex: 0 0 auto`.
  - `.mari-mobile-tab-bar button`: `touch-action: manipulation`.
  - `.mari-mobile-topbar-title`: flex-1, `min-width: 0`, `height: max(2.55rem, 44px)`, left-aligned, rounded `0.95rem`, transparent border/bg with hover card fill, active `scale(0.985)`, focus-visible primary ring.
  - `.mari-mobile-topbar-home`: fixed square `max(2.55rem, 44px)`, `margin-right: auto`, centered, card fill/border, active/hover/`[aria-current="page"]` primary tint.
  - `.mari-mobile-home-mark`: `2rem × 2rem` centered container; child `img` is `1.8rem × 1.8rem`, `border-radius: 0.25rem`, subtle primary drop-shadow.
  - `.mari-mobile-tools-menu`: absolutely positioned dropdown (`top: calc(100% + 1.05rem); right: 0; z-index: 70`), 2-column grid, `width: min(20rem, calc(100vw - 1rem))`, gap `0.45rem`, padding `0.6rem`, rounded `1.15rem`, card-over-background fill, border, deep shadow + inset highlight.
  - `.mari-mobile-tools-item`: inline-flex, `min-height: 2.6rem`, rounded `0.85rem`, secondary tinted fill, `0.75rem` weight `650`, primary tint on hover / `.mari-mobile-tools-item-active`, `scale(0.98)` on active, primary focus-visible outline.
- Small-screen responsive rules:
  - `max-width: 380px`: `.mari-titlebar-action-mobile-optional { display: none !important; }`.
  - `max-width: 340px`: tighter `.mari-topbar` horizontal padding (`0.25rem`), `.mari-chat-title-controls` gap (`0.125rem`), `.mari-panel-nav` gap (`0`), narrower control buttons (`1.625rem`).
  - `max-width: 767px`: hide `.mari-window-titlebar`, `.mari-title-brand`, and `.mari-window-controls`.
- Dividers:
  - `.mari-chat-title-divider`: `1px × 1rem`, pill radius, `margin-left: 0.25rem; margin-right: 0.5rem`, 50% `--border`.
  - `.mari-window-actions-divider`: `1px × 1rem`, pill radius, `margin-left: 0.5rem; margin-right: 0.25rem`, 55% `--border`.
  - `.mari-panel-nav-divider`: `1px × 0.875rem`, pill radius, `margin-inline: 0.25rem`, 48% `--border`.
- Window controls (`.mari-window-control` + variants):
  - Default `1.875rem × 1.875rem`, transparent button, color driven by `--mari-control-fg` (minimize mixes `--y2k-yellow` 82%, maximize mixes `--y2k-mint` 76%, close mixes `--y2k-pink` 82% with `--foreground`).
  - Hover: glow drop-shadow + `translateY(-1px) rotate(-8deg) scale(1.16)` (maximize rotates `+8deg`); active: `scale(0.96)`; close hover runs `@keyframes mari-control-wiggle` (420ms, tilting `-7deg` → `+8deg` → `-4deg` → `-7deg`).
  - macOS traffic-light variant `.mari-window-control-mac`: `1rem × 1rem`, matching `--mari-control-fg` mixes, `svg` opacity `0.85` (and `0.8` on hover/focus-visible), saturate/brightness boost on hover.
- Title brand:
  - `.mari-title-brand`: inline-flex, `max-width: min(20rem, 46vw)`, gap `0.28rem`, `padding-left: 0.15rem`, `position: relative; z-index: 1`.
  - `.mari-title-icon`: `0.8rem × 0.8rem`, `border-radius: 0.18rem`, subtle primary glow; enlarges to `1.125rem × 1.125rem` inside `.mari-title-brand-compact` or `.mari-title-home-button`.
  - `.mari-title-word`: `0.72rem`, weight `800`, `line-height: 1`, `letter-spacing: 0.04em`, `text-transform: lowercase`, subtle text-shadow. `.mari-title-word-marinara` tints with `--y2k-pink` (86%); `.mari-title-word-engine` tints with `--y2k-blue` (82%).

### 4.4 Markdown & Chat Message Content

- Semantic emphasis restoration for Tailwind v4 preflight: `em, i { font-style: italic; }` and `b, strong { font-weight: bolder; }`.
- `.mari-message-content`: `color: var(--foreground)`.
- `.mari-message-content svg style`: `display: none` (prevents raw CSS text showing inside inline SVGs).
- `.mari-message-content img`: `max-width: 100%; border-radius: 0.5rem; margin: 0.25rem 0;` and `max-width: 28rem` at `min-width: 640px`.
- Headings `h1.mari-md-heading` through `h6.mari-md-heading` inside `.mari-message-content`: bold (`700`), `line-height: 1.3`, `margin: 0.25em 0`; font sizes `1.5rem`, `1.25rem`, `1.125rem`, `1rem`, `0.875rem`, `0.8125rem` (with `h6` in `var(--muted-foreground)`).
- `.mari-md-inline-code`: monospace (`"Consolas", "Monaco", "Courier New", monospace`), `0.85em`, translucent background `rgba(255,255,255,0.06)`, border `rgba(255,255,255,0.1)`, `4px` radius, `0.1em 0.35em` padding, `#e8e6e3`, `word-break: break-word`.
- `.mari-md-strikethrough`: `text-decoration: line-through; opacity: 0.7;`.
- `.mari-md-codeblock`: relative container, monospace, `0.85em`, `line-height: 1.45`, `rgba(0,0,0,0.4)` background, subtle white border, `8px` radius, `0.75em 1em` padding, `0.5em 0` margin, horizontal scroll, `white-space: pre`, `#d4d4d4`. Nested `code` resets bg/border/padding/size/color. `.mari-md-codeblock-lang` sits top-right (`0.7em`, `rgba(255,255,255,0.3)`, `pointer-events: none`, lowercase).
- `.mari-md-blockquote`: `1px solid var(--border)`, `0.5rem` radius, `0.5em 0.75em` padding, `0.35em 0` margin, background `color-mix(in srgb, var(--card) 94%, var(--accent))`, `color: var(--muted-foreground)`, italic.
- `.mari-md-ul` (`disc`, nested `circle`) and `.mari-md-ol` (`decimal`): `padding-left: 1.5em; margin: 0.35em 0;` (nested margin `0.1em 0`), `li` margin `0.15em 0`.
- `.mari-md-table-wrapper`: `overflow-x: auto; margin: 0.5em 0;`. `.mari-md-table`: `border-collapse: collapse; font-size: 0.9em; width: auto; min-width: 200px;`. Cells bordered `rgba(255,255,255,0.1)`, padded `0.4em 0.75em`, left-aligned; `th` shaded `rgba(255,255,255,0.06)`, weight `600`, `#e8e6e3`; striped even `tbody tr` (`0.02`) and hover (`0.04`).
- `.mari-md-highlight`: yellow tint `rgba(250, 204, 21, 0.15)`, `#facc15` ink, `2px` radius, `0 0.1em` padding.
- `.mari-md-task-list`: `list-style: none; padding-left: 0.25em; margin: 0.35em 0;`. `li.mari-md-task-item`: flex row, `align-items: baseline; gap: 0.4em; list-style-type: none;`. `.mari-md-checkbox`: `0.9em × 0.9em`, `accent-color: rgb(139, 92, 246)`, `flex-shrink: 0`, `margin: 0`, `cursor: default`, `vertical-align: middle`.

### 4.5 Custom Cursors, Scrollbars & Hit Slop

- Custom cursors:
  - `a, button, input[type="color"]`: `cursor: var(--cursor-pink), auto`.
  - Utility classes `.cursor-pointer`, `.cursor-grab`, `.cursor-help`, `.cursor-default`, `.cursor-text`, `.cursor-move`, `.cursor-crosshair`, `.cursor-wait`, `.cursor-progress`, `label[class*="cursor-pointer"]`, `summary[class*="cursor-pointer"]`, `[class*="cursor-pointer"]`, and `.active\:cursor-grabbing:active`: `cursor: var(--cursor-pink), auto !important`.
  - `.cursor-not-allowed`, `.cursor-not-allowed *`, `.disabled\:cursor-not-allowed:disabled`, `.disabled\:cursor-not-allowed:disabled *`: `cursor: not-allowed !important` (descendant cascade prevents universal `*` cursor rule from overriding child icons/spans).
- Global scrollbars:
  - `*`: `scrollbar-width: thin; scrollbar-color: var(--y2k-pink) transparent;`.
  - `::-webkit-scrollbar`: `width: 0.625rem`.
  - `::-webkit-scrollbar-track`: `background: var(--scrollbar-track)`.
  - `::-webkit-scrollbar-thumb`: vertical gradient `--y2k-pink` → `--y2k-purple`, `border: 2px solid var(--scrollbar-border)`, `border-radius: 0.5rem`; on hover, gradient `--primary` → `--secondary-foreground`.
- `.mari-tracker-panel-scroll`:
  - `scrollbar-gutter: stable`, subtle primary-tinted `scrollbar-color` (42% primary).
  - WebKit scrollbar `0.5rem` wide, transparent track, pill thumb (`999px`) with `0.1875rem solid transparent` border + `background-clip: padding-box`, 44% primary tint increasing to 68% on hover.
- `.hit-slop`: `position: relative` with `::before` (`content: ""; position: absolute; inset: -0.375rem;`) expanding pointer/touch target without shifting layout.

---

## 5. `src/styles/themes/sillytavern.css`

Implements the flat classic SillyTavern visual theme activated by `data-visual-theme="sillytavern"` on `:root`. Must define the complete 65-variable visual theme contract (Core UI 25, Glow 2, Glass 5, Glow effects 5, Scrollbar 2, Cursor 1, Y2K 7, Pastel 8, RGB 8, Font/Layout 2) so any other theme can mirror it.

### 5.1 Dark Mode Tokens (`[data-visual-theme="sillytavern"], [data-visual-theme="sillytavern"][data-theme="dark"]`)

- Core UI:
  - `--background: #0b0b0f`, `--foreground: #cccccc`
  - `--card: rgba(21, 21, 29, 0.92)`, `--card-foreground: #cccccc`
  - `--popover: rgba(21, 21, 29, 0.95)`, `--popover-foreground: #cccccc`
  - `--primary: #4a72b0`, `--primary-foreground: #ffffff`
  - `--secondary: #16161e`, `--secondary-foreground: #c0bfcf`
  - `--muted: #1c1c28`, `--muted-foreground: #8888a0`
  - `--accent: #1e1e2e`, `--accent-foreground: #cccccc`
  - `--destructive: #c44040`, `--destructive-foreground: #ffffff`
  - `--border: rgba(255, 255, 255, 0.08)`, `--input: rgba(255, 255, 255, 0.08)`, `--ring: #4a72b0`, `--radius: 0.5rem`
  - `--sidebar: #0e0e14`, `--sidebar-foreground: #c0bfcf`, `--sidebar-border: rgba(255, 255, 255, 0.06)`, `--sidebar-accent: rgba(74, 114, 176, 0.12)`, `--sidebar-accent-foreground: #5d8fd4`
- Glow: `--glow-primary: rgba(74, 114, 176, 0.08)`, `--glow-accent: rgba(74, 114, 176, 0.05)`
- Y2K palette mapped to muted ST hues:
  - `--y2k-pink: #5d8fd4`, `--y2k-purple: #7a7aaa`, `--y2k-blue: #5d8fd4`, `--y2k-mint: #55a87a`, `--y2k-peach: #c49a6c`, `--y2k-lavender: #9090b8`, `--y2k-yellow: #c4b060`
- Pastel palette:
  - `--pastel-rose: #9090b8`, `--pastel-lilac: #7a7aaa`, `--pastel-sky: #5d8fd4`, `--pastel-mint: #55a87a`, `--pastel-coral: #c07070`, `--pastel-peach: #c49a6c`, `--pastel-lavender: #9090b8`, `--pastel-periwinkle: #7a7aaa`
- RGB palette:
  - `--rgb-red: #c44040`, `--rgb-orange: #c49a6c`, `--rgb-yellow: #c4b060`, `--rgb-green: #55a87a`, `--rgb-cyan: #50a0b0`, `--rgb-blue: #5d8fd4`, `--rgb-indigo: #7a7aaa`, `--rgb-violet: #9070a0`
- Glass tokens (present for contract completeness):
  - `--glass-bg`: 135deg `rgba(74, 114, 176, 0.04)` → `rgba(90, 90, 140, 0.04)` → `rgba(80, 160, 176, 0.04)`
  - `--glass-border: rgba(255, 255, 255, 0.06)`
  - `--glass-strong-bg`: same stops at `0.08` alpha
  - `--glass-strong-border: rgba(255, 255, 255, 0.1)`
  - `--glass-strong-shadow: 0 4px 16px rgba(0, 0, 0, 0.3), inset 0 1px rgba(255, 255, 255, 0.06)`
- Glow effect colors:
  - `--glow-color-1: rgba(74, 114, 176, 0.15)`, `--glow-color-2: rgba(90, 90, 140, 0.1)`, `--glow-color-3: rgba(80, 160, 176, 0.05)`
  - `--glow-sm-1: rgba(74, 114, 176, 0.1)`, `--glow-sm-2: rgba(90, 90, 140, 0.05)`
- Scrollbar & cursor:
  - `--scrollbar-track: rgba(255, 255, 255, 0.04)`, `--scrollbar-border: rgba(0, 0, 0, 0.4)`, `--cursor-pink: none`
- Font/Layout:
  - `--font-y2k`: `"Straight Quotes", var(--font-user, "Noto Sans"), -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
  - `--app-font-size: 0.875rem`

### 5.2 Light Mode Tokens (`[data-visual-theme="sillytavern"][data-theme="light"]`)

- Core UI:
  - `--background: #e8e8ec`, `--foreground: #1a1a24`
  - `--card: rgba(255, 255, 255, 0.88)`, `--card-foreground: #1a1a24`
  - `--popover: rgba(255, 255, 255, 0.92)`, `--popover-foreground: #1a1a24`
  - `--primary: #3a609a`, `--primary-foreground: #ffffff`
  - `--secondary: #d8d8e0`, `--secondary-foreground: #2a2a3e`
  - `--muted: #d0d0da`, `--muted-foreground: #606078`
  - `--accent: #d4d4de`, `--accent-foreground: #1a1a24`
  - `--destructive: #b03030`, `--destructive-foreground: #ffffff`
  - `--border: rgba(0, 0, 0, 0.1)`, `--input: rgba(0, 0, 0, 0.1)`, `--ring: #3a609a`
  - `--sidebar: #dddde4`, `--sidebar-foreground: #2a2a3e`, `--sidebar-border: rgba(0, 0, 0, 0.08)`, `--sidebar-accent: rgba(58, 96, 154, 0.1)`, `--sidebar-accent-foreground: #3a609a`
  - `--glow-primary: rgba(58, 96, 154, 0.06)`, `--glow-accent: rgba(58, 96, 154, 0.04)`
- Y2K palette light overrides:
  - `--y2k-pink: #3a609a`, `--y2k-purple: #5a5a80`, `--y2k-blue: #3a609a`, `--y2k-mint: #2a7a50`, `--y2k-peach: #a07a4a`, `--y2k-lavender: #606088`, `--y2k-yellow: #9a8a30`
- Glass, glow, scrollbar, cursor, font-size:
  - `--glass-bg` (`0.04`), `--glass-border: rgba(0, 0, 0, 0.06)`, `--glass-strong-bg` (`0.08`), `--glass-strong-border: rgba(0, 0, 0, 0.08)`, `--glass-strong-shadow: 0 4px 16px rgba(0, 0, 0, 0.06), inset 0 1px rgba(255, 255, 255, 0.3)`
  - `--glow-color-1: rgba(58, 96, 154, 0.12)`, `--glow-color-2: rgba(90, 90, 128, 0.08)`, `--glow-color-3: rgba(80, 160, 176, 0.04)`, `--glow-sm-1: rgba(58, 96, 154, 0.08)`, `--glow-sm-2: rgba(90, 90, 128, 0.04)`
  - `--scrollbar-track: rgba(0, 0, 0, 0.06)`, `--scrollbar-border: rgba(0, 0, 0, 0.08)`, `--cursor-pink: none`, `--app-font-size: 0.875rem`.

### 5.3 SillyTavern Component Overrides (all scoped under `[data-visual-theme="sillytavern"]`)

- **Native cursors restored**:
  - Reset `cursor: unset !important` on `*`, `a`, `button`, `input`, `select`, `textarea`, `.cursor-pointer`, `.cursor-grab`, `.cursor-help`, `.cursor-default`, `.cursor-text`, `.cursor-move`, `.cursor-not-allowed`, `input[type="color"]`.
  - Set `cursor: pointer !important` on `a`, `button`, `.cursor-pointer`, `.cursor-grab`, `label[class*="cursor-pointer"]`, `input[type="color"]`.
  - Set `cursor: not-allowed !important` on `.cursor-not-allowed`, `.cursor-not-allowed *`, `.disabled\:cursor-not-allowed:disabled`, `.disabled\:cursor-not-allowed:disabled *`.
  - Set `cursor: grab !important` on `.cursor-grab`, `cursor: grabbing !important` on `.active\:cursor-grabbing:active`, `cursor: help !important` on `.cursor-help`.
- **Disable decorative Y2K effects**:
  - `.glow-primary`, `.glow-sm`: `box-shadow: none`.
  - `.bunny-glow`, `.pulse-glow`, `.animate-pulse-ring`: `animation: none; box-shadow: none;`.
  - `.gradient-border::before`, `.btn-glow::after`: `display: none`.
  - `.retro-scanlines::after`, `.btn-scanlines::after`, `.noise-bg::before`, `.y2k-star`, `.y2k-star-md`, `.y2k-star-lg`: `display: none !important`.
  - `.retro-glow-text`: `color: var(--primary); text-shadow: none;`.
  - `.card-3d-tilt:hover`: `transform: none`.
  - `.pastel-gradient`: `background: var(--primary); animation: none;`.
- **Simple flat scrollbars**:
  - `*`: `scrollbar-color: rgba(255, 255, 255, 0.12) transparent`.
  - `::-webkit-scrollbar`: `width: 0.5rem`; track `transparent`; thumb `rgba(255, 255, 255, 0.12)`, borderless, `0.25rem` radius, hover `rgba(255, 255, 255, 0.2)`.
- **Flat surfaces, cards, dividers, badges, OS windows**:
  - `.glass` & `.glass-strong`: `backdrop-filter: none; background: var(--card); border: 1px solid var(--border);` (`.glass-strong` adds `box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25)`).
  - `.retro-divider`: `background: var(--border); animation: none; mask-image: none;`.
  - `.retro-badge`: `background: var(--primary); border-color: var(--primary); color: var(--primary-foreground);`.
  - `.retro-card`: flat card with `backdrop-filter: none`, `animation: none`, `0 2px 8px rgba(0, 0, 0, 0.2)`; hover removes transform and deepens shadow to `0 3px 12px rgba(0, 0, 0, 0.3)`.
  - `.os-window`: flat card (`border-radius: 0.5rem`, `0 2px 8px rgba(0, 0, 0, 0.2)`), hover removes transform (`0 3px 12px rgba(0, 0, 0, 0.3)`). `.os-title-bar` uses `border-bottom-color: var(--border)`. `.os-window-btn` traffic colors: `.close` `#c44040`, `.minimize` `#b09430`, `.maximize` `#409040`, hover `box-shadow: none`.
  - `.os-button-pastel`: `background: var(--primary); color: var(--primary-foreground); box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);` (hover `0 2px 6px rgba(0, 0, 0, 0.3)`).
- **Chat bubbles, RPG mode, function-call cards & shimmer**:
  - `.glimmer-avatar-ring`: `background: var(--border); box-shadow: none;` (hover `box-shadow: none; transform: none;`).
  - `.glimmer-name-gradient` & `.rpg-char-name`: remove gradient text clip, render in `var(--primary)` (`-webkit-text-fill-color: var(--primary)`).
  - `.glimmer-bubble-char`: `var(--card)` bg, `1px solid var(--border)`, `0 1px 3px rgba(0, 0, 0, 0.15)`.
  - `.glimmer-bubble-user`: `var(--primary)` bg, `var(--primary-foreground)` text, `1px solid var(--primary)`, `0 1px 3px rgba(0, 0, 0, 0.15)`.
  - `.glimmer-streaming`: `box-shadow: 0 0 0 2px rgba(74, 114, 176, 0.3)` animated by `@keyframes st-stream-pulse` (2s ease-in-out infinite pulsing between 2px/0.3 and 3px/0.5). `.rpg-streaming` also uses `animation-name: st-stream-pulse`.
  - `.texting-bubble-user`: `var(--primary)` bg, `var(--primary-foreground)` text, subtle shadow. `.texting-bubble-other`: `var(--card)` bg, `var(--border)` border, subtle shadow.
  - `.rpg-chat-area`: `background: var(--background)`. `.rpg-avatar-glow::after` and `.rpg-avatar-panel::after`: `display: none`.
  - `.fn-call-card`: `background: rgba(74, 114, 176, 0.06); border-color: rgba(74, 114, 176, 0.2);`, `.fn-name`: `color: var(--primary)`.
  - `.shimmer`: 90deg neutral dark grey shimmer (`#16161e` → `#1e1e2e` → `#16161e`, `background-size: 200% 100%`).
- **Light-mode SillyTavern component overrides (`[data-visual-theme="sillytavern"][data-theme="light"]`)**:
  - `.glass` & `.glass-strong`: `var(--card)` + `1px solid var(--border)` (`.glass-strong` shadow `0 2px 8px rgba(0, 0, 0, 0.08)`).
  - Scrollbar track `transparent`, thumb `rgba(0, 0, 0, 0.12)` (hover `0.2`), border `transparent`.
  - `.shimmer`: light grey 90deg gradient (`#d8d8e0` → `#e0e0e8` → `#d8d8e0`, `background-size: 200% 100%`).
