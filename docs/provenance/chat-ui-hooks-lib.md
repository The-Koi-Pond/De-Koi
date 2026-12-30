# Shared Chat-UI Hooks, Lib, and Types Clean-Room Specification (`#1580`)

This specification defines the behavioral, state-management, and type contracts for the 16 shared `chat-ui` hooks, utility libraries, and barrel/type modules under `src/features/modes/shared/chat-ui/`.

## Scope (16 files)

### Group A — Types, Barrel & Core Surface/Timeline Hooks (6 files)

1. `src/features/modes/shared/chat-ui/types.ts`
2. `src/features/modes/shared/chat-ui/index.ts`
3. `src/features/modes/shared/chat-ui/hooks/use-chat-timeline-actions.ts`
4. `src/features/modes/shared/chat-ui/hooks/use-chat-surface-data.ts`
5. `src/features/modes/shared/chat-ui/hooks/use-chat-transcript-shortcuts.ts`
6. `src/features/modes/shared/chat-ui/hooks/use-chat-overlays.ts`

### Group B — Metadata/Sprite/TTS Hooks & Chat-UI Lib Helpers (10 files)

7. `src/features/modes/shared/chat-ui/hooks/use-sprite-metadata-state.ts`
8. `src/features/modes/shared/chat-ui/hooks/use-chat-metadata-sync.ts`
9. `src/features/modes/shared/chat-ui/hooks/use-chat-tts-autoplay.ts`
10. `src/features/modes/shared/chat-ui/lib/transcript-render-window.ts`
11. `src/features/modes/shared/chat-ui/lib/transcript-scroll-geometry.ts`
12. `src/features/modes/shared/chat-ui/lib/prompt-snapshot.ts`
13. `src/features/modes/shared/chat-ui/lib/echo-chamber-messages.ts`
14. `src/features/modes/shared/chat-ui/lib/chat-settings-metadata.ts`
15. `src/features/modes/shared/chat-ui/lib/schedule-availability-summary.ts`
16. `src/features/modes/shared/chat-ui/lib/chat-settings-character-search.ts`

## Global Constraints

- Never import `useMutation` directly from `@tanstack/react-query` (use hooks from catalog/shared).
- Strict `knip` hygiene: export only the exact public API specified below.
- Must pass all existing tests under `src/features/modes/shared/chat-ui/`.

---

## Detailed File Specifications

### 1. `types.ts`

- Re-export `type { CharacterMap, PersonaInfo } from "../../../runtime/visuals/types"`.
- Export `type PeekPromptData` (`messages`, optional `previewMessages`, `parameters: unknown`, optional `promptPresetId`, `contextAttribution`, `source?: "cached" | "live_preview" | "raw_messages"`, `exact?: boolean`, `generationInfo` with model/provider/sampling/tokens/durationMs/finishReason, `agentNote`, `loading`, `error`, `budget?: PromptBudgetEstimate`).
- Export `type PeekPromptOptions` (`forCharacterId`, `messageId`, `promptSnapshot`, `message`, `userMessage`, `attachments`).
- Export `type RegenerateOptions` (`chatId`, `skipTouchConfirm`, `forCharacterId`, `propagateErrors`, `continueResponse`).
- Export `type MessageWithSwipes` (`Message & { swipes?: Array<Pick<MessageSwipe, "content" | "extra" | "characterId"> & { id?: string }>; swipePreviews?: Array<Pick<MessageSwipe, "content" | "characterId"> & { id?: string }> }`).
- Export `type ExpressionAvatarResolver = (message: MessageWithSwipes, characterId: string) => string | null`.
- Export `type MessageSelectionToggle = { messageId: string; orderIndex: number; checked: boolean; shiftKey: boolean }`.

### 2. `index.ts`

