# Roleplay HUD, Panels, and Hooks — Clean-Room Specification

This document specifies the behavioral, UI, portal, z-index, and mobile (`390x844`) contracts for the 24 Roleplay UI/HUD/hook/API modules rebuilt under issue `#1580`.

## Scope (24 files)

1. `src/features/modes/roleplay/api/roleplay-tracker-api.ts`
2. `src/features/modes/roleplay/hooks/use-agent-injection-review.ts`
3. `src/features/modes/roleplay/hooks/use-roleplay-transcript-scroll.ts`
4. `src/features/modes/roleplay/components/RoleplayHUDInlineEdit.tsx`
5. `src/features/modes/roleplay/components/RoleplayHUDWidgetShell.tsx`
6. `src/features/modes/roleplay/components/RoleplayHUDPanelPrimitives.tsx`
7. `src/features/modes/roleplay/components/RoleplayHUDTrackerSectionLayout.ts`
8. `src/features/modes/roleplay/components/RoleplayHUDStatControls.tsx`
9. `src/features/modes/roleplay/components/RoleplayHUDQuestControls.tsx`
10. `src/features/modes/roleplay/components/RoleplayHUDCharactersTrackerSection.tsx`
11. `src/features/modes/roleplay/components/RoleplayHUDPersonaTrackerSection.tsx`
12. `src/features/modes/roleplay/components/RoleplayHUDInventoryTrackerSection.tsx`
13. `src/features/modes/roleplay/components/RoleplayHUDQuestsTrackerSection.tsx`
14. `src/features/modes/roleplay/components/RoleplayHUDCustomTrackerSection.tsx`
15. `src/features/modes/roleplay/components/RoleplayHUDPanels.tsx`
16. `src/features/modes/roleplay/components/RoleplayHUDTrackerWidgets.tsx`
17. `src/features/modes/roleplay/components/RoleplayHUDPlayerWidget.tsx`
18. `src/features/modes/roleplay/components/RoleplayHUDActionsGroup.tsx`
19. `src/features/modes/roleplay/components/hud-world/CombinedWorldPanel.tsx`
20. `src/features/modes/roleplay/components/hud-world/CombinedWorldWidget.tsx`
21. `src/features/modes/roleplay/components/AgentInjectionReviewModal.tsx`
22. `src/features/modes/roleplay/components/ChatRoleplayPanels.tsx`
23. `src/features/modes/roleplay/components/CyoaChoices.tsx`
24. `src/features/modes/roleplay/components/ContextInjectionPanel.tsx`

## Cross-Cutting Contracts

### Portals, Z-Index, and Mobile (`390x844`) Contract

- Every popover/dropdown that must escape clipped HUD containers renders into `document.body` via `createPortal` with fixed viewport positioning:
  - `WidgetPopover` (`RoleplayHUDWidgetShell.tsx`): `position: fixed`, `z-[9999]`, `max-w-[calc(100vw-1rem)]`, clamped to `8px` viewport margin; on mobile (`window.innerWidth < 768`) when `placement === "bottom"`, horizontally centered (`Math.round((window.innerWidth - popoverWidth) / 2)`).
  - `ActionsGroup` dropdown (`RoleplayHUDActionsGroup.tsx`): `position: fixed`, `w-72 max-w-[calc(100vw-1rem)] max-h-80 overflow-y-auto`, `z-[9999]`, flips above anchor when `rect.bottom + 4 + 320 > window.innerHeight`, clamped to `8px` viewport margin.
  - `InlinePreviewPortal` (`RoleplayHUDInlineEdit.tsx`): `position: fixed`, `z-[10000]`, `pointer-events-none`, attribute `data-roleplay-inline-preview`, `maxWidth = Math.min(224, Math.max(120, viewportWidth - 16))`, auto-places above or below anchor depending on available lane height.
- No CSS font sizes below `0.5625rem` (except dynamic inline `fontSize` computed in JS by `getWidgetPreviewFontSize` for tiny HUD icon preview tiles).
- All mutations use project hooks (`useUpdateChatMetadata`, `useUpdateMessageExtra`) which wrap `src/shared/hooks/use-mutation`. Never import `useMutation` directly from `@tanstack/react-query`.
- Preserve `React.lazy(...)` dynamic imports for `RoleplayHUDActionsMenu`, `CombinedWorldPanel`, `CombinedPlayerPanel`, and the 5 individual panels in `RoleplayHUDTrackerWidgets` (`PersonaStatsPanel`, `CharactersPanel`, `InventoryPanel`, `QuestsPanel`, `CustomTrackerPanel`) to keep frontend bundle budgets green.

---

## Module Specifications

### 1. `src/features/modes/roleplay/api/roleplay-tracker-api.ts`

Re-exports types and wraps `trackerSnapshotApi` + `worldStateApi`:

- Types:
  - `export type RoleplayTrackerSnapshot = TrackerSnapshot;`
  - `export type RoleplayTrackerSnapshotInput = TrackerSnapshotInput;`
  - `export type RoleplayVisibleTrackerState = WorldState;`
