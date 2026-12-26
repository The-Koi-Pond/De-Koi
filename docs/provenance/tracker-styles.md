# Tracker Stylesheets: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the 6 CSS stylesheets used by the Roleplay/Tracker sidebar (`src/features/runtime/tracker/`). It is the only input the builder uses. It describes visual contracts, class names, CSS custom property inputs, layout geometry, responsive container queries, and interactive states — never copy CSS from the old files.

## Rules for the builder

Build strictly from this spec and the existing TSX components in `src/features/runtime/tracker/components/` (which show how the class names are mounted in the DOM). Do **not** open, search, or inspect the git history of:

- `src/features/runtime/tracker/components/TrackerProfileChrome.css`
- `src/features/runtime/tracker/components/TrackerProfileFields.css`
- `src/features/runtime/tracker/components/TrackerProfileStats.css`
- `src/features/runtime/tracker/components/TrackerSidebarHeader.css`
- `src/features/runtime/tracker/components/CharacterThoughtBubble.css`
- `src/features/runtime/tracker/components/quest-tracker/QuestRow.css`

Place the rebuilt stylesheets under `src/features/runtime/tracker/styles/`:

- `src/features/runtime/tracker/styles/profile-chrome.css`
- `src/features/runtime/tracker/styles/profile-fields.css`
- `src/features/runtime/tracker/styles/profile-stats.css`
- `src/features/runtime/tracker/styles/sidebar-header.css`
- `src/features/runtime/tracker/styles/thought-bubble.css`
- `src/features/runtime/tracker/styles/quest-row.css`

Delete the 6 legacy CSS files in the same change and update the 7 import lines:

- `src/features/runtime/tracker/components/tracker-data-sidebar.controls.tsx` → `../styles/profile-chrome.css`
- `src/features/runtime/tracker/components/CharacterTrackerField.tsx` → `../styles/profile-fields.css`
- `src/features/runtime/tracker/components/FeaturedCharacterFields.tsx` → `../styles/profile-fields.css`
- `src/features/runtime/tracker/components/tracker-data-sidebar.stats.tsx` → `../styles/profile-stats.css`
- `src/features/runtime/tracker/components/TrackerSidebarHeader.tsx` → `../styles/sidebar-header.css`
- `src/features/runtime/tracker/components/CharacterThoughtBubble.styles.ts` → `../styles/thought-bubble.css`
- `src/features/runtime/tracker/components/quest-tracker/QuestRow.tsx` → `../../styles/quest-row.css`

Verify `node scripts/code-provenance.mjs --fast src/features/runtime/tracker/styles` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `691f095c8c` (`--fast`):

| File                                                                 | Not owned | Of lines |
| -------------------------------------------------------------------- | --------: | -------: |
| `src/features/runtime/tracker/components/TrackerProfileChrome.css`   |     1,073 |    1,123 |
| `src/features/runtime/tracker/components/TrackerProfileFields.css`   |       198 |      206 |
| `src/features/runtime/tracker/components/quest-tracker/QuestRow.css` |       186 |      228 |
| `src/features/runtime/tracker/components/TrackerProfileStats.css`    |       153 |      153 |
| `src/features/runtime/tracker/components/CharacterThoughtBubble.css` |       132 |      135 |
| `src/features/runtime/tracker/components/TrackerSidebarHeader.css`   |       117 |      117 |

## Shared Design Tokens (CSS Custom Properties)

App theme variables: `--background`, `--foreground`, `--card`, `--border`, `--primary`, `--muted-foreground`, `--accent`, `--destructive`.

Tracker profile variables (set inline by `tracker-character-profile-style.ts`):