- Barrel re-exporting:
  - `export * from "./types"`
  - Components: `ChatBranchSelector`, `ChatCommonOverlays`, `{ ChatInput } from "./components/chat-input"`, `chat-message`, `CharacterWebResearchCard`, `GenerationInterruptedStatus`, `CreatorNotesCssInjector`, `EchoChamberPanel`, `GenerationReplayDetailsModal`, `ImagePromptPanel`, `input-button-styles`, `MessageAttachmentImagePreview`, `MessageMemoryIndicators`, `NewChatConnectionGate`, `QuickConnectionSwitcher`, `QuickPersonaSwitcher`, `QuickReplyMenu`, `quick-switcher-mobile`, `MessageReasoningPanel`, `ResolvedAvatarImage`, `SaveMomentAction`, `SlashCommandFeedback`, `{ SummaryPopover } from "./components/summary-popover"`, `SwipeJumpControl`, `MakeFromThisButton`, `CampaignBuildButton`.
  - Hooks: `use-chat-metadata-sync`, `use-chat-overlays`, `use-new-chat-draft`, `use-chat-surface-data`, `use-chat-timeline-actions`, `use-chat-transcript-shortcuts`, `use-chat-tts-autoplay`, `use-edit-and-resend`, `use-jump-to-message`, `use-message-speech`, `use-streaming-tts`, `use-sprite-metadata-state`, `use-fanfic-links`.
  - Libs: `message-thinking`, `message-attachments`, `empty-new-chat`, `prompt-snapshot`, `save-moment`, `chat-input-errors`, `generation-guide-events`, `reply-wait`, `transcript-render-window`, `transcript-scroll-geometry`, `custom-quick-replies`.

### 3. `hooks/use-chat-timeline-actions.ts`

- Export `promptSnapshotToPeekPromptData(value: unknown): PeekPromptData | null` and `useChatTimelineActions(options)`.
- `promptSnapshotToPeekPromptData`:
  - Extracts valid `messages` (`role` trimmed non-empty + `content` non-empty; filters `contextKind` against the 12 allowed kinds; includes optional `displayName` from `displayName || name` and non-empty `images` strings).
  - Reconstructs `previewMessages` using `reconstructPromptSnapshotPreview(snapshot.messages, snapshot.previewMessageRefs, snapshot.previewMessages)`.
  - Returns `null` if `messages.length === 0`.
  - Parses `contextFitDecision` (returns `null` if all arrays empty & token numbers 0) and calls `buildPromptBudgetEstimate({ messages, parameters, contextFitDecision })`.
  - Sets `source: "cached"`, `exact: true`, `agentNote: "This is the cached text prompt saved after provider preparation for the active assistant swipe."`.
