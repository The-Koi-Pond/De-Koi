# RoleplayHUD Behavior Specification

## Provenance Scope

- **Legacy source:** `src/features/modes/roleplay/components/RoleplayHUD.tsx` (332 / 374 not-yet-team-owned lines at `74ac64d775`).
- **Target replacement:** Focused modules under `src/features/modes/roleplay/components/roleplay-hud/`, exporting only `RoleplayHUD` from `src/features/modes/roleplay/components/roleplay-hud/index.ts`.
- **Caller to update:** `src/features/modes/roleplay/components/roleplay-surface/ChatRoleplaySurface.tsx` (lazy import path updated from `../RoleplayHUD` to `../roleplay-hud`).

## Public Contract

`RoleplayHUD` accepts the following props:

| Prop                      | Type                          | Required | Notes                                                                                                                                   |
| ------------------------- | ----------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `chatId`                  | `string`                      | Yes      | Active roleplay chat identifier.                                                                                                        |
| `characterCount`          | `number`                      | Yes      | Accepted for caller contract compatibility (not rendered directly).                                                                     |
| `layout`                  | `HudPosition`                 | No       | Defaults to `"top"`. `"left"` and `"right"` activate vertical layout.                                                                   |
| `isStreaming`             | `boolean`                     | Yes      | True while assistant generation is streaming.                                                                                           |
| `onRetriggerTrackers`     | `() => void`                  | No       | Runs all tracker agents manually.                                                                                                       |
| `onRerunSingleTracker`    | `(agentType: string) => void` | No       | Re-runs a single tracker agent through the standard tracker pipeline.                                                                   |
| `onRetryFailedAgents`     | `() => void`                  | No       | Retries all failed background agents.                                                                                                   |
| `onRetryAgent`            | `(agentType: string) => void` | No       | Retries one failed background agent by type.                                                                                            |
| `manualTrackers`          | `boolean`                     | No       | When true (and `onRetriggerTrackers` is provided), renders a manual tracker run button in the active widget strip.                      |
| `mobileCompact`           | `boolean`                     | No       | When true, lets the root HUD container flex-shrink (`flex-1 min-w-0`) and prevents the mobile widget strip from shrinking (`shrink-0`). |
| `enabledAgentTypes`       | `Set<string>`                 | No       | Per-chat enabled agent types; when omitted, falls back to the globally configured agent types.                                          |
| `injectionSourceMessages` | `Message[]`                   | No       | Chronological chat messages forwarded to `ActionsGroup` for resolving cached prompt injections.                                         |

## Team-Owned Neighbors to Reuse

- UI utilities & notifications: `cn` from `src/shared/lib/utils`, `toUserMessage` from `src/shared/lib/error-message`, `toast` from `sonner`, `RefreshCw` from `lucide-react`.
- APIs: `agentApi` from `src/shared/api/agent-api`, `roleplayTrackerApi` from `src/features/modes/roleplay/api/roleplay-tracker-api`.
- Stores & hooks:
  - `useAgentStore` from `src/shared/stores/agent.store`
  - `useUIStore` and `HudPosition` from `src/shared/stores/ui.store`
  - `useAgentConfigs` from `src/features/catalog/agents/index`
  - `useChat` from `src/features/catalog/chats/index`
  - `useRestoreAgentFailures` from `src/features/modes/roleplay/hooks/use-restore-agent-failures`
  - World-state runtime from `src/features/runtime/world-state/index`: `useTrackerStateStore`, `useTrackerStateController`, `discardPendingTrackerStatePatch`, `TRACKER_SECTION_AGENT_TYPES`, `TrackerPanelSection`, and list merge helpers `mergeCharacterStatListUpdate`, `mergePresentCharacterListUpdate`, `mergeInventoryItemListUpdate`, `mergeQuestProgressListUpdate`, `mergeCustomTrackerFieldListUpdate`.
- Domain contract types: `Message` from `src/engine/contracts/types/chat`; `CharacterStat`, `CustomTrackerField`, `TrackerState`, `InventoryItem`, `PresentCharacter`, `QuestProgress` from `src/engine/contracts/types/tracker-state`.
- Existing sibling HUD components under `src/features/modes/roleplay/components/`:
  - `ActionsGroup` (`RoleplayHUDActionsGroup`)
  - `CombinedPlayerWidget` (`RoleplayHUDPlayerWidget`)
  - `CharactersWidget`, `CustomTrackerWidget`, `InventoryWidget`, `PersonaStatsWidget`, `QuestsWidget` (`RoleplayHUDTrackerWidgets`)
  - `MOBILE_HUD_BTN`, `TrackerPanelToggleButton`, `WIDGET` (`RoleplayHUDWidgetShell`)
  - `CombinedWorldWidget` (`hud-world`)

