# Runtime Visuals & World State — Clean-Room Specification

This document specifies the behavioral, UI, portal, z-index, and mobile (`390x844`) contracts for the 18 runtime visuals and world-state modules rebuilt under issue `#1580`.

## Scope (18 files)

### Visuals (8 files)

1. `src/features/runtime/visuals/index.ts`
2. `src/features/runtime/visuals/types.ts`
3. `src/features/runtime/visuals/sprite-placement.ts`
4. `src/features/runtime/visuals/sprite-display-modes.ts`
5. `src/features/runtime/visuals/components/SpriteOverlay.tsx`
6. `src/features/runtime/visuals/components/PinnedImageOverlay.tsx`
7. `src/features/runtime/visuals/components/ActiveWorldInfoButton.tsx`
8. `src/features/runtime/visuals/components/WorldInfoPanel.tsx`

### World State (10 files)

9. `src/features/runtime/world-state/index.ts`
10. `src/features/runtime/world-state/types.ts`
11. `src/features/runtime/world-state/stores/world-state.store.ts`
12. `src/features/runtime/world-state/api/world-state-api.ts`
13. `src/features/runtime/world-state/lib/tracker-state-display.ts`
14. `src/features/runtime/world-state/lib/tracker-state-edits.ts`
15. `src/features/runtime/world-state/lib/world-state-display.ts`
16. `src/features/runtime/world-state/hooks/use-world-state-patcher.ts`
17. `src/features/runtime/world-state/hooks/use-tracker-state-controller.ts`
18. `src/features/runtime/world-state/hooks/use-tracker-character-avatar-actions.ts`

## Cross-Cutting Contracts

### Portals, Z-Index, and Mobile (`390x844`) Contract

- `SpriteOverlay`: container `pointer-events-none absolute inset-0 overflow-hidden`, `z-[5]` when `fullBodyOnly` else `z-[15]`. Individual sprites positioned at `left: x%`, `top: y%` with `-translate-x-1/2 -translate-y-full`, `zIndex: isDragging ? 40 : 10 + index`; editing banner at `z-[30]`.
- `PinnedImageOverlay`: fixed floating window at `z-[110]`, responsive initial square size on `< 640px` (`Math.min(window.innerWidth - 32, window.innerHeight * 0.5)`) vs `400` on desktop, centered on mount, draggable via pointer capture (clamped `0..innerWidth-48`, `0..innerHeight-48`) and resizable via bottom-right handle (min `150x150`, max `innerWidth-16` / `innerHeight-16`), `touch-none` on drag bar and resize handle.
- `ActiveWorldInfoModal`: renders into `document.body` via `createPortal` with `fixed inset-0 z-[9999] flex items-center justify-center p-4 max-md:pt-[max(1rem,env(safe-area-inset-top))]` and modal card `max-h-[calc(100dvh-4rem)] w-full max-w-sm overflow-y-auto`. Desktop dropdown uses `absolute right-0 top-full z-50 mt-2 max-h-[60vh] w-[min(20rem,calc(100vw-2rem))]`.
- Preserve `React.lazy(...)` for `WorldInfoPanel` inside `ActiveWorldInfoButton.tsx` to preserve bundle splits.
- No CSS font sizes `< 0.5625rem`.
- Never import `useMutation` directly from `@tanstack/react-query` (use project hooks).

---

## Visuals Module Specifications

### 1. `src/features/runtime/visuals/index.ts`

Barrel re-exporting:

- `./types`
- `./components/ActiveWorldInfoButton`
- `./components/PinnedImageOverlay`
- `./components/SpriteOverlay`
- `./components/weather-effects`
- `./sprite-owner-keys`

### 2. `src/features/runtime/visuals/types.ts`