- `export const roleplayTrackerApi`:
  - `clearManualState(chatId: string, patch: WorldStatePatch): Promise<RoleplayVisibleTrackerState>` -> calls `worldStateApi.patch(chatId, { ...patch, manual: true, clearOverrides: true })`.
  - `latest(chatId: string): Promise<RoleplayTrackerSnapshot | null>` -> `trackerSnapshotApi.latest(chatId)`.
  - `getTurn(chatId: string, target: TrackerSnapshotTarget): Promise<RoleplayTrackerSnapshot | null>` -> `trackerSnapshotApi.get(chatId, target)`.
  - `saveTurn(chatId: string, snapshot: RoleplayTrackerSnapshotInput): Promise<RoleplayTrackerSnapshot>` -> `trackerSnapshotApi.save(chatId, snapshot)`.

### 2. `src/features/modes/roleplay/hooks/use-agent-injection-review.ts`

- Exports:
  - `export type AgentInjectionReviewRequest = { chatId: string; injections: Array<{ agentType: string; agentName: string; text: string }> };`
  - `export function useAgentInjectionReview()`
- Behavior:
  - Uses `useGenerate()` (`generate`), local `request: AgentInjectionReviewRequest | null`, `drafts: Record<string, string>`.
  - Listens on `window` for `"marinara:agent-injection-review"` (`CustomEvent<AgentInjectionReviewRequest>`).
  - Validates `detail?.chatId` and `Array.isArray(detail.injections)`, and ignores events where `detail.chatId !== useChatStore.getState().activeChatId`.
  - On match: sets `request` and initializes `drafts` from `Object.fromEntries(detail.injections.map((i) => [i.agentType, i.text]))`.
  - `onDraftChange(agentType, text)`: updates `drafts[agentType]`.
  - `onClose()`: resets `request` to `null` and `drafts` to `{}`.
  - `onContinue()`: if `request` exists, builds `overrides` mapping each injection to `{ agentType, agentName, text: drafts[agentType] ?? text }`, clears `request` and `drafts`, and calls `void generate({ chatId: request.chatId, connectionId: null, agentInjectionOverrides: overrides })`.
  - Returns `{ request, drafts, onDraftChange, onContinue, onClose }`.

### 3. `src/features/modes/roleplay/hooks/use-roleplay-transcript-scroll.ts`

- Exports `export function useRoleplayTranscriptScroll(options)`.
- Options:
  - `activeChatId: string`
  - `messages: MessageWithSwipes[] | undefined`
  - `pageCount: number`
  - `hasNextPage: boolean`
  - `isFetchingNextPage: boolean`
  - `fetchNextPage: () => void`
  - `isStreaming: boolean`
  - `totalMessageCount: number`
  - `messageOffset: number`
  - `messageIdByOrderIndex: Map<number, string>`
- Returns `{ scrollRef, messagesEndRef, handleLoadMore }`.
- Subscriptions & refs:
  - Subscribes to `useChatStore` for `streamBuffer` (`state.streamBuffers.get(activeChatId) ?? state.streamBuffer`), `thinkingBuffer` (`state.thinkingBuffers.get(activeChatId) ?? state.thinkingBuffer`), and `gotoRequest`.
  - Tracks `prevScrollHeightRef`, `isLoadingMoreRef`, `isNearBottomRef` (initial `true`), `userScrolledAwayRef` (initial `false`), `lastScrollTopRef`, `userScrolledAtRef`, `forcedBottomScrollRef` (`{ requestedAt: number; behavior: ScrollBehavior } | null`), `openedAtBottomChatIdRef`, `followedTailMessageIdRef`.
- Scroll listener (`scrollRef.current`):
  - Passive `scroll`, `wheel`, `touchmove` listeners.
  - On `scroll`: reads `readTranscriptScrollMetrics(element)` and passes to `resolveTranscriptScrollState({ metrics, lastScrollTop, wasUserScrolledAway, userScrolledAt, isStreaming })` from `../../shared/chat-ui`, updating the 4 refs.
  - On `wheel`/`touchmove`: when `isStreaming`, sets `userScrolledAwayRef.current = true` and `userScrolledAtRef.current = Date.now()`.
  - When `!isStreaming`, resets `userScrolledAwayRef.current = false`.
- `CHAT_SCROLL_TO_BOTTOM_EVENT` listener on `window`:
  - Matches `detail?.chatId === activeChatId`.
  - Records `forcedBottomScrollRef.current = { requestedAt: Date.now(), behavior: detail.behavior ?? "auto" }`, sets `userScrolledAwayRef.current = false`, `isNearBottomRef.current = true`, and runs `scheduleTranscriptBottomLock` calling `scrollToMessagesBottom(behavior)` (if `behavior === "smooth"`, uses `element.scrollTo({ top: element.scrollHeight, behavior })`, else `scrollTranscriptToBottom(element)`).