- `useChatTimelineActions({ activeChatId, messages, messageIdByOrderIndex, enabledAgentTypes = new Set(), refreshWorldStateOnTimelineChange = false })`:
  - Calls `useRunnerReattach(activeChatId)`.
  - Resets `multiSelectMode`, `selectedMessageIds`, `selectionAnchorIndex`, `peekPromptData` (bumping `peekPromptActionSeq`), and `deleteDialogMessageId` when `activeChatId` changes.
  - Delete flows:
    - `handleDelete(messageId)` opens dialog; computes `deleteDialogCanDeleteSwipe` (`swipeCount > 1`), `deleteDialogActiveSwipeIndex`, `deleteDialogSwipeCount`.
    - `handleDeleteConfirm`, `handleDeleteSwipe`, `handleBulkDelete`: bump `swipeActionSeq`, flush tracker patches (`useTrackerStateStore.getState().flushPatch`), bump `destructiveTimelineActionSeq`, mutate, then schedule idle world-state refresh (`worldStateApi.get(activeChatId)` -> `setTrackerState`, wrapped with `setRefreshingChat`/`clearRefreshingChat`) when `refreshWorldStateOnTimelineChange` is true.
    - `handleDeleteMore`: selects from `deleteDialogMessageId` to the end of `messages` and enters `multiSelectMode`.
  - Multi-select helpers: `handleToggleSelectMessage` (Shift-range support via `selectionAnchorIndex` + `messageIdByOrderIndex`), `handleCancelMultiSelect`, `handleUnselectAllMessages`, `handleSelectAllAboveSelection`, `handleSelectAllBelowSelection`.
  - `handleRegenerate(messageId, options)`:
    - Resolves `targetChatId = options?.chatId?.trim() || activeChatId`. Guards against already streaming on `targetChatId`.
    - On coarse pointer (`window.matchMedia("(pointer: coarse)").matches`) without `skipTouchConfirm`, prompts `showConfirmDialog({ title: "Regenerate Message", message: "Regenerate this message as a new swipe?", confirmLabel: "Regenerate" })`.
    - If `options?.continueResponse`, calls `generate({ chatId: targetChatId, connectionId: null, forCharacterId })`.
    - Otherwise reads `useChatStore.getState().currentInput.trim()`; if `guideGenerations && hasInput`, passes `generationGuide: buildGuidedGenerationInstructionMessage(generationGuide)`, `generationGuideSource: "guide"`, and `onStarted: () => dispatchGenerationGuideUsed({ chatId: targetChatId, text: generationGuide })`. Rethrows only when `options?.propagateErrors` is true.
  - Agent/tracker retries: `handleRetryFailedAgents`, `handleRetryAgent(agentType, options)` (permits `"music-dj"` with `allowDuringGeneration: true` while streaming using `runInBackground: true` and optional `requestedMusicVolume`), `handleRerunTrackers`, `handleRerunSingleTracker`, `handleIllustrate(source)` (`illustratorManualRequest: true`, optional `forMessageId`).
  - `handleSetActiveSwipe(messageId, index)`:
    - Serializes per-message swipe transitions via `pendingSwipeMutationsRef` + `swipeRequestSeqRef`, cancels stale/superseded requests when chat switches, a destructive timeline action happens, or a newer swipe arrives; flushes tracker patches when `refreshWorldStateOnTimelineChange` is true; schedules world-state refresh on success.
  - `handleEdit(messageId, content)`: formats quotes via `formatTextQuotes(content, quoteFormat)`, calls `updateMessage.mutateAsync`, toasts error and rethrows on failure.
  - `handleToggleConversationStart` (`extra: { isConversationStart: !current }`), `handleToggleHiddenFromAI` (`extra: { hiddenFromAI: !current, hiddenFromAi: !current }`).
  - `handleBranch(messageId)`: deduplicates in-flight branch per `messageId`, calls `branchChat.mutateAsync({ chatId: activeChatId, upToMessageId: messageId })`, switches `setActiveChatId(newChat.id)`.
  - `handlePeekPrompt(options)`: awaits any in-flight swipe mutation for `messageId`, prefers saved snapshot (`promptSnapshotForMessage(latestMessage) ?? promptSnapshotToPeekPromptData(options?.promptSnapshot)`), otherwise calls `peekPrompt.mutate` with fallback `agentNote` when `messageId != null`.
  - Memoized selectors: `lastAssistantMessageId`, `latestAssistantMessageForSwipes`, `latestMessageForEdit` (skips `hiddenFromUser === true`), `isGrouped(index)` (groups consecutive messages with same role & characterId, except two user messages with different `personaSnapshot.personaId`).
  - Returns exact 38-key result object (including `closeDeleteDialog`).

### 4. `hooks/use-chat-surface-data.ts`

- Export `useChatSurfaceData({ activeChatId, messagePageSize, fallbackChatMode = "conversation", personaFallback = "active-persona" })`.
- Floors valid `messagePageSize` (fallback `20`).
- Fetches `useChat`, `useChatMessages`, delayed `useChatMessageCount` (enabled 350ms after chat + first page load), `conversationSettingsApi.settings.get` query, related `connectedChat` & `activeSceneChat`, `useChatSurfaceCharacterSummariesByIds` for union of `chatCharIds`, message `characterId`s, and `gameSetupConfig`/`gamePartyCharacterIds`/`gameCharacterCards` IDs, plus `usePersonaSummary(chatPersonaId)` / `useActivePersonaSummary`.
- Clears `activeChatId` to `null` when `chatError instanceof ApiError && chatError.status === 404`; syncs loaded `chat` into `useChatStore.getState().setActiveChat(chat)`.
- Reverses `msgData.pages`, flattens, and filters out legacy generation failure notices (`extra.generationError === true && role === "system"`).
- Builds `characterMap`, `characterNames`, `personaInfo` (concatenating active `altDescriptions`), `chatList` (`[connectedChat, activeSceneChat]`), `connectedChatName`, `gameCharacters`, `totalMessageCount`, `loadedMessageCount`, `messageOffset`, `messageIdByOrderIndex`, `allCharacters`.

### 5. `hooks/use-chat-transcript-shortcuts.ts`