- `export type CharacterMap`: `Map<string, { name: string; description?: string; personality?: string; backstory?: string; appearance?: string; scenario?: string; example?: string; systemPrompt?: string; postHistoryInstructions?: string; avatarUrl: string | null; avatarFilePath?: string | null; avatarFilename?: string | null; nameColor?: string; dialogueColor?: string; speakerAliases?: string[]; boxColor?: string; avatarCrop?: AvatarCropValue | null; conversationStatus?: "online" | "idle" | "dnd" | "offline"; conversationStatusMessage?: string; conversationActivity?: string; conversationAvailabilityExplanation?: string; conversationAvatar?: ConversationAvatarOverride; conversationAvatarSrc?: string | null }>`
- `export type PersonaInfo`: `{ id?: string; name: string; description?: string; personality?: string; backstory?: string; appearance?: string; scenario?: string; avatarUrl?: string; avatarFilePath?: string | null; avatarFilename?: string | null; avatarCrop?: AvatarCropValue | null; nameColor?: string; dialogueColor?: string; boxColor?: string }`

### 3. `src/features/runtime/visuals/sprite-placement.ts`

- `export type SpritePlacementMap = Record<string, SpritePlacement>;`
- Bounds: `MIN_X = 10`, `MAX_X = 90`, `MIN_Y = 46`, `MAX_Y = 98`.
- `clampSpritePlacement(placement)`: clamps `x` to `[10, 90]`, `y` to `[46, 98]`.
- `normalizeSpritePlacements(raw)`: returns `{}` if `!raw || typeof raw !== "object"`; keeps object entries with finite numeric `x` and `y`, clamped via `clampSpritePlacement`.
- `mirrorSpritePlacements(placements)`: maps each entry to `clampSpritePlacement({ x: 100 - placement.x, y: placement.y })`.
- `getDefaultSpritePlacement(index, total, side: SpriteSide | "center")`:
  - Layouts by side and clamped count (`1..3`):
    - `left`: `[[26], [22, 42], [18, 34, 50]]`
    - `right`: `[[74], [58, 78], [50, 66, 82]]`
    - `center`: `[[50], [35, 65], [25, 50, 75]]`
  - Fallback `x`: `side === "left" ? 26 + index * 16 : 74 - index * 16`.
  - `yOffsets`: `total >= 3 ? [98, 96, 94] : total === 2 ? [98, 96] : [98]` (default `98`).
  - Clamped via `clampSpritePlacement`.

### 4. `src/features/runtime/visuals/sprite-display-modes.ts`

- `export type SpriteDisplayMode = "expressions" | "full-body";`
- `export const DEFAULT_SPRITE_DISPLAY_MODES: SpriteDisplayMode[] = ["expressions", "full-body"];`
- `normalizeSpriteDisplayModes(value: unknown): SpriteDisplayMode[]`: accepts array or string, maps `"fullBody"` / `"full_body"` -> `"full-body"`, deduplicates `"expressions"` and `"full-body"`, falls back to `[...DEFAULT_SPRITE_DISPLAY_MODES]` when empty.
- `hasSpriteDisplayMode(modes: readonly SpriteDisplayMode[], mode: SpriteDisplayMode): boolean`
- `isFullBodySpriteExpression(expression: string): boolean`: `expression.toLowerCase().startsWith("full_")`.

### 5. `src/features/runtime/visuals/components/SpriteOverlay.tsx`