## State, Media Query, and Data Flow

### Responsive Breakpoint Detection

- Track whether the viewport matches `(min-width: 768px)` using `window.matchMedia` (defaulting to `false` when `window` is undefined).
- Sync on mount and subscribe to `MediaQueryList` `"change"` events, cleaning up the listener on unmount.
- Only one widget strip (mobile OR desktop) is mounted at a time based on this breakpoint state, avoiding duplicate popover subscriptions.

### Enabled Agent Types & Tracker Controller

- Read global agent configs via `useAgentConfigs()`. Build a memoized `Set<string>` of non-empty `type` strings from the config list.
- Resolve `enabledAgentTypes` as `enabledAgentTypesProp ?? globalEnabledAgentTypes`.
- Compute `trackerStateEnabled` as true when at least one agent type in `Object.values(TRACKER_SECTION_AGENT_TYPES)` is present in `enabledAgentTypes`.
- Invoke `useTrackerStateController(chatId, "roleplay-hud", trackerStateEnabled)` to obtain `gameState`, `playerStats`, `personaStats`, `presentCharacters`, `inventory`, `quests`, `customTrackerFields`, `gameStateRefreshing`, `getSnapshot`, `patchField`, and `patchPlayerStats`.

### Chat Metadata & Restored Failures

- Read the chat record via `useChat(chatId)`.
- Safely parse `chat.metadata`: if it is a JSON string, parse it (falling back to an empty object on malformed JSON); if it is already an object, use it directly; otherwise use an empty object.
- Derive `showInjectionsTab` as `metadata.showInjectionsPanel === true`.
- Call `useRestoreAgentFailures(chatId, metadata.enableAgents === true)`.

### Store Subscriptions & Visibility Flags

- From `useAgentStore`: read `thoughtBubbles`, `isProcessing`, `failedAgentTypes`, `failedAgentFailures`, `dismissThoughtBubble`, `clearThoughtBubbles`, and `reset`.
- From `useUIStore`: read `trackerPanelEnabled`, `trackerPanelOpen`, `trackerPanelHideHudWidgets`, `trackerTemperatureUnit`, and `toggleTrackerPanel`.
- From `useTrackerStateStore`: read `setTrackerState`.
- Derived flags:
  - `isTrackerBusy`: true when `isAgentProcessing`, `isStreaming`, or `gameStateRefreshing` is true.
  - `showHudTrackerWidgets`: true when `!gameStateRefreshing` and not `(trackerPanelEnabled && trackerPanelHideHudWidgets)`.
  - `showMobileTrackerWidgets`: `showHudTrackerWidgets && !isDesktopHudLayout`.
  - `showDesktopTrackerWidgets`: `showHudTrackerWidgets && isDesktopHudLayout`.
- Tracker section gates:
  - World: `enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.world)`.
  - Persona stats: `enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.persona)`.
  - Characters: `enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.characters)`.
  - Quests: `enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.quests)`.
  - Custom tracker: `enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.custom)`.
  - Combined player group (`hasPlayerTrackerSections`): true if any of `persona`, `characters`, `quests`, or `custom` is enabled.
  - Inventory (`showInventoryTracker`): true whenever `hasPlayerTrackerSections` is true.

### Clearing World & Agent State

When `clearTrackerState` is invoked:

1. Build a cleared tracker payload with `date`, `time`, `location`, `weather`, and `temperature` set to `null`; `presentCharacters`, `recentEvents`, and `personaStats` set to empty arrays; and `playerStats` set to `{ stats: [], attributes: null, skills: {}, inventory: [], activeQuests: [], status: "" }`.
2. Optimistically update `useTrackerStateStore`: read `useTrackerStateStore.getState().current`; if its `chatId` matches the active `chatId`, merge the cleared payload onto it; otherwise write a blank `TrackerState` shell (`id: ""`, `chatId`, `messageId: ""`, `swipeIndex: 0`, `createdAt: ""`) combined with the cleared payload.
3. Call `discardPendingTrackerStatePatch(chatId)` and then `roleplayTrackerApi.clearManualState(chatId, cleared)`. On rejection, log the error with `console.error` and display `toast.error(toUserMessage(error, "roleplayStateClear"))`.
4. Call `agentApi.clearRunsForChat(chatId)`. On rejection, log the error with `console.error` and display `toast.error(toUserMessage(error, "roleplayStateClear"))`.
5. Call `resetAgentStore()`.

### Field & List Editing Handlers