- Export `useChatTranscriptShortcuts(options)`.
- Ignores swipe shortcuts when target matches `input, textarea, select, button, a, [contenteditable="true"], [role="button"], [data-radix-popper-content-wrapper], [data-no-intuitive-swipe]`.
- `ArrowLeft` / `ArrowRight`: when `intuitiveSwipeNavigation && !blocked`, navigates swipes on `latestAssistantMessageForSwipes` (rerolling on `ArrowRight` at last swipe only when `intuitiveSwipeRerollLatest` is true and `!event.repeat`).
- `ArrowUp`: when `editLastMessageOnArrowUp && !blocked`, unmodified non-repeat `ArrowUp` (allowed from empty `<textarea>`, blocked in non-empty textarea / input / select / contenteditable) dispatches `new CustomEvent("marinara:start-edit-message", { detail: { messageId: latestMessageForEdit.id } })`.
- Touch swipe on `touchSurfaceRef`: single-finger horizontal swipe (`|dx| >= 56`, `|dy| <= 44`, `|dx| >= |dy| * 1.35`) triggers `navigateLatestSwipe(deltaX < 0 ? 1 : -1)`.

### 6. `hooks/use-chat-overlays.ts`

- Export `useChatOverlays(activeChatId)`.
- Manages `settingsOpen`, `filesOpen`, `galleryOpen`, `wizardOpen`, `spriteArrangeMode`, `newChatSetupChatId`, `pendingDiscoverySection`.
- Listens to `DISCOVERY_APP_EVENT` for `open-chat-destination` (`chat-settings`, `chat-settings-prompt-preset`, `chat-settings-continuity`, `chat-settings-agents`, `chat-settings-workflow-profile`, `roleplay-context`), opens settings, and uses `MutationObserver` (1000ms timeout) to `scrollIntoView({ block: "start", behavior: "smooth" })` the target section ID.
- Resets `spriteArrangeMode`, `newChatSetupChatId`, `wizardOpen` when `activeChatId` changes.
- Schedules deferred opening of `newChatSetupIntent` (or legacy `shouldOpenSettings`/`shouldOpenWizard`) via `requestAnimationFrame` + `requestIdleCallback` (timeout 350ms, fallback 48ms `setTimeout`), cancelling pending schedules on unmount, chat change, `openSettings()`, or `resumeSetup()`.
- **StrictMode effect-cleanup preservation:** When scheduling the deferred open for a matching `activeChatId`, do NOT clear `newChatSetupIntent` / `shouldOpenWizard` / `shouldOpenSettings` in `useChatStore` until the scheduled callback actually fires and applies the overlay state (`wizardOpen` / `settingsOpen` / `newChatSetupChatId`), OR preserve the pending setup intent across React `<StrictMode>`'s mount → cleanup → remount cycle so that cancelling the first scheduled callback during StrictMode cleanup does not lose the intent before the remount re-schedules and opens the overlay. Once the overlay opens, `newChatSetupIntent` must be `null` and `shouldOpenWizard` / `shouldOpenSettings` must be `false`.
- `finishWizard()` closes wizard and clears `newChatSetupChatId` without opening settings.

### 7. `hooks/use-sprite-metadata-state.ts`

- Export `useSpriteMetadataState({ chat, chatMeta, messages })`.
- Clamps `spriteScale` (`[0.5, 1.75]`, fallback `useUIStore.roleplaySpriteScale`) and `spriteOpacity` (`[0.15, 1]`, fallback `1`).
- Derives `spriteExpressions` from latest assistant message's `extra.spriteExpressions` if non-empty, else `chatMeta.spriteExpressions`.
- Debounces `handleExpressionChange` by 1000ms (unless `options?.immediate`), updating both chat metadata and latest assistant message `extra`.
- Debounces `handleSpritePlacementChange` by 250ms; `handleResetSpritePlacements` clears to `{}` immediately; `handleSetSpritePosition` mirrors custom placements via `mirrorSpritePlacements` when switching left/right; `handleToggleSpritePosition` flips side.

### 8. `hooks/use-chat-metadata-sync.ts`

- Export `useChatMetadataSync({ chat, chatMeta, messages, messagePageCount })` returning `{ chatBackground, updateMeta }`.
- Syncs translation config from `chatMeta` to `useTranslationStore`.
- Clears `useTranslationStore` on chat switch and seeds translations from `messages`.
- Restores `chatBackground` from `chatMeta.background` via `chatBackgroundMetadataToUrl` without overwriting an in-flight local change, and debounces background persistence (`updateMeta.mutate({ id, background })`) by 500ms via `chatBackgroundUrlToMetadata`, cleaning up timers on unmount.

