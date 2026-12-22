# Tracker World and Time: Behavior Spec

Status: draft 2026-12-21. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the tracker world-and-time vertical slice:

1. Per-turn tracker snapshot storage, normalization, selection, rebase copying, commit marking, and agent-result merging (`tracker-snapshots` + `tracker-snapshot-api`).
2. The compact Roleplay HUD world-state button and lazy-loaded editable popover (`CombinedWorldWidget` + `CombinedWorldPanel`).
3. The sidebar world-state dashboard helpers (`getWorldDashboardGridClass`, `getWorldAmbienceStyle`), editable tile shell styles, and the forecast tile (`WorldForecastTile`).

It is the only input the builder uses. It describes behavior, contracts, and edge cases — never copy code from the old implementation.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of the old files:

- `src/engine/generation/tracker-snapshots.ts`
- `src/shared/api/tracker-snapshot-api.ts`
- `src/features/modes/roleplay/components/RoleplayHUDWorldWidget.tsx`
- `src/features/modes/roleplay/components/RoleplayHUDWorldPanel.tsx`
- `src/features/runtime/tracker/components/tracker-world.helpers.ts`
- `src/features/runtime/tracker/components/WorldEditableTile.css`
- `src/features/runtime/tracker/components/WorldForecastTile.tsx`

Delete each replaced file in the same change as its replacement, keeping caller imports working (or updating callers cleanly in the same change). Verify `node scripts/code-provenance.mjs --fast <new files>` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `6d01cea602` (`--fast`):

| File                                                                | Not owned | Of lines |
| ------------------------------------------------------------------- | --------: | -------: |
| `src/engine/generation/tracker-snapshots.ts`                        |       335 |      418 |
| `src/features/modes/roleplay/components/RoleplayHUDWorldWidget.tsx` |       201 |      203 |
| `src/features/runtime/tracker/components/tracker-world.helpers.ts`  |       103 |      112 |
| `src/features/runtime/tracker/components/WorldEditableTile.css`     |        95 |       97 |
| `src/features/modes/roleplay/components/RoleplayHUDWorldPanel.tsx`  |        91 |       91 |
| `src/features/runtime/tracker/components/WorldForecastTile.tsx`     |        61 |      237 |
| `src/shared/api/tracker-snapshot-api.ts`                            |        20 |       26 |

Total: **906 not-owned lines** (excluding the 4 neighbor files that are already 94–97% team-owned).

## Neighbors (team-owned; import and reuse, do not reimplement)

- `src/engine/capabilities/storage.ts` (`StorageGateway`, `TrackerSnapshotSelectionQuery`)
- `src/engine/contracts/types/agent.ts` (`AgentResult`)
- `src/engine/contracts/types/tracker-state.ts` (`TrackerState`, `CharacterStat`, `CustomTrackerField`, `InventoryItem`, `PresentCharacter`)
- `src/engine/generation/generate-route-utils.ts` (`preserveTrackerCharacterUiFields`)
- `src/engine/generation/runtime-records.ts` (`boolish`, `isRecord`, `nowIso`, `parseRecord`, `readNonNegativeInteger`, `readString`)
- `src/engine/generation/world-state-agent-result.ts` (`worldStatePatchFromAgentData`)
- `src/engine/generation/persona-snapshot.ts` (`loadPersonaSnapshotForChat`)
- `src/engine/shared/tracker-state/player-stats.ts` (`applyQuestUpdatesToPlayerStats`, `clonePlayerStats`, `mergeCustomTrackerFieldsFromAgent`, `parseCustomTrackerField`, `parseInventoryItem`, `parseStat`)
- `src/engine/shared/tracker-state/tracker-row-ids.ts` (`normalizeTrackerStateTrackerRows`)
- `src/engine/shared/tracker-state/present-character-filter.ts` (`filterPlayerPersonaPresentCharacters`, `TrackerPersonaIdentity`)
- `src/shared/api/tauri-client.ts` (`invokeTauri`)
- `src/features/runtime/world-state/index.ts` (`TRACKER_SECTION_AGENT_TYPES`, `getLocationPinColor`, `getTemperatureColor`, `getTemperatureGaugeDisplay`, `getTemperatureKeywordHint`, `getWeatherEmoji`, `getWorldDateDisplay`, `getWorldTimeDisplay`, `parseTemperatureValue`)
- `src/features/modes/roleplay/components/RoleplayHUDWidgetShell.tsx` (`DeferredHUDPanelFallback`, `WidgetPopover`, `useWidgetPopoverController`)
- `src/features/modes/roleplay/components/RoleplayHUDPanelPrimitives.tsx` (`TrackerSectionRefresh`, `WorldFieldRow`)
- `src/features/runtime/tracker/components/WorldEditableTile.tsx` (`WorldRenderedEdit`, `WorldTileShell`)
- `src/features/runtime/tracker/components/tracker-display.helpers.ts` (`visibleText`)
- `src/features/runtime/tracker/components/tracker-data-sidebar.controls.tsx` (`FittedText`)
- `src/shared/lib/utils.ts` (`cn`), `src/shared/stores/ui.store.ts` (`TrackerPanelSizeProfile`, `TrackerTemperatureUnit`)