- Exports `SpriteOverlay(props)` with props: `characterIds: string[]`, `messages: Array<{ role: string; characterId?: string | null; content: string }>`, `side: SpriteSide | "center"`, `spriteDisplayModes?: SpriteDisplayMode[]`, `spriteExpressions?: Record<string, string>`, `spritePlacements?: SpritePlacementMap`, `editing?: boolean`, `onPlacementChange?: (characterId: string, placement: SpritePlacement) => void`, `fullBodyOnly?: boolean`, `spriteScale?: number`, `spriteOpacity?: number`.
- Behavior:
  - Renders up to first 3 `characterIds`; returns `null` when empty.
  - Expression resolution priority:
    1. Live `useAgentStore` `lastResults.get("expression")` (skipped when `fullBodyOnly` is true; tracks `appliedResultRef` so stale results aren't re-applied; maps `e.characterId` -> `ownerKey` via `getCharacterIdFromSpriteOwnerKey`; accepts transitions `"crossfade" | "bounce" | "shake" | "hop" | "none"`, defaulting to `"crossfade"`).
    2. Saved `spriteExpressions` prop resolved via `getSpriteExpressionForOwnerKey` (applies on change with `"crossfade"` transition so swiping always updates sprites).
    3. Keyword fallback via `detectExpression(msg.content)` (skipped when `fullBodyOnly` or current agent result already applied): checks saved state first, then last 5 assistant messages by `characterId`, then last assistant message matching each character, defaulting to `"neutral"`.
  - Per-character sprite lookup: loads sprites with `useSprites(getSpriteOwnerId(id), getSpriteOwnerKind(id))`, filters by `isFullBodySpriteExpression` according to `fullBodyOnly` and `resolvedSpriteDisplayModes`, resolves URL via `spriteUrlForExpression(fullBodyOnly ? [fullBodySprites] : [expressionSprites, fullBodySprites], expression)`.
  - Animated swap via `usePresence` (`mode: "wait"`), enter classes `sprite-enter-{crossfade|bounce|shake|hop}`, exit durations `{ crossfade: 300, bounce: 250, shake: 200, hop: 200, none: 0 }`, `motionStyle` exit styles (`bounce` scales to `0.9`), and `motion-exit` class on exiting frames.
  - CSS variable `--game-sprite-scale` clamped to `[0.75, 2.75]` for full-body layout (`fullBodyOnly` or full-body-only display modes) and `[0.5, 1.75]` for standard layout; `spriteOpacity` clamped to `[0.15, 1]`.
  - Drag-to-reposition when `editing` is true: pointer down (primary button or touch) captures drag origin, `window` `pointermove` updates clamped `%` coordinates relative to stage rect, `pointerup`/`pointercancel` calls `onPlacementChange?.(characterId, currentPlacement)`. Displays `"Drag to Move"` / `"Release to Save"` pill above sprite and bottom instruction pill `"Drag sprites to reposition them. Changes save automatically."`.

### 6. `src/features/runtime/visuals/components/PinnedImageOverlay.tsx`

- Exports `PinnedImageOverlay({ activeChatId }: { activeChatId: string | null | undefined })`.
- Reads `pinnedImages` and `unpinImage` from `useGalleryStore`, filters to `img.chatId === activeChatId`, returns `null` if none.
- Each floating card renders draggable title bar (`Move` icon, `image.prompt || "Gallery Image"`, `<a href={image.url} download>` with `Download` icon, close `X` button calling `unpinImage(img.id)`), `<img>` (`object-contain`, `draggable={false}`), and bottom-right resize handle SVG triangle.

### 7. `src/features/runtime/visuals/components/ActiveWorldInfoButton.tsx`

- Lazy-loads `WorldInfoPanel` from `./WorldInfoPanel`.
- Exports:
  - `ActiveWorldInfoModal({ chatId, open, onClose })`: portal modal (`z-[9999]`) rendering `WorldInfoPanel` with `isMobile` prop.
  - `ActiveWorldInfoButton({ chatId, buttonClassName, iconSize = "0.875rem", title = "Active World Info" })`:
    - Returns `null` when `!chatId`.
    - Uses `useActiveLorebookEntries(chatId, open, { includeTestScanTrigger: true })` and `useUIStore((s) => s.centerCompact)`.
    - Supports `buttonClassName` as string or callback `({ open, hasEntries, hasSkippedEntries, isLoading, compact }) => string`.
    - Closes on outside `mousedown` or `Escape`.
    - On mobile (`window.innerWidth < 768`) opens `ActiveWorldInfoModal`; on desktop renders absolute dropdown containing `WorldInfoPanel`.

### 8. `src/features/runtime/visuals/components/WorldInfoPanel.tsx`

- Exports `WorldInfoPanel({ chatId, isMobile, onClose })`.
- Calls `useActiveLorebookEntries(chatId, true, { includeTestScanTrigger: true })`.
- Header `"Lorebook Inspector"` with `Globe` icon and mobile-only close `X` button.
- Loading state (`"Scanning entries..."`), error state (`QueryErrorState` titled `"Lorebook scan failed"`, `toUserMessage(error, "lorebookScan")`, retry via `refetch()`).
- Summary counts with status dots (`included` = solid emerald, `matched` = amber `cb-shape-ring`, `skipped` = zinc `cb-shape-bar`).
- Filter tabs: `Included`, `Matched`, `Skipped`, `All` (default `"all"`) with counts.
- Empty messages per filter (`"No included entries for this scan"`, `"No matched entries were skipped"`, `"No skipped entries for this scan"`, `"No lorebook trace entries for this scan"`).
- Expandable trace rows mapping every `LorebookActivationTraceEntry["reason"]` to its concise label, displaying `entry.name`, `entry.hint`, and when expanded: status, injection position/role/order, `~N tokens`, up to 6 matched keys, probability + roll, semantic score, timing (`sticky`, `cooldown`, `delay`), recursion pass, and active content if included.

---

## World State Module Specifications

### 9. `src/features/runtime/world-state/index.ts`

Barrel re-exporting:

- `./types`
- `./api/world-state-api`
- `./hooks/use-tracker-character-avatar-actions`
- `./hooks/use-tracker-state-controller`
- `./hooks/use-world-state-patcher`
- `./lib/tracker-state-display`
- `./lib/tracker-state-edits`
- `./lib/world-state-display`
- `./stores/world-state.store`

### 10. `src/features/runtime/world-state/types.ts`

- `TrackerStatePatchField`: `"date" | "time" | "location" | "weather" | "temperature" | "presentCharacters" | "playerStats" | "personaStats"`
- `WorldStatePatchField`: `Extract<TrackerStatePatchField, "date" | "time" | "location" | "weather" | "temperature">`
- `WorldTemperatureUnit = TemperatureUnit`
- `TrackerStatePatchValue`: mapped fields from `TrackerState`
- `TrackerStateSnapshot`: `{ gameState: TrackerState | null; playerStats: PlayerStats | null; personaStats: CharacterStat[]; presentCharacters: PresentCharacter[]; inventory: InventoryItem[]; quests: QuestProgress[]; customTrackerFields: CustomTrackerField[] }`
- `TrackerStateController extends TrackerStateSnapshot`: adds `loadingTrackerState`, `gameStateRefreshing`, `isLoadingTrackerState`, `getSnapshot()`, `patchField(field, value)`, `patchPlayerStats(field, value)`, `flushPatch()`.

### 11. `src/features/runtime/world-state/stores/world-state.store.ts`

- Exports `useTrackerStateStore` (Zustand store).
- State:
  - `current: TrackerState | null` (initial `null`)
  - `isVisible: boolean` (initial `true`)
  - `isRefreshing: boolean` (initial `false`)
  - `refreshingChatId: string | null` (initial `null`)
  - `expandedSections: Set<string>` (initial `new Set(["location", "characters", "stats"])`)
  - `flushPatch: (() => Promise<void>) | null` (initial `null`)
- Actions:
  - `setTrackerState(state)`: normalizes non-null state via `normalizeTrackerStateTrackerRows({ ...state, ...coerceTrackerStateTextFields(state) })`; recomputes `isRefreshing = refreshingChatId !== null && refreshingChatId === state?.chatId`.
  - `setVisible(visible)`
  - `setRefreshingChat(chatId)`: sets `refreshingChatId`, updates `isRefreshing = chatId !== null && chatId === current?.chatId`.
  - `clearRefreshingChat(chatId)`: only clears `refreshingChatId` & `isRefreshing` if `currentStore.refreshingChatId === chatId`.
  - `registerFlushPatch(id, fn)`: stores callback in module-level map, sets `flushPatch` to an aggregator running `Promise.allSettled` across all registered callbacks (throwing `Error` if any rejected) or `null` when map empty; returns unregister function.
  - `toggleSection(section)`: clones `Set` and toggles membership.
  - `reset()`: clears callback map and resets all fields to initial defaults.

### 12. `src/features/runtime/world-state/api/world-state-api.ts`

- Exports `WorldState`, `WorldStatePatch`, `WorldStateTarget`, and `worldStateApi: { get, patch }`.
- Overloaded `get(chatId, target, init?)` / `get(chatId, init?)`:
  - Checks `init?.signal?.aborted` before and after async steps (throwing `new DOMException("The operation was aborted.", "AbortError")`).
  - Reads `requestedTarget` if arg 2 is a non-array object with own string `messageId` (trimmed, `swipeIndex` non-negative int defaulting to `0`).
  - Loads chat via `storageApi.get("chats", chatId)`.
  - When no `requestedTarget`, lists up to 200 messages (`fields: ["id", "role", "activeSwipeIndex", "swipeIndex", "createdAt"]`) to find the latest assistant message target and set of all active assistant target keys (`${messageId}\0${swipeIndex}`).
  - Resolves `target = requestedTarget ?? visibleContext?.target ?? readTarget(chat?.gameState)`.
  - Tries `trackerSnapshotApi.get(chatId, target)` first -> returns `applyManualOverrides(snapshot)` if found.
  - Fallback 1: `chat.gameState` if `canUseChatTrackerStateFallback` allows (when `!target`, or `stateTarget` has no `messageId`, or exact match when `requestedTarget`, or exact match with visible target, or `stateTarget` is in `activeTargetKeys`) -> returns `applyManualOverrides(withTarget(chat.gameState, chatId, target))`.
  - Fallback 2: when `!requestedTarget && target`, tries `trackerSnapshotApi.latest(chatId)` -> returns `applyManualOverrides(withTarget(latestSnapshot, chatId, target))`.
  - Otherwise returns `null`.
- `patch(chatId, patch, init?)`:
  - Checks abort signal throughout.
  - Extracts `requestedTarget`, operational flags (`manual === true`, `clearOverrides === true`, `targetVisible !== false`), and strips control/target/`undefined` keys (`messageId`, `swipeIndex`, `manual`, `clearOverrides`, `targetVisible`).
  - Resolves `target = requestedTarget ?? (targetVisible ? await resolveVisibleTarget(chatId, chat?.gameState) : null) ?? (manual ? { messageId: "", swipeIndex: 0 } : null)`.
  - Loads `existingSnapshot` (at `target`), else `latestSnapshot`, else `chat?.gameState`, else empty `WorldState`.
  - Manual override semantics across `["date", "time", "location", "weather", "temperature"]`:
    - `clearOverrides: true` clears `manualOverrides` to `null`.
    - `manual: true` records non-empty patched fields in `manualOverrides` and deletes blanked ones.
    - Automated patches (`!manual && !clearOverrides`) preserve existing `manualOverrides` values for those fields.
    - `applyManualOverrides` ensures normalized `manualOverrides` values overwrite the 5 fields on output.
  - When `target && !existingSnapshot`, stamps `{ id: "", committed: false, createdAt: new Date().toISOString() }`.
  - Saves snapshot via `trackerSnapshotApi.save(chatId, next)` when `target` exists.
  - Stale-target guard (`canPersistChatTrackerState`): only writes `storageApi.update("chats", chatId, { gameState: saved ?? next })` when `!requestedTarget` OR the current visible assistant target is empty or still matches `requestedTarget`.
  - Returns `applyManualOverrides(saved ?? next)`.

### 13. `src/features/runtime/world-state/lib/tracker-state-display.ts`

- `export type TrackerPanelSection = "world" | "persona" | "characters" | "quests" | "custom";`
- `TRACKER_AGENT_TYPE_IDS`: `ReadonlySet<string>` of `BUILT_IN_AGENTS` with `category === "tracker"`.
- `TRACKER_SECTION_AGENT_TYPES`: `{ world: "world-state", persona: "persona-stats", characters: "character-tracker", quests: "quest", custom: "custom-tracker" }`.
- `TRACKER_SECTION_RERUN_TITLES`: `{ world: "Re-run world state tracker", persona: "Re-run persona tracker", characters: "Re-run character tracker", quests: "Re-run quest tracker", custom: "Re-run custom tracker" }`.
- `getTrackerStatPercent(stat)`: returns `0` if `!Number.isFinite(stat.max) || stat.max <= 0 || !Number.isFinite(stat.value)`, else clamped `[0, 100]` of `(stat.value / stat.max) * 100`.

### 14. `src/features/runtime/world-state/lib/tracker-state-edits.ts`

Immutable list helpers, concurrent-edit 3-way keyed mergers, manual row factories, and objective/character helpers:

- List primitives: `replaceTrackerListItem(items, index, item)`, `removeTrackerListItem(items, index)`, `appendTrackerListItem(items, item)`.
- 3-way merge helpers (`(previousItems, latestItems, nextItems)` and single-item `(previousItems, latestItems, index, nextItem)`):
  - Keys:
    - Stats: `id:${statId}` or `legacy:${name.trim()}`
    - Inventory: `id:${inventoryItemId}` or `legacy:${name.trim()}`
    - Custom fields: `id:${customFieldId}` or `legacy:${name.trim()}`
    - Quest objectives: `id:${objectiveId}` or `legacy:${text.trim()}`
    - Present characters: `character?.characterId`
    - Quests: `quest?.questEntryId`
  - Detects single-item removal, single-item append, or field-level diff merge (only overwriting keys where `!Object.is(next[key], previous[key])`, recursively merging nested `stats`, `customFields`, and `objectives` when changed).
  - Exports: `mergeCharacterStatListUpdate`, `mergeInventoryItemListUpdate`, `mergeInventoryItemListItemUpdate`, `removeInventoryItemListItem`, `mergeCustomTrackerFieldListUpdate`, `mergePresentCharacterListItemUpdate`, `mergePresentCharacterListUpdate`, `mergeQuestProgressListItemUpdate`, `mergeQuestProgressListUpdate`, `removePresentCharacterListItem`, `removeQuestProgressListItem`.
- Manual factories (using `makeManualTrackerRowId()`):
  - `createManualPresentCharacter(options?)` (defaults: `name: "New Character"`, `emoji: "?"`, `mood: ""`, `appearance: null`, `outfit: null`, `customFields: {}`, `stats: []`, `thoughts: null`)
  - `createManualInventoryItem(options?)` (defaults: `name: "New Item"`, `description: ""`, `quantity: 1`, `location: "on_person"`)
  - `createManualQuest(options?)` (defaults: `name: "New Quest"`, `currentStage: 0`, `objectives: [{ objectiveId, text: "Objective 1", completed: false }]`, `completed: false`)
  - `createManualCustomTrackerField(options?)` (defaults: `name: "New Field"`, `value: ""`)
  - `createManualCharacterStat(options?)` (defaults: `name: "New Stat"`, `value: 0`, `max: 100`, `color: "var(--primary)"`)
- Mutators:
  - `addPresentCharacterStat(character, stat?)`
  - `updatePresentCharacterCustomField(character, oldName, nextName, nextValue)`: returns `null` if trimmed `nextName` collides with another existing key; deletes `oldName` and sets `trimmedName` if non-empty.
  - `addQuestObjective(quest, objective?)` (default text `"New objective"`)
  - `removeQuestObjective(quest, index)`
  - `updateQuestObjectiveText(quest, index, text)`
  - `toggleQuestObjectiveCompletion(quest, index)`

### 15. `src/features/runtime/world-state/lib/world-state-display.ts`

Pure display/parsing utilities:

- `getWorldDateDisplay(date)`: returns `{ kind: "empty" | "calendar" | "freeform", month, day, year, raw, main, detail }`. Handles ISO (`YYYY-MM-DD`), numeric (`M/D/YYYY` or `D/M/YYYY` when first > 12), named month first (`Oct 5, 2026`), day first (`5th October 2026`), and freeform (`"X of Y"`, comma-separated, >2 words, fallback day from first 1–2 digit number or first 3 chars uppercased).
- `getWorldTimeDisplay(time)`: returns `{ main, suffix, raw, hour, minute }`. Checks 12-hour meridiem (`AM`/`PM`) BEFORE 24-hour (`HH:MM`/`HH.MM`/`HHhMM`), then falls back to keyword hours (`midnight=0`, `dawn/sunrise=6`, `morning=9`, `noon/midday=12`, `afternoon=15`, `dusk/sunset/evening=18`, `night=22`).
- `getWeatherEmoji(weather)`: maps weather keywords to emoji (`⛈️`, `🌨️`, `🌧️`, `🌦️`, `🧊`, `❄️`, `🌫️`, `🏜️`, `🌋`, `🔥`, `💨`, `🌸`, `🌌`, `☁️`, `☀️`, `🥵`, `🥶`, default `🌤️`).
- `parseTemperatureValue(temperature)`: extracts numeric temperature, converts Fahrenheit (`°F`/`F`/`fahrenheit`) to rounded Celsius, otherwise returns rounded integer or `null`.
- `getTemperatureKeywordHint(temperature)`: keyword temperature estimates (`-10`, `2`, `12`, `20`, `28`, `38`, or `null`).
- `getTemperatureColor(temperature)`: Tailwind color class (`text-rose-400/50`, `text-blue-400`, `text-sky-400`, `text-amber-400`, `text-red-400`).
- `getTemperatureGaugeDisplay(temperature, unit = "celsius")`: returns `{ color, label, percent }` (`percent` clamped `8..96` across `-12..42°C` or `42` when unknown; formats `${displayValue}°C` or `°F`, or raw text / `"--"`).
- `getLocationPinColor(location)`: keyword color mapping (`water -> text-blue-400`, `mountain/cave -> text-amber-700`, `city/inn -> text-purple-400`, `room/interior -> text-amber-300`, `forest/wild/default -> text-emerald-400`).

### 16. `src/features/runtime/world-state/hooks/use-world-state-patcher.ts`

- Exports `discardPendingTrackerStatePatch(chatId?: string): Promise<void>` and `useTrackerStatePatcher(chatId: string | null, registrationId?: string)`.
- Debounced (`500ms`) manual patch queue with `localStorage` durability (`"marinara:pending-game-state-patches:v1"`), per-`(chatId, messageId, swipeIndex)` coalescing, revision tracking, serialized in-flight writes with `AbortController`, automatic re-queue on failure (unless canceled), visible store reconciliation on success, and ref-counted `beforeunload` flush listener.
- Skips optimistic mutations while `useTrackerStateStore.getState().refreshingChatId === chatId`.
- `discardPendingTrackerStatePatch(chatId?)`: clears timers, pending/durable queues, aborts and awaits matching in-flight requests; resets module flags when `chatId` omitted.
- `useTrackerStatePatcher`: returns `{ patchField, patchPlayerStats, flushPatch }`; registers `flushPatch` in `useTrackerStateStore` when `registrationId` is supplied and flushes on unmount/cleanup.

### 17. `src/features/runtime/world-state/hooks/use-tracker-state-controller.ts`

- Exports `useTrackerStateController(chatId: string | null, registrationId?: string, enabled = true): TrackerStateController`.
- Subscribes to `useTrackerStateStore` (`current` matching `activeChatId`, `isRefreshing`, `setTrackerState`) and `useTrackerStatePatcher(activeChatId, registrationId)`.
- Loads initial state via `worldStateApi.get(activeChatId)` when `activeChatId` is non-null and store doesn't already hold that chat's state, guarding unmount with `cancelled` flag.
- Returns memoized `TrackerStateSnapshot` fields (`gameState`, `playerStats`, `personaStats`, `presentCharacters`, `inventory`, `quests`, `customTrackerFields`), loading flags (`loadingTrackerState`, `gameStateRefreshing`, `isLoadingTrackerState`), `getSnapshot`, `patchField`, `patchPlayerStats`, `flushPatch`.

### 18. `src/features/runtime/world-state/hooks/use-tracker-character-avatar-actions.ts`

- Exports `useTrackerCharacterAvatarActions({ chatId, characters, onUpdateCharacters, agentConfigLookupEnabled = true })`.
- Queries `useAgentConfigs(agentConfigLookupEnabled)` and `useUpdateAgent()`.
- Finds `character-tracker` config, parses its `settings` (JSON string or object), exposes `autoGenerateCharacterAvatars`, `canToggleAutoGenerateCharacterAvatars`, `isUpdatingAutoGenerateCharacterAvatars`, and `toggleAutoGenerateCharacterAvatars` (toggles `settings.autoGenerateAvatars` via `updateAgent.mutate`).
- `uploadCharacterAvatar(index, file)`: ensures target character has a durable `characterId` (minting one with `makeManualTrackerRowId()` if absent and persisting it immediately), tracks per-`${chatId}:${targetCharacterId}` upload token to drop superseded async uploads, reads file via `FileReader.readAsDataURL`, calls `npcAvatarApi.upload(chatId, name, dataUrl)`, and updates the latest matching character's `avatarPath` via `onUpdateCharacters` (swallowing upload errors cleanly so tracker data remains intact).