- Initial open-at-bottom `useLayoutEffect`:
  - If `openedAtBottomChatIdRef.current !== activeChatId && messages?.length && !isLoadingMoreRef.current` and `scrollRef.current` exists, schedules `scheduleTranscriptScrollWrite` that scrolls to bottom, sets `isNearBottomRef = true`, `userScrolledAwayRef = false`, `openedAtBottomChatIdRef = activeChatId`, `followedTailMessageIdRef = newestMsgId`.
- Tail-follow `useLayoutEffect`:
  - Skips while `isLoadingMoreRef.current` is true.
  - Considers `forcedBottomScroll` fresh if `Date.now() - forcedBottomScroll.requestedAt < 5000`; clears stale one.
  - Calls `shouldFollowTranscriptBottom({ hasFreshForcedBottomScroll, isNearBottom, isOptimisticTail: !!newestMsgId?.startsWith("__optimistic_"), isStreamingWithUserTail: isStreaming && newestMsgRole === "user", tailMessageChanged: !!newestMsgId && followedTailMessageIdRef.current !== newestMsgId, userScrolledAway })`.
  - Updates `followedTailMessageIdRef.current = newestMsgId`.
  - When `shouldFollowBottom`: clears `forcedBottomScrollRef`, scrolls immediately, sets `isNearBottomRef = true`, `userScrolledAwayRef = false`, and schedules one `requestAnimationFrame` follow-up scroll (unless loading more or user scrolled away), returning cleanup `cancelAnimationFrame`.
- Pagination prepend preservation `useLayoutEffect`:
  - When `isLoadingMoreRef.current && scrollRef.current && !isFetchingNextPage`, calls `scheduleTranscriptScrollWrite` -> `preserveTranscriptScrollAfterPrepend(element, prevScrollHeightRef.current)` and clears `isLoadingMoreRef.current = false`.
- `handleLoadMore`:
  - Guards `scrollRef.current && hasNextPage && !isFetchingNextPage`, records `prevScrollHeightRef.current = readTranscriptScrollMetrics(scrollRef.current).scrollHeight`, sets `isLoadingMoreRef.current = true`, calls `fetchNextPage()`.
- `gotoRequest` effect:
  - Active when `gotoRequest?.chatId === activeChatId` and `messages` is defined.
  - If `totalMessageCount > 0 && gotoRequest.messageNumber > totalMessageCount`: calls `toast.error(\`Message #${targetNumber} doesn't exist. This chat has ${totalMessageCount} messages, so pick a number from 1 to ${totalMessageCount}.\`)`and`clearGotoRequest()`.
  - Computes `targetIndex = targetNumber - 1`. If `targetIndex >= messageOffset`: looks up `messageIdByOrderIndex.get(targetIndex)`; if absent clears request; otherwise in `requestAnimationFrame` queries `[data-message-id="${CSS.escape(targetId)}"]`, calls `scrollIntoView({ behavior: "smooth", block: "center" })`, sets `userScrolledAwayRef.current = true`, and calls `clearGotoRequest()`.
  - Else if `hasNextPage && !isFetchingNextPage`: saves `prevScrollHeightRef`, sets `isLoadingMoreRef = true`, calls `fetchNextPage()`. Else if `!hasNextPage`, clears request.

### 4. `src/features/modes/roleplay/components/RoleplayHUDInlineEdit.tsx`

- Exports `export function InlineEdit({ value, onSave, placeholder, className, scrollOnHover = false })`.
- Behavior:
  - Desktop click enters edit mode immediately (`draft = value`, `editing = true`, focuses input).
  - Touch (`onTouchStart` sets `isTouchRef = true`): single tap shows `InlinePreviewPortal` (`showTip = true`) for `2500ms` (with marquee class `roleplay-hud-scroll-track--active` if `scrollOnHover`); double tap within `350ms` cancels tip and enters edit mode.
  - Input mode: `Enter` or `onBlur` trims `draft`, calls `onSave(trimmed)` if `trimmed !== value`, exits edit mode. `Escape` cancels without saving.
  - Display mode: renders `<button>` with `title={value || undefined}`, `aria-label={value || placeholder}`, text span (when `scrollOnHover && value`, applies `roleplay-hud-scroll-field` and duplicated `roleplay-hud-scroll-track` spans; otherwise `value` or italic placeholder `placeholder ?? "—"`), hover `Pencil` icon, and `<InlinePreviewPortal open={showTip} value={value} anchorRef={buttonRef} />`.
  - `InlinePreviewPortal`: fixed portal into `document.body` (`z-[10000]`, `data-roleplay-inline-preview`), updates position via `useLayoutEffect`, `ResizeObserver` (when available), `resize`, and capturing passive `scroll`.

### 5. `src/features/modes/roleplay/components/RoleplayHUDWidgetShell.tsx`