- Surface & materials: `--tracker-profile-material`, `--tracker-profile-material-blend`, `--tracker-profile-field-material`, `--tracker-profile-field-material-blend`, `--tracker-profile-panel-material`, `--tracker-profile-panel-material-blend`, `--tracker-profile-surface`, `--tracker-profile-surface-blend`, `--tracker-profile-surface-layer`, `--tracker-profile-surface-solid`, `--tracker-profile-display-layer`, `--tracker-profile-display-solid`, `--tracker-profile-display-wash-local-opacity`, `--tracker-profile-tint-opacity`
- Rules, borders, glows & accents: `--tracker-profile-rule`, `--tracker-profile-dialogue-border`, `--tracker-profile-dialogue-glow`, `--tracker-profile-accent-solid`, `--tracker-profile-accent-layer`, `--tracker-profile-accent-wash-opacity`, `--tracker-profile-accent-highlight-opacity`
- Nameplate & text: `--tracker-profile-nameplate`, `--tracker-profile-nameplate-rule`, `--tracker-profile-nameplate-glow`, `--tracker-profile-nameplate-text`, `--tracker-profile-text`, `--tracker-profile-muted-text`, `--tracker-profile-number-text`, `--tracker-profile-icon`
- Portrait backdrop: `--tracker-profile-portrait-base`, `--tracker-profile-portrait-light`, `--tracker-profile-portrait-light-opacity`, `--tracker-profile-portrait-veil`, `--tracker-profile-portrait-rim`, `--tracker-profile-portrait-rim-opacity`, `--tracker-profile-portrait-media-blur`, `--tracker-profile-portrait-media-saturate`, `--tracker-profile-portrait-media-opacity`, `--tracker-profile-portrait-side-mask-opacity`, `--tracker-profile-portrait-bottom-glow-opacity`, `--tracker-profile-portrait-bottom-rule-opacity`
- Stat tracks: `--tracker-profile-stat-track`, `--tracker-profile-stat-track-blend`, `--tracker-profile-stat-track-ring`, `--tracker-profile-stat-track-shadow`, `--tracker-profile-stat-fill-highlight`, `--tracker-profile-stat-fill-glow`

All color blending uses `color-mix(in srgb, ...)`. Decorative overlays must have `pointer-events: none`.

---

## 1. `styles/profile-chrome.css`

Covers card frames, surfaces, edge highlights, portrait stage/backdrop, featured nameplate, and compact character cards.

### Card frames, surfaces & overlays

- `.tracker-profile-card-frame`, `.tracker-profile-card-surface`: relative, isolated, `min-width: 0`, `overflow: hidden`, `0.375rem` radius, `1px` border tinted with `--tracker-profile-rule`, background from `--tracker-profile-material` / `--tracker-profile-material-blend`, subtle outer dialogue glow + inner top/bottom bevel shadow, 200ms color/border transition.
- `.tracker-profile-body-tone-overlay`: absolute full-bleed decorative wash (vertical accent top to dark bottom), opacity `--tracker-profile-accent-wash-opacity` (default 1).
- `.tracker-profile-body-bottom-rule`: 1px bottom rule in `--tracker-profile-rule`.
- `.tracker-profile-surface-texture`: subtle soft-light diagonal/horizontal micro-hatch masked off at bottom.
- `.tracker-profile-surface-top-rule`: 1px horizontal top rule inset `1rem` on each side fading at edges.
- `.tracker-profile-field-tile`: relative isolated 2-column grid (`1rem minmax(0, 1fr)`), centered items, `0.25rem` gap and padding, `3px` radius, `--tracker-profile-field-material` background, subtle border that brightens on `:hover`.
- `.tracker-profile-material-panel`: isolated, `overflow: hidden`, `--tracker-profile-panel-material` background, `::before` subtle masked 1px top highlight rule.
- `.tracker-profile-status-strip`: relative flex row (`gap: 0.375rem`, `align-items: flex-start`), `5px` radius, field material background, `0.6875rem` text / `0.875rem` line-height, `::before` masked 1px top highlight.
- `.tracker-profile-empty-surface`: dashed border, `5px` radius, field material background, centered muted `0.6875rem` text, `::before` subtle diagonal hatch.
- `.tracker-profile-display-wash`, `.tracker-profile-display-wash-layer`: full-bleed `inherit`-radius soft-light layer using `--tracker-profile-display-layer` and `--tracker-profile-display-wash-local-opacity`.
- `.tracker-profile-edge-highlight` and modifier `.tracker-profile-edge-highlight--strong`: full-bleed decorative edge chrome with children `.tracker-profile-edge-highlight-ring` (inset ring + dialogue glow), `.tracker-profile-edge-highlight-glint` (2px masked top accent bar), `.tracker-profile-edge-highlight-side` + `--left` / `--right` (1px vertical accent edges inset `1rem` top/bottom), and `.tracker-profile-edge-highlight-bottom` (1px masked bottom accent bar).

### Portrait backdrop & stage