---

## Part 1: Tracker Snapshots Engine & Shared API

### Shared API (`trackerSnapshotApi`)

Mode-neutral bridge over `invokeTauri` with 4 methods:

- `latest(chatId)` → `"tracker_snapshot_latest"`, `{ chatId }`
- `get(chatId, target)` → `"tracker_snapshot_get"`, `{ chatId, messageId: target.messageId, swipeIndex: target.swipeIndex ?? 0 }`
- `select(chatId, query)` → `"tracker_snapshot_select"`, `{ chatId, query }`
- `save(chatId, snapshot)` → `"tracker_snapshot_save"`, `{ chatId, snapshot }`
- Empty string `messageId` is the valid bootstrap target before any assistant message exists.

### Engine Exports & Contracts

Export types: `TrackerSnapshotTurnTarget`, `TrackerSnapshotSelectionOptions`, `TrackerSnapshotReadContext`, `TrackerSnapshotMessageRebase`, `TrackerSnapshotSavedHook`.

Export functions:

1. `trackerSnapshotTargetFromMessage(message)`: returns `{ messageId, swipeIndex }` from `id` (trimmed; null if empty) and `activeSwipeIndex` (falling back to `max(0, swipeCount - 1)` when `swipeCount` defaults to 1).
2. `resolveVisibleTrackerStateFallbackMessageIds(messages)`: returns deduplicated targets starting with bootstrap `{ messageId: "", swipeIndex: 0 }`, then every assistant message with non-empty trimmed `id` using `activeSwipeIndex ?? swipeIndex ?? 0`.
3. `createTrackerSnapshotReadContext(storage, chatId)`: lists `"game-state-snapshots"` filtered by `{ chatId, kind: "tracker" }`, ordered by `createdAt` descending, keeping only rows with a string `messageId`.
4. `getTrackerSnapshotForTarget(storage, chatId, target, context?)`: returns null if `!target`. When no `context` is provided and `storage.getTrackerSnapshot` exists, delegates directly to it; otherwise scans `context.rows` or listed rows for the newest matching `{ messageId, swipeIndex }`.
5. `selectTrackerSnapshotForGeneration(storage, chatId, options?, context?)`: when no `context` and `storage.selectTrackerSnapshot` exists, delegates to it. Otherwise, when `preferLatestVisible` is true and `visibleAnchor?.messageId` is set, returns exact `visibleAnchor` match from `rows` first. Otherwise filters eligible rows by `excludeMessageId` (if non-empty) and `fallbackTargets` (if non-empty), preferring newest `committed === true` eligible row and falling back to newest eligible row.
6. `commitTrackerSnapshotForTarget(storage, chatId, target)`: loads snapshot for target; returns null if missing, returns existing if already `committed === true`, otherwise saves with `committed: true` and returns normalized state.
7. `copyTrackerSnapshotsForRebasedMessages(storage, sourceChatId, targetChatId, messages)`: maps `sourceMessageId → targetMessageId`; copies matching source rows into `targetChatId` with `id` stripped and `messageId` rebased (logging and continuing on individual create errors). Returns the newest copied snapshot corresponding to a rebased assistant message's active swipe, or null if none copied.
8. `persistTrackerSnapshotForTurn(storage, chatId, target, results, options?)`:
   - Returns null if `!target?.messageId` or `results.length === 0`.
   - Loads existing target snapshot; loads chat record only when needed (no existing & no `baseSnapshot`, or character-tracker result present, or `onSavedSnapshot` hook provided); loads persona snapshot only when a character-tracker result is present.
   - Normalizes baseline (`existing ?? baseSnapshot ?? chat?.gameState`). If no `existing`, clears `id`, sets `committed: false`, refreshes `createdAt`.
   - Applies each successful `AgentResult` in order:
     - `world-state` / `game_state_update`: delegates to `worldStatePatchFromAgentData` (`allowFreeform: agentType === "world-state"`), then re-applies any non-empty `manualOverrides` for `date`, `time`, `location`, `weather`, `temperature` whenever that field is present in the patch.
     - `character-tracker` / `character_tracker_update`: parses `presentCharacters` (filtering player persona via `filterPlayerPersonaPresentCharacters`) and preserves UI fields via `preserveTrackerCharacterUiFields`.
     - `persona-stats` / `persona_stats_update`: clones `playerStats`, updates non-empty `status`, non-empty `inventory`, and non-empty `personaStats`.
     - `custom-tracker` / `custom_tracker_update`: merges `data.fields` via `mergeCustomTrackerFieldsFromAgent`.
     - `quest` / `quest_update`: delegates to `applyQuestUpdatesToPlayerStats` with `autoRemoveFullyCompleted`.
   - If no result produced a patch, returns null without writing.
   - Otherwise saves via `storage.saveTrackerSnapshot`, mirrors `gameState` onto `chats`, invokes `options.onSavedSnapshot` if given, and returns the normalized saved state.