- Exports:
  - `MOBILE_HUD_BTN`: string class constant for mobile strip HUD buttons.
  - `WIDGET`: string class constant for `w-10 h-10` desktop / auto-sized mobile HUD widget buttons.
  - `DeferredHUDPanelFallback({ label }: { label: string })`: centered muted `text-[0.625rem]` loading placeholder.
  - `TrackerPanelToggleButton({ onToggle }: { onToggle: () => void })`: button with `data-tracker-panel-toggle="roleplay-hud"`, `title="Show Tracker Panel"`, `aria-label="Show Tracker Panel"`, `<TrackerPanelIcon size="1.25rem" strokeWidth={1.95} className="shrink-0" />`, `<span className="sr-only">Tracker Panel</span>`.
  - `getWidgetPreviewFontSize(label: string, min = 3.5, max = 6, widthFactor = 60): number`: splits `label` on `/\s+/`, finds longest word length (min 1), returns `Math.max(min, Math.min(max, widthFactor / Math.max(longestWord, 1)))`.
  - `useCyclingWidgetIndex(itemCount: number, intervalMs = 3000)`: uses `usePageActivity()`, cycles `cycleIdx` and increments `animKey` every `intervalMs` while `itemCount > 1 && isPageActive`, resets if `cycleIdx >= itemCount`, returns `{ animKey, cycleIdx }`.
  - `useWidgetPopoverController(layout: HudPosition)`: manages `open`, `buttonRef`, `close`, `toggle`, `setOpen`, and `placement` (`layout === "left" ? "right" : layout === "right" ? "left" : "bottom"`).
  - `WidgetPopover({ open, onClose, anchorRef, placement = "bottom", children, className })`: portals into `document.body` when `open`, computes fixed coordinates (`right`: `rect.right + 4`, `left`: `rect.left - width - 4`, `bottom`: `rect.bottom + 4` with mobile `<768px` horizontal centering; clamps inside `8px` margin), recomputes on capture `scroll` + `resize`, closes via `requestAnimationFrame(() => onClose())` on outside `mousedown`.

### 6. `src/features/modes/roleplay/components/RoleplayHUDPanelPrimitives.tsx`

- Exports:
  - `EMPTY_STATE = "text-[0.625rem] text-[var(--muted-foreground)]/60 text-center py-1"`
  - `TrackerSectionRefresh({ agentType, onRerunSingleTracker, busy, title })`: returns `null` if `!onRerunSingleTracker`; otherwise renders refresh button calling `onRerunSingleTracker(agentType)` (`event.preventDefault()`), `disabled={busy}`, `title`/`aria-label` defaulting to `` `Re-run ${agentType} only` ``, spinning `RefreshCw` when `busy`.
  - `PersonaStatusField({ value, onSave })`: violet-tinted box labeled `Current Status` with `Sparkles` icon and `<InlineEdit value={value} onSave={onSave ?? (() => {})} placeholder="Status not tracked" scrollOnHover />`.
  - `LabeledEdit({ label, value, onSave })`: row with fixed-width muted `label` (`w-10 shrink-0`) and `<InlineEdit value={value} onSave={onSave} placeholder="—" scrollOnHover />`.
  - `WorldFieldRow({ icon, label, value, onSave, accent })`: click-to-edit row with icon, uppercase label, and either `<input>` (focuses on edit, commits trimmed non-empty changed value on `Enter`/`onBlur`, cancels on `Escape`) or clickable value button (`value || \`Set ${label.toLowerCase()}…\``) plus hover `Pencil` button (`title`/`aria-label` `Edit ${label.toLowerCase()}`).

### 7. `src/features/modes/roleplay/components/RoleplayHUDTrackerSectionLayout.ts`

- Exports:
  - `export type TrackerSectionLayout = "combined" | "panel";`
  - `export type TrackerRetryControls = { onRerunSingleTracker?: (agentType: string) => void; isTrackerRetryBusy?: boolean };`
  - `sectionPadding(layout)`: `"p-2"` for `"combined"`, `""` for `"panel"`.
  - `headerClass(layout)`: `"flex items-center justify-between px-1 pb-1"` for `"combined"`, `"flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5"` for `"panel"`.
  - `bodyClass(layout, spacing)`: `spacing` for `"combined"`, `cn("p-2", spacing)` for `"panel"`.
  - `emptyClass(layout)`: `EMPTY_STATE` for `"combined"`, `cn(EMPTY_STATE, "py-2")` for `"panel"`.

### 8. `src/features/modes/roleplay/components/RoleplayHUDStatControls.tsx`

- Exports `export function StatBarEditable({ stat, onUpdateName, onUpdateValue, onUpdateMax, onRemove })`.
- Uses `getTrackerStatPercent(stat)` and `getFiniteNumberInputValue`.
- Renders editable name (`InlineEdit` with placeholder `"Stat name"` if `onUpdateName` is provided, else `<span>`), numeric `value` / `max` inputs updating via `getFiniteNumberInputValue(event.currentTarget.valueAsNumber, current)`, optional remove button (`title="Remove stat"`, `aria-label={\`Remove ${stat.name || "stat"}\`}`, visible on hover/focus/mobile), and progress bar (`width: ${pct}%`, `backgroundColor: stat.color || "#8b5cf6"`).