- World scalar fields (`location`, `date`, `time`, `weather`, `temperature`) pass `""` to `CombinedWorldWidget` when nullish and save via `patchField("<field>", value)`.
- Persona status passes `playerStats?.status ?? ""` and saves via `patchPlayerStats("status", status)`.
- List updates merge the rendered list, the latest snapshot list from `getSnapshot()`, and the incoming edited list before patching:
  - Persona stats → `mergeCharacterStatListUpdate(personaStatBars, getSnapshot().personaStats, next)` → `patchField("personaStats", merged)`.
  - Present characters → `mergePresentCharacterListUpdate(presentCharacters, getSnapshot().presentCharacters, next)` → `patchField("presentCharacters", merged)`.
  - Inventory → `mergeInventoryItemListUpdate(inventory, getSnapshot().inventory, next)` → `patchPlayerStats("inventory", merged)`.
  - Active quests → `mergeQuestProgressListUpdate(activeQuests, getSnapshot().quests, next)` → `patchPlayerStats("activeQuests", merged)`.
  - Custom tracker fields → `mergeCustomTrackerFieldListUpdate(customTrackerFields, getSnapshot().customTrackerFields, next)` → `patchPlayerStats("customTrackerFields", merged)`.

## Rendered Layout

1. **Root container (`div.rpg-hud`):**
   - Uses `flex flex-col items-center gap-1.5` when `layout` is `"left"` or `"right"`, otherwise `flex items-center gap-1.5`.
   - Adds `flex-1 min-w-0` when `mobileCompact` is true.
2. **Tracker Panel Toggle:**
   - When `trackerPanelEnabled && !trackerPanelOpen`, renders `TrackerPanelToggleButton` with `onToggle={toggleTrackerPanel}`.
3. **Actions Group:**
   - Always renders `ActionsGroup` with local `agentsOpen` / `setAgentsOpen` state, `isVertical`, `isAgentProcessing`, `isGenerationBusy={isTrackerBusy}`, thought bubble state/handlers, `enabledAgentTypes`, `clearTrackerState`, retrigger/retry callbacks, failure lists, `showInjectionsTab`, `chatId`, `injectionSourceMessages`, and `agentConfigs`.
4. **Mobile Widget Strip** (mounted only when `showMobileTrackerWidgets` is true):
   - Wrapper `div` with `flex items-center gap-0.5 md:hidden` (plus `shrink-0` when `mobileCompact` is true).
   - Conditionally renders `CombinedWorldWidget` when world tracking is enabled.
   - Conditionally renders `CombinedPlayerWidget` when `hasPlayerTrackerSections` is true, passing section visibility booleans, current lists/status, merge updaters, `layout`, `onRerunSingleTracker`, and `isTrackerRetryBusy={isTrackerBusy}`.
   - Conditionally renders a manual tracker trigger button (`type="button"`) when `manualTrackers && onRetriggerTrackers`: prevents default click behavior, invokes `onRetriggerTrackers()`, disables while `isTrackerBusy`, uses `MOBILE_HUD_BTN` styling, and renders a `RefreshCw` icon that spins while `isTrackerBusy`.
5. **Desktop Widget Strip** (mounted only when `showDesktopTrackerWidgets` is true):
   - Wrapper `div` with `hidden md:flex items-center gap-1.5`.
   - Conditionally renders in order:
     1. `CombinedWorldWidget` (when world tracker enabled)
     2. `PersonaStatsWidget` (when persona tracker enabled)
     3. `CharactersWidget` (when characters tracker enabled; also passes `chatId`)
     4. `InventoryWidget` (when `showInventoryTracker` is true; passes `items`, `onUpdate`, `layout`)
     5. `QuestsWidget` (when quests tracker enabled)
     6. `CustomTrackerWidget` (when custom tracker enabled)
     7. Manual tracker trigger button (`type="button"`) when `manualTrackers && onRetriggerTrackers`: uses `WIDGET` class, `title` set to `"Trackers running…"` when busy or `"Run Trackers"` otherwise, disabled while `isTrackerBusy`, and renders a `RefreshCw` icon that spins while `isTrackerBusy`.

## Implementation Notes

- Keep clean-room split focused and idiomatic (for example: `index.ts`, `RoleplayHUD.tsx`, `use-roleplay-hud-controller.ts`, `RoleplayHUDMobileWidgets.tsx`, `RoleplayHUDDesktopWidgets.tsx`).
- Avoid unstable inline empty-array/object defaults on query results that could trigger unnecessary re-renders or effects.
- Export only `RoleplayHUD` from `roleplay-hud/index.ts` so `knip` reports zero unused exports.