- `.tracker-portrait-backdrop`: full-bleed decorative container holding `.tracker-portrait-backdrop-base` (`--tracker-profile-portrait-base`), `.tracker-portrait-backdrop-box-layer` (`--tracker-profile-surface-layer` at `--tracker-profile-tint-opacity`), `.tracker-portrait-backdrop-media` (oversized `-10%` inset blurred/saturated radial-masked ambient image), `.tracker-portrait-backdrop-light`, `.tracker-portrait-backdrop-veil`, `.tracker-portrait-backdrop-side-mask` + `-left` / `-right` (`33.333%` wide side vignettes), `.tracker-portrait-backdrop-bottom-glow`, `.tracker-portrait-backdrop-rim`, and `.tracker-portrait-backdrop-bottom-rule`.
- `.tracker-portrait-stage` with modifiers `--featured` and `--persona`: relative flex container (`align-items: flex-end`, `justify-content: center`, `overflow: hidden`), top/bottom dialogue borders, `--tracker-profile-surface` background, inner bottom vignette shadow.
- Children: `.tracker-portrait-stage-inner-glow`, `.tracker-portrait-tone-overlay`, `.tracker-portrait-media-drag-surface` (`touch-action: none`, full-size centered flex), `.tracker-portrait-media-offset` (`will-change: transform`), `.tracker-portrait-sprite-image` (`object-fit: contain`, drop shadow), `.tracker-portrait-art-image` (`position: absolute; inset: 0; object-fit: cover`).
- Empty portrait state: `.tracker-portrait-empty`, `.tracker-portrait-empty-floor` (1px bottom line), `.tracker-portrait-empty-avatar` (`3rem` circle with border, glow, centered icon/initial), `.tracker-portrait-empty-initial` (`1.5rem` semibold), `.tracker-portrait-upload-badge` (`1.25rem` circular corner badge).
- Interactive portrait controls:
  - `.tracker-portrait-view-controls` (bottom-left vertical stack, blurred dark pill, hidden with `opacity: 0; pointer-events: none` until `.tracker-portrait-stage:hover` or `:focus-within`), `.tracker-portrait-view-button` (`1.25rem` square icon buttons with hover, focus-visible ring, active scale 0.9).
  - `.tracker-portrait-edge-overlay`, `.tracker-portrait-top-gleam` (`--left` / `--right`), `.tracker-portrait-bottom-highlight` (`--left` / `--right`), `.tracker-portrait-side-fade`.
  - `.tracker-portrait-upload-hit-target` (full-size clickable overlay with focus-visible ring), `.tracker-portrait-upload-button` (`1.5rem` bottom-right blurred button, revealed on stage hover/focus-within or button focus-visible).
  - `@media (pointer: coarse)`: `.tracker-portrait-view-controls` and `.tracker-portrait-upload-button` are always visible and interactive (`opacity: 1; pointer-events: auto`).

### Featured character nameplate

- `.tracker-profile-nameplate`: relative isolated full-width grid header (`grid-column: 1 / -1`, `height: 1.25rem`, `0.5625rem` top radius, `--tracker-profile-nameplate` background, subtle glow + bottom rule).
- Decorative children: `.tracker-profile-nameplate-top-aura`, `.tracker-profile-nameplate-top-glint`, `.tracker-profile-nameplate-join`, `.tracker-profile-nameplate-clasp` (modifiers `--control-left`, `--control-right`, `--ornament-left`, `--ornament-right`, `--control`, `--ornament`) containing rotated diamond `.tracker-profile-nameplate-clasp-diamond`, `.tracker-profile-nameplate-clasp-center`, `.tracker-profile-nameplate-clasp-top-stroke`, `.tracker-profile-nameplate-clasp-bottom-stroke`.
- Name framing: `.tracker-profile-nameplate-name-accent` (`--open` and `--reserved` 3-column grid flanking the title), `.tracker-profile-nameplate-name-accent-bar`, `.tracker-profile-nameplate-name-halo`.
- Control slots & washes: `.tracker-profile-nameplate-primary-slot`, `.tracker-profile-nameplate-primary-wash` (`--left`/`--right`), `.tracker-profile-nameplate-secondary-wash` (`--left`/`--right`), `.tracker-profile-nameplate-secondary-controls` (0.65 opacity → 1 on hover/focus-within).
- Name text/edit: `.tracker-profile-nameplate-edit`, `.tracker-profile-nameplate-preview` (`0.75rem` bold `--tracker-profile-nameplate-text`, `1.25rem` line-height, subtle text-shadow; `@container (min-width: 340px)` bumps to `0.8125rem`; `@container (min-width: 380px)` centers `.tracker-profile-nameplate-edit`).
- Buttons: `.tracker-profile-nameplate-icon-button` (`1rem` circle, `--active` primary highlight, hover/focus-visible/active) and `.tracker-profile-nameplate-header-button` (`1rem` rounded square, subtle muted → primary on hover/focus-visible).

### Compact character card