### 9. `src/features/modes/roleplay/components/RoleplayHUDQuestControls.tsx`

- Exports `export function QuestCardEditable({ quest, onUpdate, onRemove })`.
- Uses `addQuestObjective`, `removeQuestObjective`, `toggleQuestObjectiveCompletion`, `updateQuestObjectiveText` from `../../../runtime/world-state/index`.
- Header row:
  - Complete toggle button (`title`: `"Mark incomplete"` / `"Mark complete"`, `aria-label`: `"Mark quest incomplete"` / `"Mark quest complete"`), `CheckCircle2` when completed else `Target`.
  - `InlineEdit` for `quest.name` (line-through + opacity-50 when completed, placeholder `"Quest name"`).
  - Completed count `${completed}/${total}` when `total > 0`.
  - Remove quest button (`title="Remove quest"`, `aria-label={\`Remove ${quest.name || "quest"}\`}`).
- When `!quest.completed`: lists each objective with completion toggle (`aria-label`: `"Mark objective incomplete"` / `"Mark objective complete"`), `InlineEdit` for `objective.text` (placeholder `"Objective"`), hover remove button (`aria-label="Remove objective"`), and `+ objective` add button.

### 10. `src/features/modes/roleplay/components/RoleplayHUDCharactersTrackerSection.tsx`

- Exports `export function CharactersTrackerSection({ characters, onUpdate, chatId, layout = "panel", onRerunSingleTracker, isTrackerRetryBusy })`.
- Uses `useTrackerCharacterAvatarActions({ chatId, characters, onUpdateCharacters: onUpdate, agentConfigLookupEnabled: layout === "panel" })` and list edit helpers (`appendTrackerListItem`, `createManualPresentCharacter({ emoji: "👤" })`, `removeTrackerListItem`, `replaceTrackerListItem`, `TRACKER_SECTION_AGENT_TYPES.characters`).
- Header: `Characters (${characters.length})` in `"combined"` layout, `"Present Characters"` in `"panel"` layout; `TrackerSectionRefresh` (`title="Re-run character tracker only"`); in `"panel"` layout when `canToggleAutoGenerateCharacterAvatars`, renders Auto avatar toggle button (`title="Auto-generate avatars: ON/OFF"`); `+ Add` button.
- Empty state: `"No characters in scene"`.
- Character cards (`key={char.characterId ?? idx}`):
  - Avatar: in `"combined"` layout renders `InlineEdit` for `char.emoji || "👤"`; in `"panel"` layout renders avatar upload trigger button (`AvatarImage` with `title="Change avatar"` when `char.avatarPath`, else `ImagePlus` with `title="Upload avatar"`), wired to a hidden `<input type="file" accept="image/*" />`.
  - Editable name (`placeholder="Name"`), remove button (`title="Remove character"`).
  - 2-column grid of `LabeledEdit` fields: `Mood`, `Look` (`appearance`), `Outfit`, `Thinks` (`thoughts`) — empty `appearance`/`outfit`/`thoughts` saved as `null`.
  - Optional `char.stats` list rendered with `StatBarEditable` (updating `value` and `max`).

### 11. `src/features/modes/roleplay/components/RoleplayHUDPersonaTrackerSection.tsx`

- Exports `export function PersonaTrackerSection({ stats, onUpdate, status = "", onUpdateStatus, layout = "panel", onRerunSingleTracker, isTrackerRetryBusy })`.
- Uses `replaceTrackerListItem`, `removeTrackerListItem`, `TRACKER_SECTION_AGENT_TYPES.persona`.
- `"panel"` layout: `PersonaStatusField` in a bordered top box, header `"Persona Stats"` + `TrackerSectionRefresh` (`title="Re-run persona tracker (stats + inventory)"`), body mapping `stats` to `StatBarEditable` with `onUpdateName`, `onUpdateValue`, `onUpdateMax`, and `onRemove`.
- `"combined"` layout: `PersonaStatusField`, header `"Persona Stats"` + `TrackerSectionRefresh`, empty state `"No stats tracked"`, `StatBarEditable` list with `onUpdateName`, `onUpdateValue`, `onUpdateMax` (no `onRemove`).

### 12. `src/features/modes/roleplay/components/RoleplayHUDInventoryTrackerSection.tsx`

- Exports `export function InventoryTrackerSection({ items, onUpdate, layout = "panel" })`.
- Uses `appendTrackerListItem`, `createManualInventoryItem`, `removeTrackerListItem`, `replaceTrackerListItem`, `getFiniteNumberInputValue`.
- Header: `Inventory (${items.length})` + `+ Add`.
- Empty state: `"Inventory empty"`.
- Item rows: `Package` icon, `InlineEdit` for `item.name` (`placeholder="Item name"`), numeric quantity `<input type="number" title="Quantity" />` clamped with `{ min: 0 }`, remove button (`title="Remove item"`, `aria-label={\`Remove ${item.name || "item"}\`}`).

