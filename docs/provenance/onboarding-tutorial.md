# Onboarding Tutorial: Behavior Spec

Status: draft 2026-12-27. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the first-time guided onboarding tour (`OnboardingTutorial` and `ONBOARDING_TUTORIAL_STEPS`) previously implemented in `src/features/shell/onboarding/components/OnboardingTutorial.tsx`. It is the only input the builder uses. It describes the 5 tour steps, spotlight tracking, responsive tooltip placement, focus trapping and shell `inert` management with MutationObserver + resync callback, keyboard navigation, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/shell/onboarding/components/OnboardingTutorial.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/shell/onboarding/components/onboarding-tutorial/` (for example: `index.ts`, `OnboardingTutorial.tsx`, `onboarding-steps.ts`, `onboarding-positioning.ts`, `onboarding-focus-trap.ts`, `TourCardContent.tsx`).

Export ONLY `OnboardingTutorial` and `ONBOARDING_TUTORIAL_STEPS` from `src/features/shell/onboarding/components/onboarding-tutorial/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/shell/onboarding/shell.ts` to export `OnboardingTutorial` from `./components/onboarding-tutorial`
- `src/features/shell/onboarding/components/OnboardingTutorial.copy.spec.ts` to import `ONBOARDING_TUTORIAL_STEPS` from `./onboarding-tutorial`
- `src/features/shell/onboarding/components/OnboardingTutorial.spec.tsx` to import `OnboardingTutorial` from `./onboarding-tutorial`

Verify `node scripts/code-provenance.mjs --fast src/features/shell/onboarding/components/onboarding-tutorial` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `7341133110` (`--fast`):

| File                                                              | Not owned | Of lines |
| ----------------------------------------------------------------- | --------: | -------: |
| `src/features/shell/onboarding/components/OnboardingTutorial.tsx` |       336 |      440 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- `src/shared/stores/ui.store` (`useUIStore`)
- External packages: `react`, `lucide-react` (`ChevronRight`, `ArrowRightLeft`, `X`).

## Public Contract

Export from `src/features/shell/onboarding/components/onboarding-tutorial/index.ts`:

- `OnboardingTutorial({ onShellInertResync }: { onShellInertResync: () => void })`
  - Reads `onboardingTourOpen` from `useUIStore`; returns `null` when `false`.
- `ONBOARDING_TUTORIAL_STEPS` (array of 5 steps):
  1. `target: null`, title `"Welcome to De-Koi!"`, body `"This quick tour only points things out, and you can exit at any time. You can start it again later from Discover."`
  2. `target: "sidebar-toggle"`, `side: "right"`, title `"Chats Sidebar"`, body `"This is where your conversations live. Create a chat, search your history, or return to something recent."`
  3. `target: "panel-buttons"`, `side: "bottom"`, title `"Workspace Navigation"`, body `"Use these labeled menus to open your Library, tools, Connections, Settings, and Discover. You do not need to learn everything now—open a section when your current task calls for it."`
  4. `target: "chat-area"`, `side: "left"`, title `"Main Workspace"`, body `"This is where your current Conversation, Roleplay, Fanfic, Trance, or setup task appears. Home will guide you to the next useful action."`
  5. `target: null`, title `"Ready to Explore"`, body `"Choose an experience on Home and follow the readiness checklist's Finish setup action if De-Koi needs anything first. Open Discover when you want to find another feature.\n\nFor diagnostics, support details, or bug reporting, open Help."`

## Spotlight, Positioning & Sidebar Sync

- **Sidebar sync on step 1:** Entering step 1 calls `setSidebarOpen(true)`; leaving step 1 calls `setSidebarOpen(false)`.
- **Target measurement (`[data-tour="<target>"]`):**
  - Prefer the first matching element with non-zero bounding rect and `display !== "none"` & `visibility !== "hidden"`; fall back to `matches[0]`.
  - Track via `requestAnimationFrame` while a target step is active, updating state only when `{ top, left, width, height }` actually changes; cancel rAF on unmount/step change.
  - Render a pulsing highlight ring (`PAD = 8` px around `targetRect`) when `targetRect` is present.
- **Centered vs positioned card:**
  - Centered (`!currentStep.target || !targetRect`): renders backdrop overlay + centered card (`width = min(380, innerWidth - 32)`).
  - Positioned (`targetRect` present): computes fixed tooltip style clamped to viewport:
    - Mobile (`innerWidth < 640`): centered horizontally, below target (capped at `55%` viewport height), margin `12px`, gap `8px`, width `min(vw - 24, 320)`, `maxHeight` at least `200px`, `overflowY: "auto"`, `overscrollBehavior: "contain"`.
    - Desktop: margin `16px`, gap `16px`, width `min(320, vw - 32)`, flips side if insufficient space on preferred side, clamps `left` and `top` within viewport margins, `overflowY: "auto"`, `overscrollBehavior: "contain"`.

## Dialog Accessibility, Focus Trap & Shell Inert

- Root element: `role="dialog"`, `aria-label="Onboarding tutorial"`, `aria-modal="true"`, `tabIndex={-1}`, `pointer-events-none fixed inset-0 z-[9999]`.
- On mount:
  - Save `document.activeElement` (`previousFocusRef`).
  - Find ancestor `[data-component="AppShell"]` and mark every sibling subtree outside the tutorial root as `inert` (both `inert` attribute and `.inert = true`), snapshotting each element's prior attribute/property state; observe `AppShell` with a `MutationObserver` (`childList: true, subtree: true`) so newly added nodes outside the tutorial are also marked `inert`.
  - On next `requestAnimationFrame`, focus the first focusable element inside the tutorial (or the root).
  - Capture-phase `keydown`: `Escape` closes tutorial (`setOnboardingTourOpen(false)`); `Tab` / `Shift+Tab` wraps focus among visible non-inert focusable controls inside the tutorial.
  - Capture-phase `focusin`: if focus escapes outside the tutorial root, redirect it back to the first focusable control inside the tutorial.
- On unmount:
  - Cancel rAF, remove listeners, disconnect MutationObserver, restore every snapshotted element's prior `inert` attribute/property, call `onShellInertResync()`, and restore focus to `previousFocus` if still connected.

## Card Content & Actions

- Header: step title + Close button (`type="button"`, `aria-label="Close tutorial"`, `title="Close tutorial"`, `X` icon).
- Body: splits on `\n` with `<br />` and renders `**bold**` spans as `<strong>`.
- On steps `step > 0`:
  - Helper note: `"Use Next to move through this tour. You don't need to click the highlighted controls."`
  - Progress dots for steps `1..STEPS.length-1` (active dot wider `w-4 bg-[var(--primary)]`).
- Optional special action button (`actionLabel` + `actionKey`, e.g. `"import"` opens right panel `"settings"`, sets settings tab `"import"`, and jumps to last step).
- Footer buttons (all `type="button"`):
  - `"Exit tutorial"` (closes tour).
  - Primary button: `"Start tour"` on step 0, `"Get Started"` on last step (closes tour), `"Next"` with `ChevronRight` on middle steps.