- `.tracker-compact-character-card`: relative isolated `container-type: inline-size`, `height: 100%`, `0.375rem` radius, `0.125rem` padding, `--tracker-profile-material` background, border highlights on hover.
- Decorative layers: `.tracker-compact-character-tone-overlay`, `.tracker-compact-character-texture`, `.tracker-compact-character-body-material` (starts at `top: 1.35rem`), `.tracker-compact-character-avatar-corner-shade`, `.tracker-compact-character-header-void-texture`, `.tracker-compact-character-header-filler`.
- Controls: `.tracker-compact-character-remove-button` (destructive tint on hover, focus-visible ring, active scale 0.9), `.tracker-compact-character-feature-button` (top-left `1.35rem` corner button).
- Compact nameplate: `.tracker-compact-character-nameplate` (`1.35rem` tall, negative `0.125rem` side/top margin, left padding `clamp(4.05rem, 43cqw, 4.85rem)` to clear avatar socket), `.tracker-compact-character-nameplate-gleam`, `.tracker-compact-character-name-edit`, `.tracker-compact-character-name-preview`.
- Avatar socket: `.tracker-compact-character-avatar-socket` with `--regular` (`clamp(3.06rem, 35cqw, 3.75rem)`) and `--dense` (`clamp(2.36rem, 29cqw, 3rem)`) circular sockets at `top: 0.7rem; left: 0.32rem`.
- Sections: `.tracker-compact-character-stat-block` (top divider), `.tracker-compact-character-custom-field-list` (`0.5625rem` grid, `0.625rem` at `@container (min-width: 176px)`), `.tracker-compact-character-custom-field-row` (2-column label/value grid widening at `176px`).

---

## 2. `styles/profile-fields.css`

Covers compact and featured character tracker fields and the featured stat shelf.

- Tone classes: `.tracker-compact-field-tone--mood`, `--appearance`, `--outfit`, `--thoughts` (mix `--tracker-profile-icon` and `--tracker-profile-text` at 0.8 opacity).
- Mood emphasis: `.tracker-compact-field-mood-edit` (sets `--foreground`/`--muted-foreground` overrides + italic medium weight), `.tracker-compact-field-mood-static` (italic medium weight).
- `.tracker-compact-character-field`: relative isolated 2-column grid (`0.9375rem minmax(0, 1fr)`, `min-height: 1rem`, `4px` radius, `0.5625rem` text / `0.875rem` line-height, `--tracker-profile-field-material` background, subtle border brightening on hover, `::before` diagonal texture, `::after` subtle angled corner accent).
- Icon badges: `.tracker-compact-character-field__icon` (`0.875rem` circle) and `.tracker-featured-field-icon` (`1rem` circle with modifiers `--mood`, `--appearance`, `--outfit`), each with inner circular tint `::before`, `1px` inset ring brightening on parent hover, and `> svg` above the tint.
- `.tracker-compact-character-field__edit`: full-width inline editor (`0.5625rem`, subtle accent hover background).
- `@container (min-width: 176px)`: bumps `.tracker-compact-character-field` to `min-height: 1.125rem`, `1rem` icon column, `0.625rem` font / `1rem` line-height.
- `.tracker-featured-stat-shelf`: flex column (`max-height: 7.75rem`, `9.25rem` at `@container (min-width: 380px)`), `overflow-x: hidden`, top border + `::before` top highlight rule, `--tracker-profile-material` background.

---

## 3. `styles/profile-stats.css`

Covers stat rows, progress tracks, fills, ghost placeholders, and remove buttons.

- Ghost placeholder card: `.tracker-stat-ghost-card` (`display: none`, revealed as `display: block` at `@container (min-width: 240px)`, `opacity: 0.7`, `pointer-events: none`, field material background, `::before` top highlight), `.tracker-stat-ghost-name`, `.tracker-stat-ghost-number`, `.tracker-stat-ghost-fill`.
- Track variants: `.tracker-stat-track--ghost-instrument`, `.tracker-stat-track--ghost-plain`, `.tracker-stat-track--instrument`, `.tracker-stat-track--plain` (relative, isolated, `flex-shrink: 0`, `overflow: hidden`; instrument tracks are recessed transparent with dialogue-border outline; plain tracks use `--tracker-profile-stat-track` variables).
- `.tracker-stat-row--instrument`: relative isolated rounded (`4px`) field-material card with hover border lift, `::before` top rule, `::after` subtle bottom-right accent rule.
- `.tracker-stat-value-group--instrument`, `.tracker-stat-value-separator`: tabular/tinted number readouts.
- `.tracker-stat-fill` with `--instrument` and `--plain`: full-size `--primary` bar scaling from `transform-origin: left center` with 200ms transform transition and subtle top highlight + glow.
- `.tracker-stat-remove-button`: `1rem` destructive icon button, hover tint, `opacity: 0` when `:disabled`.

---