### 13. `src/features/modes/roleplay/components/RoleplayHUDQuestsTrackerSection.tsx`

- Exports `export function QuestsTrackerSection({ quests, onUpdate, layout = "panel", onRerunSingleTracker, isTrackerRetryBusy })`.
- Header: `Quests (${quests.length})`, `TrackerSectionRefresh` (`TRACKER_SECTION_AGENT_TYPES.quests`, `title="Re-run quest tracker only"`), `+ Add`.
- Empty state: `"No active quests"`.
- Maps quests (`key={quest.questEntryId || idx}`) to `QuestCardEditable`.

### 14. `src/features/modes/roleplay/components/RoleplayHUDCustomTrackerSection.tsx`

- Exports `export function CustomTrackerSection({ fields, onUpdate, layout = "panel", onRerunSingleTracker, isTrackerRetryBusy })`.
- Header: `Custom (${fields.length})` in `"combined"` or `Custom Tracker (${fields.length})` in `"panel"`, `TrackerSectionRefresh` (`TRACKER_SECTION_AGENT_TYPES.custom`, `title="Re-run custom tracker only"`), `+ Add`.
- Empty state: `"No fields tracked"` in `"combined"`, `"No fields tracked - add one above"` in `"panel"`.
- Field rows: `SlidersHorizontal` icon, `InlineEdit` for `field.name` (`placeholder="Field name"`), `=`, `InlineEdit` for `field.value` (`placeholder="Value"`), remove button (`title="Remove field"`).

### 15. `src/features/modes/roleplay/components/RoleplayHUDPanels.tsx`

- Exports 6 panel components:
  - `CombinedPlayerPanel`: header `"Trackers"` with `Swords` icon + close `X` button; scrollable container `max-h-[min(calc(75vh-2rem),30rem)] divide-y` conditionally rendering `PersonaTrackerSection`, `CharactersTrackerSection`, `InventoryTrackerSection`, `QuestsTrackerSection`, `CustomTrackerSection` all with `layout="combined"`.
  - `PersonaStatsPanel`: thin wrapper rendering `PersonaTrackerSection` (maps `bars` -> `stats`).
  - `CharactersPanel`: thin wrapper rendering `CharactersTrackerSection`.
  - `InventoryPanel`: thin wrapper rendering `InventoryTrackerSection`.
  - `QuestsPanel`: thin wrapper rendering `QuestsTrackerSection`.
  - `CustomTrackerPanel`: thin wrapper rendering `CustomTrackerSection`.

### 16. `src/features/modes/roleplay/components/RoleplayHUDTrackerWidgets.tsx`

- Lazy-loads all 5 panels from `./RoleplayHUDPanels`.
- Exports 5 HUD widget buttons wrapping `useWidgetPopoverController(layout)` + `WidgetPopover` + `Suspense`:
  - `CharactersWidget`: `title="Present Characters"`; shows up to 3 character emojis + `+{n - 3}` overflow or `Users` icon; popover `w-72 max-h-80 overflow-y-auto` -> `CharactersPanel`.
  - `PersonaStatsWidget`: `title="Persona Stats"`; shows miniature stat bars via `getTrackerStatPercent` or `BarChart3` icon plus mobile-only `"Persona"` label; popover `w-60 max-h-80 overflow-y-auto` -> `PersonaStatsPanel`.
  - `CustomTrackerWidget`: `title="Custom Tracker"`; cycles fields with `useCyclingWidgetIndex(fields.length)` and `getWidgetPreviewFontSize`, rendering `${name}: ${value}` (or `name`) or `SlidersHorizontal`; popover `w-72 max-h-80 overflow-y-auto` -> `CustomTrackerPanel`.
  - `InventoryWidget`: `title="Inventory"`; cycles items with `useCyclingWidgetIndex(items.length)` and `getWidgetPreviewFontSize`, rendering `${name} ×${quantity}` (when `quantity > 1`) or `name`, or `Package` icon; popover `w-64 max-h-80 overflow-y-auto` -> `InventoryPanel`.
  - `QuestsWidget`: `title="Active Quests"`; picks last incomplete quest's first incomplete objective and renders scrolling marquee (`widget-scroll-text`) or `Scroll` icon; popover `w-72 max-h-96 overflow-y-auto` -> `QuestsPanel`.

### 17. `src/features/modes/roleplay/components/RoleplayHUDPlayerWidget.tsx`

- Lazy-loads `CombinedPlayerPanel` from `./RoleplayHUDPanels`.
- Exports `CombinedPlayerWidget`: `title="Player & Tracker"`, `Swords` icon + desktop-only `"Tracker"` label, opens `WidgetPopover` (`w-80 max-h-[min(75vh,32rem)]`) rendering `CombinedPlayerPanel`.

### 18. `src/features/modes/roleplay/components/RoleplayHUDActionsGroup.tsx`

