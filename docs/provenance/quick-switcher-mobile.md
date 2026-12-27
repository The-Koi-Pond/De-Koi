# QuickSwitcherMobile Behavior Specification

## Provenance Scope

- **Legacy source:** `src/features/modes/shared/chat-ui/components/QuickSwitcherMobile.tsx` (319 not-yet-team-owned lines at `ba282ab3c0`).
- **Target replacement:** Focused modules under `src/features/modes/shared/chat-ui/components/quick-switcher-mobile/`, exporting only `QuickSwitcherMobile` from `src/features/modes/shared/chat-ui/components/quick-switcher-mobile/index.ts`.
- **Callers to update:**
  - `src/features/modes/shared/chat-ui/index.ts` (re-export `./components/quick-switcher-mobile` instead of `./components/QuickSwitcherMobile`).
  - `src/features/modes/shared/chat-ui/components/chat-input/ChatInput.tsx` (import `QuickSwitcherMobile` from `../quick-switcher-mobile`).

## Public Contract

- `QuickSwitcherMobile()` takes no props.
- Reads `activeChatId` from `useChatStore`. When `activeChatId` is null/empty, renders `null`.

## Team-Owned Neighbors to Reuse

- Connections: `isSyntheticConnection`, `useConnections`, `useUpdateConnection` from `src/features/catalog/connections/index`; `filterLanguageGenerationConnections` from `src/shared/lib/connection-filters`.
- Personas: `PersonaAvatarImage`, `usePersonaGroups`, `usePersonaSummaries` from `src/features/catalog/personas/index`.
- Chats & store: `useChat`, `useUpdateChat` from `src/features/catalog/chats/index`; `useChatStore` from `src/shared/stores/chat.store`.
- Utilities & styles: `cn` from `src/shared/lib/utils`; `boolish` from `src/engine/generation/runtime-records`; `CHAT_INPUT_ICON_BUTTON_CLASS`, `CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS`, `CHAT_INPUT_ICON_BUTTON_IDLE_CLASS` from `src/features/modes/shared/chat-ui/components/input-button-styles`.
- Icons (`lucide-react`): `Check`, `ChevronDown`, `ChevronRight`, `ChevronUp`, `CircleUser`, `Folder`, `FolderOpen`, `Link`.

## Data Fetching and Derived State

- Active chat: `useChat(activeChatId)` supplies `activeConnectionId` (`chat.connectionId`) and `activePersonaId` (`chat.personaId`). `isRandom` is true when `activeConnectionId === "random"`.
- Lazy tab queries:
  - `useConnections(open && tab === "connections")`
  - `usePersonaSummaries(open && tab === "personas")`
  - `usePersonaGroups(open && tab === "personas")`
- Connections list:
  - Pass loaded connections through `filterLanguageGenerationConnections` and sort alphabetically by `name` (`localeCompare`).
  - When `isRandom` is true, filter out synthetic connections (`!isSyntheticConnection(conn)`).
- Personas and groups:
  - Copy and sort loaded personas alphabetically by `name`.
  - Resolve each persona group's `personaIds` (when array) against a persona ID map. Include only groups with at least one resolved member, and sort included groups alphabetically by group `name`.
  - Collect `ungrouped` personas as all sorted personas not belonging to any included group.

## Trigger, Positioning, and Dismissal

- **Trigger button:** `<button type="button">` with `title="Quick Switcher"`, `aria-label="Switch connection or persona"`, styled with `CHAT_INPUT_ICON_BUTTON_CLASS` plus active/idle variant based on `open`. Renders `ChevronUp` rotated 180 degrees while open. Clicking toggles `open`.
- **Outside click:** While `open`, attach a `document` `"mousedown"` listener that closes the menu whenever the event target is outside both the menu container and trigger button. Clean up on close/unmount.
- **Popover positioning:** While `open`, compute fixed coordinates anchored above the nearest `.rounded-2xl` ancestor of the trigger button (falling back to `{ left: 8, width: 300 }` relative to the button's bounding rect if no `.rounded-2xl` ancestor exists):
  - `top = Math.max(8, anchorTop - menuHeight - gap)` (`gap = 4` for input box, `8` for fallback; default `menuHeight = 400` if unmeasured).
  - Recompute on `open`, `tab`, and `expandedGroups` changes via `requestAnimationFrame` plus a 50ms `setTimeout` fallback, cancelling both on cleanup.
  - Render the popover with `visibility: "hidden"` until coordinates are measured, then apply `left`, `top`, and `width`.

## Tabbed Menu Behavior

The fixed popover (`z-[9999]`, `max-h-[400px]`, rounded card with border and shadow) renders a 2-column tab header:

- `"Connections"` (`Link` icon)
- `"Personas"` (`CircleUser` icon)

### Connections Tab

1. **Random pool toggle button:** Label `"🎲 Random"` (plus `"active"` indicator and amber styling when `isRandom` is true). Tooltip `"Random pool active — click to disable"` vs `"Use random connection from pool"`. Clicking calls `updateChat.mutate({ id: activeChatId, connectionId: isRandom ? null : "random" })` without closing the menu.
2. **Divider**, followed by visible connection rows:
   - **When `isRandom` is true:** Each row toggles pool membership by calling `updateConnection.mutate({ id: conn.id, useForRandom: !inPool })` (where `inPool = boolish(conn.useForRandom)`), keeping the menu open. Displays a checkbox square with amber fill and `Check` icon when in pool, and tooltip `"In random pool — click to remove"` vs `"Click to add to random pool"`.
   - **When `isRandom` is false:** Each row switches the active connection via `updateChat.mutate({ id: activeChatId, connectionId: conn.id })` and closes the menu. Displays `"✓"` and semibold styling on the active connection.
3. **Empty state:** When no visible connections exist, show `"No connections found."`.

### Personas Tab

1. **"None" option:** Circular `"?"` avatar, title `"None"`, subtitle `"No persona selected"`, and `"✓"` when `!activePersonaId`. Clicking calls `updateChat.mutate({ id: activeChatId, personaId: null })` and closes the menu.
2. **Divider**, followed by:
   - **Persona groups:** Each group renders a collapsible button toggling its `id` in `expandedGroups`. Displays the first member's `PersonaAvatarImage` (or uppercase first letter fallback), `FolderOpen`/`Folder` icon, `"{group.name} ({group.members.length})"`, subtitle `"{count} persona"` / `"{count} personas"`, and `ChevronDown`/`ChevronRight`. When expanded, renders indented member rows inside a left-bordered container.
   - **Ungrouped personas:** Rendered directly below groups.
   - **Persona row:** Shows `PersonaAvatarImage` when `avatarPath` is set (or uppercase first letter fallback), `persona.name || persona.id`, optional `persona.comment` truncated to 60 characters plus `"…"`, and `"✓"` when `persona.id === activePersonaId`. Clicking calls `updateChat.mutate({ id: activeChatId, personaId: persona.id })` and closes the menu.
3. **Empty state:** When `sortedPersonas.length === 0`, show `"No personas found."`.

## Implementation Notes

- Split cleanly into focused files (for example: `index.ts`, `QuickSwitcherMobile.tsx`, `quick-switcher-helpers.ts`, `QuickSwitcherConnectionsTab.tsx`, `QuickSwitcherPersonasTab.tsx`).
- Respect the `0.5625rem` (9px) minimum text size floor (`DESIGN.md`).
- Use `type="button"` on all buttons and stable module-level empty defaults instead of inline `[]`.
- Export only `QuickSwitcherMobile` from `quick-switcher-mobile/index.ts`.