## 4. `styles/sidebar-header.css`

Covers the sticky top control bar of the tracker sidebar.

- `.tracker-sidebar-header`: `position: sticky; top: 0; z-index: 30`, `height: 1.75rem`, flex space-between, translucent blended card/background with `backdrop-filter: blur(4px)` and bottom shadow.
- `.tracker-sidebar-header__rule`: 1px bottom hairline.
- `.tracker-sidebar-header__control-group` and `--reverse`: flex row (`gap: 0.25rem`).
- Buttons (`1.5rem` square, `0.125rem` radius, `scale(0.9)` on `:active`):
  - `.tracker-sidebar-header__close`: primary-tinted close button.
  - `.tracker-sidebar-header__mode-button` with `--idle`, `--add-active` (primary tint/ring), `--delete-active` (destructive tint/ring).
  - `.tracker-sidebar-header__size-button`: muted → primary on hover.
- Side dock switch: `.tracker-sidebar-header__side-switch` (`2.875rem × 1.5rem` pill, 2-column grid), sliding `.tracker-sidebar-header__side-switch-knob` (`1.25rem` circle, `--left` at `0.125rem`, `--right` at `1.375rem`, 150ms ease-out), `.tracker-sidebar-header__side-icon` and `--active` (primary color).

---

## 5. `styles/thought-bubble.css`

Covers the 3 character thought bubble variants (profile-themed, floating, and inline).

- **Profile variant:** `.tracker-profile-thought-bubble-surface` (blurred 24px gradient surface using profile surface/display/accent variables), `.tracker-profile-thought-bubble-overlay` (decorative radial + vertical sheen), `.tracker-profile-thought-bubble-edit` (foreground/muted-foreground overrides + hover wash), `.tracker-profile-thought-bubble-text`.
- **Floating variant:** `.tracker-floating-thought-dot`, `.tracker-floating-thought-tail-node`, `.tracker-floating-thought-tail-core`, `.tracker-floating-thought-surface` (`container-type: inline-size`, blurred 24px gradient, primary border + glow), `.tracker-floating-thought-overlay`, `.tracker-floating-thought-top-rule`, `.tracker-floating-thought-edit`, `.tracker-floating-thought-text`.
- **Inline variant:** `.tracker-inline-thought-tail-node`, `.tracker-inline-thought-tail-dot`, `.tracker-inline-thought-surface` (lighter translucent blurred surface), `.tracker-inline-thought-overlay`, `.tracker-inline-thought-edit`, `.tracker-inline-thought-text`.

---

## 6. `styles/quest-row.css`

Covers quest rows, completion states, progress bars, and nested objective rows.

- `.tracker-quest-row` (`0.25rem` horizontal margin, subtle bordered translucent card, `0.125rem` radius) and `--completed` (`opacity: 0.75`).
- `.tracker-quest-row__top-rule`: 1px top primary-tinted rule.
- Toggles & status (`1rem` square flex icons): `.tracker-quest-row__toggle`, `.tracker-quest-objective-row__toggle`, `.tracker-quest-row__status`, `.tracker-quest-objective-row__status`, and `--completed` emerald highlight (`rgb(110 231 183)`).
- Titles & text wrapping: `.tracker-quest-row__title-edit` (`--single-line`, `--wrapped`, `--completed` line-through), `.tracker-quest-row__title-static` (`--completed`), `.tracker-quest-row__text--single-line` (ellipsis nowrap), `.tracker-quest-row__text--wrap-2` (2-line clamp), `.tracker-quest-row__text--wrap-3` (3-line clamp).
- `.tracker-quest-row__count`: compact tabular-nums uppercase badge (`0.5625rem`).
- Remove & add buttons: `.tracker-quest-row__remove`, `.tracker-quest-objective-row__remove` (`1rem` destructive button with focus-visible ring and active scale 0.9), `.tracker-quest-row__add-objective` (2-column grid button, muted → primary on hover).
- Progress bar: `.tracker-quest-row__progress`, `.tracker-quest-row__progress-fill` (`transform-origin: left center`, 200ms transition) and `--complete` (emerald fill).
- Objectives list: `.tracker-quest-row__objective-list` (`padding-left: 1rem` grid), `.tracker-quest-row__objective-connector` (`--short` bottom `0.25rem`, `--long` bottom `1rem` vertical 1px tree line), `.tracker-quest-objective-row` (`--single-line`, `--wrapped`), `.tracker-quest-objective-row__toggle--wrapped`, `.tracker-quest-objective-row__edit` (`--single-line`, `--wrapped`, `--completed`), `.tracker-quest-objective-row__text` (`--completed`).