### Normalization Rules

- `manualOverrides`: keeps only trimmed non-empty string keys with non-empty string/number values; null if empty.
- World fields (`date`, `time`, `location`, `weather`, `temperature`): manual override wins over stored field value; empty/whitespace strings normalize to null.
- `presentCharacters`: requires non-empty `name`; `characterId` falls back to `name`; `emoji` defaults to `"*"`, `mood` defaults to `"neutral"`; finite numbers only for portrait focus/zoom; runs `normalizeTrackerStateTrackerRows`.
- Engine layer must **never** import React, Zustand, `@tauri-apps/api`, features, or concrete `src/shared/api` adapters.

---

## Part 2: Roleplay HUD World Widget & Panel

### `CombinedWorldWidget`

- Compact button (`title="World State"`, `type="button"`) using `useWidgetPopoverController(layout)` and `WidgetPopover`.
- Displays:
  - Location pin (`MapPin`) tinted by `getLocationPinColor(location)`.
  - Calendar SVG badge showing `dateDisplay.day` when parsed.
  - Analog clock SVG badge showing hour/minute hands for parsed `timeDisplay.hour`/`minute` (or a neutral 12:15 fallback when unparsed).
  - Weather emoji (`getWeatherEmoji(weather)`).
  - Mini thermometer SVG filled proportionally to `temperatureDisplay.percent` (dimmed when no temperature value or keyword hint exists), plus formatted numeric `temperatureDisplay.label` when `parseTemperatureValue(temperature) !== null`.
- Opens lazy-loaded `CombinedWorldPanel` inside `Suspense` with `DeferredHUDPanelFallback` (`label="Loading world state…"`).

### `CombinedWorldPanel`

- Header with "World State" label, `TrackerSectionRefresh` (`agentType={TRACKER_SECTION_AGENT_TYPES.world}`), and Close button (`type="button"`, `aria-label="Close"`).
- Five `WorldFieldRow` rows in order: Location, Date, Time, Weather, Temperature, each wired to its `onSave*` callback.

---

## Part 3: Sidebar World Helpers, Editable Tile CSS & Forecast Tile

### `tracker-world.helpers`

- Re-exports the 8 world-state display helpers from `../../world-state/index`.
- Exports `WORLD_GRID_BASE_CLASS`, `WORLD_FREEFORM_DATE_GRID_BASE_CLASS`, `getWorldDashboardGridClass(weather, temperature, location, { hasFreeformDate? })`: chooses balanced vs location-heavy vs forecast-heavy `@min-[380px]` grid columns based on text length + longest word heuristic (both standard and freeform-date variants).
- Exports `getWorldAmbienceStyle(state)`: returns subtle translucent gradient `CSSProperties` matching priority order: rain/storm/thunder → snow/frost/blizzard or `< 4°C` → fire/ash/sunny/hot or `> 32°C` or desert/volcano/forge/lava/dune → night/midnight/dusk/moon/evening → nature/water locations → indoor/urban locations → theme default (`--primary` / `--accent`).

### `WorldEditableTile.css`

- Styles `.tracker-world-tile-shell` (and `__wash`, `__top-rule`, `__bottom-rule`), `.tracker-world-edit-input`, `.tracker-world-edit-button`, and `.tracker-world-edit-hint` (revealed on hover/focus-visible on desktop, always subtly visible on `max-width: 767px`).

### `WorldForecastTile`

- Renders inside `WorldTileShell` (`label="Forecast"`) with background weather emoji watermark, subtle wash/diagonal texture, left-side editable Weather (`WorldRenderedEdit` + `FittedText` headline or 2–3 balanced wrapped lines based on `trackerPanelSizeProfile`), and right-side editable Temp rail (temperature label + `WorldThermometerGauge` in `compact` or `expanded` layout).