- Lazy-loads `RoleplayHUDActionsMenu` from `./roleplay-hud-actions-menu`.
- Exports `ActionsGroup(props)`.
- Subscribes to `useUIStore` (`echoChamberOpen`, `toggleEchoChamber`), `useAgentStore` (`echoMessages`), `useCustomAgentRuns(chatId, agentsOpen)`.
- Computes `generatedAgentCount` as count of unique IDs across `thoughtBubbles.map(b => b.agentId)`, `customAgentRuns.map(run => run.agentType?.trim() || run.agentId?.trim() || run.id?.trim() || "custom-agent")`, plus `"echo-chamber"` if `echoMessages.length > 0`.
- Button: shows spinning `Loader2` when `isAgentProcessing` else `Sparkles`, desktop badge for `generatedAgentCount > 0`, amber badge for `failedAgentTypes.length > 0`, descriptive `title` starting with `"Agents & Actions"`.
- Dropdown portal: fixed `z-[9999]`, `w-72 max-w-[calc(100vw-1rem)] max-h-80 overflow-y-auto`, flips above button if bottom would overflow viewport (`320px` estimate), updates on `resize`/capture `scroll` via rAF, closes on outside `mousedown` or `Escape`. Renders `RoleplayHUDActionsMenu` inside `Suspense`.

### 19. `src/features/modes/roleplay/components/hud-world/CombinedWorldPanel.tsx`

- Exports `CombinedWorldPanelProps` and `CombinedWorldPanel`.
- Header: `"World State"`, `TrackerSectionRefresh` (`TRACKER_SECTION_AGENT_TYPES.world`, `title="Re-run world state tracker"`), close `X` button (`aria-label="Close"`, `title="Close"`).
- Renders 5 `WorldFieldRow` entries separated by dividers:
  1. `Location` (`MapPin`, accent `getLocationPinColor(location)`)
  2. `Date` (`Calendar`, accent `"text-sky-300"`)
  3. `Time` (`Clock`, accent `"text-amber-300"`)
  4. `Weather` (emoji from `getWeatherEmoji(weather)`, accent `"text-cyan-300"`)
  5. `Temperature` (`Thermometer`, accent `getTemperatureColor(temperature)`)

### 20. `src/features/modes/roleplay/components/hud-world/CombinedWorldWidget.tsx`

- Lazy-loads `CombinedWorldPanel` from `./CombinedWorldPanel`.
- Exports `CombinedWorldWidgetProps` and `CombinedWorldWidget`.
- Uses `getLocationPinColor`, `getWorldDateDisplay`, `getWorldTimeDisplay`, `getWeatherEmoji`, `parseTemperatureValue`, `getTemperatureKeywordHint`, `getTemperatureGaugeDisplay`, `getTemperatureColor` from `../../../../runtime/world-state/index`.
- Button (`title="World State"`, `aria-label="World State"`, `aria-expanded={open}`):
  - `MapPin` colored by `locationColor`.
  - Inline SVG calendar icon (`data-world-icon="calendar"`) displaying day text when `dateDisplay.kind === "calendar"`.
  - Inline SVG analog clock icon (`data-world-icon="clock"`) with `data-clock-hand="hour"` and `data-clock-hand="minute"` rotated to parsed time (default `12:15` dimmed with `opacity-60` when unparsed).
  - Weather emoji span.
  - Inline SVG thermometer icon (`data-world-icon="thermometer"`) filled by `temperatureDisplay.percent` / `temperatureDisplay.color` (dimmed `opacity-45` when neither numeric nor keyword hint), plus numeric `temperatureDisplay.label` when `parsedTemperature !== null`.
- Opens `WidgetPopover` (`w-72`) containing `CombinedWorldPanel` in `Suspense`.

### 21. `src/features/modes/roleplay/components/AgentInjectionReviewModal.tsx`

- Exports `AgentInjectionReviewModal({ request, drafts, onDraftChange, onContinue, onClose })`.
- Renders `<Modal open onClose={onClose} title="Writer Agent Review" width="max-w-3xl">`.
- Intro text: `"Edit the writer guidance before the main reply starts."`.
- Scrollable list (`max-h-[55dvh]`) of `request.injections`, each showing `injection.agentName`, `injection.agentType`, and a monospace `<textarea rows={6} spellCheck={false} value={drafts[injection.agentType] ?? injection.text} onChange={...} />`.
- Footer buttons: `Close` (calls `onClose`) and `Continue` (calls `onContinue`).

### 22. `src/features/modes/roleplay/components/ChatRoleplayPanels.tsx`

- Exports `AuthorNotesPanel({ chatId, chatMeta, isMobile, onClose })`.
- Reads from `chatMeta`:
  - `authorNotes` (string, default `""`)
  - `authorNotesDepth` (non-negative truncated integer, default `4`)
  - `authorNotesInterval` (non-negative truncated integer, default `1`)
  - `authorNotesRole` (`"system" | "user" | "assistant"`, default `"system"`)