### 9. `hooks/use-chat-tts-autoplay.ts`

- Export `useChatTtsAutoplay({ chatId, mode, messages, characterMap, isStreaming })`.
- Subscribes to `useTTSConfig()` and `useSyncExternalStore(subscribeChatAutoplayHolds, () => chatAutoplayHeld(chatId))`.
- Drives `useStreamingTTS` when `!heldByCall && ttsConfig?.enabled && ttsConfig.autoplayStreaming && modeAutoplay`.
- For non-streaming autoplay, watches `isStreaming` transition `true -> false` (ignoring chat switches and unchanged baseline assistant message snapshot), builds cached voice requests via `buildTTSVoiceRequests` + `withTTSVoiceRequestCacheKeys`, and calls `ttsService.speakSequence(requests, lastMessage.id, { playbackRate: clientSidePlaybackRate(config) })`.

### 10. `lib/transcript-render-window.ts`

- Export `TRANSCRIPT_RENDER_WINDOW_STEP = 80`, `type TranscriptRenderWindow<T>`, and `getTranscriptRenderWindow(messages, options)`. Default `maxMountedMessages = 160`, clamps `startIndex` to `[0, latestStartIndex]`.

### 11. `lib/transcript-scroll-geometry.ts`

- Export `type TranscriptScrollMetrics`, `readTranscriptScrollMetrics`, `type TranscriptScrollStateInput`, `type TranscriptScrollState`, `resolveTranscriptScrollState`, `type TranscriptFollowBottomInput`, `shouldFollowTranscriptBottom`, `type TranscriptWindowRevealInput`, `shouldRevealLatestTranscriptWindow`, `scheduleTranscriptScrollWrite`, `scheduleTranscriptBottomLock`, `scrollTranscriptToBottom`, `transcriptScrollTopAfterBottomInsetGrowth`, `preserveTranscriptScrollAfterPrepend`.
- Exact thresholds: `nearBottomThresholdPx = 150`, `upwardScrollThresholdPx = 10`, `reengageDelayMs = 300`, `frameCount = 2`.

### 12. `lib/prompt-snapshot.ts`

- Export `resolvePromptSnapshotFromExtra(extra, activeSwipeIndex)`. Prefers `generationPromptSnapshotsBySwipe[String(clampedIndex)]`, falls back to `generationPromptSnapshot`, returns `null` if neither present.

### 13. `lib/echo-chamber-messages.ts`

- Export `type EchoMessage = { characterName: string; reaction: string; timestamp: number }`, `readEchoRecord`, `readEchoText`, `normalizeEchoMessages(rows)`. Supports direct `{ characterName, reaction }` rows and nested `resultData.reactions` / `result_data.reactions` arrays (parsing JSON strings when needed).

### 14. `lib/chat-settings-metadata.ts`

- Export `type ChoiceSelections`, `type TranslationProvider`, `type ScopedRegexModeValue`, `interface ScheduleBlock`, `interface ConversationRoutine`, `type CharacterRoutineMap`, `metadataString`, `metadataStringArray`, `metadataNumber`, `normalizeScheduleBlocks`, `metadataCharacterSchedules`, `metadataCharacterRoutines`, `metadataChoiceSelections`, `metadataTranslationProvider`, `metadataScopedRegexMode`.
- Clamps `inactivityThresholdMinutes` to `[15, 360]` (default `120`), `talkativeness` to `[0, 100]` (default `50`), optional `idleResponseDelayMinutes` / `dndResponseDelayMinutes` to `[0, 120]`.

### 15. `lib/schedule-availability-summary.ts`

- Export `type AvailabilityKey = "available" | "delayed" | "busy" | "unavailable"`, `availabilityKeyForStatus`, `availabilityLabelForKey`, `summarizeCharacterAvailability(schedule, now = new Date())`. Handles overnight wrap-around blocks (`start > end`) carrying over from previous day.

### 16. `lib/chat-settings-character-search.ts`

- Export `type DrawerCharacter`, `mergeDrawerCharacters(...sources)`, `characterSearchValues(character)`, `splitSearchTerms(value)`, `searchValuesMatchTerms(values, terms)`.