- Keeps local state for `notes`, `depthStr`, `intervalStr` synchronized when `chatMeta` values change.
- **Critical unmount flush:** Because clicking outside a popover fires `mousedown` and unmounts the panel before `onBlur` runs, an unmount cleanup effect keyed on `[chatId]` compares `latestRef.current` against `baselineRef.current` and calls `updateMeta.mutate({ id: capturedChatId, authorNotes, authorNotesDepth, authorNotesInterval })` if any changed.
- UI:
  - Header `"Author's Notes"` with `PenLine` icon and mobile-only close `X` button.
  - Explanation copy, 4-row `<textarea>` saving on `onBlur`.
  - `"Injection Depth"` numeric text input (strips non-digits, saves `authorNotes` + `authorNotesDepth` on blur) + depth hint (`Depth 0 = end of conversation, 4 = four messages from the end.`).
  - `"Every"` numeric text input (`aria-label="Insert every this many messages"`, saves `authorNotesInterval` on blur), `"messages, as"`, `<select aria-label="Author's Notes role">` with `System`/`User`/`Assistant` options saving `authorNotesRole` immediately on change, plus interval hint.

### 23. `src/features/modes/roleplay/components/CyoaChoices.tsx`

- Exports `CyoaChoices({ messages }: { messages?: Message[] })`.
- Connects to `useAgentStore` (`cyoaChoices`, `cyoaChoicesChatId`, `setCyoaChoices`, `clearCyoaChoices`), `useGenerate` (`generate`, `retryAgents`), `useChatStore` (`activeChatId`, `isStreaming`), `useUIStore` (`impersonateCyoaChoices`), `useUpdateMessageExtra(activeChatId)`.
- Persisted hydration:
  - Extracts `cyoaChoices` from the last assistant message's `extra` (handles both JSON string and object).
  - Resets edit state on chat change or empty `activeChatId`.
  - Waits when `messages === undefined` (only clearing stale choices from another chat when switching).
  - While `isStreaming`: clears only on chat switch, otherwise leaves live choices alone.
  - Hydrates persisted choices when present; preserves live choices already matching `activeChatId`; avoids re-clearing once hydrated for `activeChatId`.
- Actions:
  - Clicking a choice clears choices and calls `generate({ chatId: activeChatId, connectionId: null, userMessage: text })` — or when `impersonateCyoaChoices` is enabled, passes `impersonate: true` plus configured `impersonatePresetId`, `impersonateConnectionId`, `impersonateBlockAgents`, and trimmed `impersonatePromptTemplate` from `useUIStore.getState()`.
  - `Re-roll` calls `retryAgents(activeChatId, ["cyoa"])` with busy spinner (`Rolling`).
  - `Edit` opens inline editor for each choice's `label` and `text`; `Save Choices` normalizes (`label` fallback `Choice ${i + 1}`, drops empty `text`), updates store, and awaits `updateMessageExtra.mutateAsync({ messageId, extra: { cyoaChoices: normalized } })` when `persistedChoiceState?.messageId` exists.
- Returns `null` when `choices.length === 0`.

### 24. `src/features/modes/roleplay/components/ContextInjectionPanel.tsx`

- Exports:
  - `normalizeVisibleContextInjections(raw: unknown): Array<{ agentType: string; agentName?: string; text: string }>`
    - Filters `raw` (when array) to objects with string `agentType` and string `text` (preserving optional string `agentName`), excluding retired agent types: `"narrative-craft"`, `"prose-guardian"`, `"director"`, `"secret-plot-driver"`.
  - `ContextInjectionPanel({ chatId, messages, isAgentProcessing, isGenerationBusy = isAgentProcessing, agentConfigs?, enabledAgentTypes? })`
- Behavior:
  - Returns `null` when `!chatId`.
  - Finds the last assistant message in `messages`, parses `extra` (string or object), and reads `normalizeVisibleContextInjections(parsedExtra.contextInjections)`.
  - Syncs `drafts` per `agentType` and collapses expanded accordions whenever `target?.id` changes.
  - Collapsible header (`open` defaults `true`) titled `"Cached prompt injections"`, with `HelpTooltip` (`side="left"`, `wide`) and count pill when `injections.length > 0`.
  - Empty states: `"No assistant message loaded yet."` when no assistant target; `"No cached injections on this assistant message yet."` when empty.
  - Per-injection row:
    - Expand/collapse button showing label (`agentName?.trim() || BUILT_IN_AGENTS name || agentType`) + unsaved dirty dot.
    - Re-run button (hidden for `"knowledge-retrieval"` and `"knowledge-router"`): calls `retryAgents(chatId, [agentType], { forMessageId: target.id })` and invalidates `chatKeys.messages(chatId)`.
    - Save button: calls `updateExtra.mutate({ messageId: target.id, extra: { contextInjections: list } })` with checkmark feedback once saved.
    - When expanded: monospace `<textarea rows={4} spellCheck={false} />` bound to `drafts[agentType]`.
