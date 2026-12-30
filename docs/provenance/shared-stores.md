# Shared Zustand Stores Clean-Room Specification (`#1580`)

This specification defines the exact state, persistence, migration, and action contracts for the 8 Zustand store modules under `src/shared/stores/`.

## Scope (8 files)

### Group A — Chat, Agent, Translation, Gallery & Dialog Stores (5 files)

1. `src/shared/stores/chat.store.ts`
2. `src/shared/stores/agent.store.ts`
3. `src/shared/stores/translation.store.ts`
4. `src/shared/stores/gallery.store.ts`
5. `src/shared/stores/dialog.store.ts`

### Group B — UI Store Model, Persistence & Store Slice (3 files)

6. `src/shared/stores/ui/model.ts`
7. `src/shared/stores/ui/persistence.ts`
8. `src/shared/stores/ui.store.ts`

## Global Constraints

- Strict `knip` hygiene: export only the exact public API specified below.
- Must pass all existing store tests under `src/shared/stores/`, `tests/unit/`, and `src/shared/stores/provenance-tb2a.golden.spec.ts`.
- Preserve all `localStorage` keys, schema versions, clamping bounds, and migration semantics verbatim so existing user settings and drafts upgrade seamlessly.

---

## Detailed File Specifications

### 1. `src/shared/stores/chat.store.ts`

- Uses `create<ChatState>()(subscribeWithSelector(...))` from `zustand` and `zustand/middleware`.
- Exports `useChatStore`.
- Storage keys:
  - Active chat ID: `"marinara-active-chat-id"`
  - Per-chat input drafts: `"marinara-input-drafts"` (JSON array of `[chatId, text]` pairs from `Map` entries; removed when empty).
- On `localStorage` read/write/remove errors, calls `notifyDraftPersistenceFailure(label, action, error)` from `../lib/draft-persistence-events`:
  - Active chat load: `("active chat selection", "load", error)` -> returns `null`
  - Active chat save/clear: `("active chat selection", id ? "save" : "clear", error)`
  - Drafts load: `("conversation drafts", "load", error)` -> returns `new Map()`
  - Drafts save: `("conversation drafts", "save", error)`
  - `reset()` clear: `("conversation state", "clear", error)`
- Initial state:
  - `activeChatId`: trimmed non-empty value from `"marinara-active-chat-id"` or `null`
  - `activeChat`: `null`, `messages`: `[]`, `isStreaming`: `false`, `streamingChatId`: `null`
  - `assistantPhaseByChatId`: `new Map<string, "thinking" | "updating">()`
  - `streamBuffer`: `""`, `streamBuffers`: `new Map()`, `thinkingBuffer`: `""`, `thinkingBuffers`: `new Map()`
  - `abortControllers`: `new Map<string, AbortController>()`
  - `regenerateMessageId`: `null`, `regenerateMessageIdByChatId`: `new Map()`
  - `streamingCharacterId`: `null`, `streamingCharacterIdByChatId`: `new Map()`
  - `typingCharacterName`: `null`, `generationPhaseByChatId`: `new Map()`, `generationPhaseStartedAtByChatId`: `new Map()`
  - `delayedCharacterInfo`: `null`, `perChatTyping`: `new Map()`, `perChatDelayed`: `new Map()`
  - `voiceNoteRecordingChatIds`: `new Set<string>()`
  - `generationFailures`: `new Map<string, GenerationFailureState>()` (`{ message: string; failedAt: number; providerIssue?: boolean; retryRequest?: Readonly<Record<string, unknown>> | null }`)
  - `swipeIndex`: `new Map<string, number>()`
  - `shouldOpenSettings`: `false`, `shouldOpenWizard`: `false`, `shouldOpenWizardInShortcutMode`: `false`, `newChatSetupIntent`: `null`, `pendingNewChatMode`: `null`
  - `inputDrafts`: loaded from `"marinara-input-drafts"`, `currentInput`: `""`
  - `unreadCounts`: `new Map()`, `chatNotifications`: `new Map()`, `dismissedNotifications`: `new Set()`
  - `gotoRequest`: `null`
- Key action semantics:
  - `setActiveChat(chat)`: sets `activeChat`.
  - `setActiveChatId(id)`:
    - If `id` is truthy, deletes `id` from `unreadCounts`, `chatNotifications`, and `dismissedNotifications` (only cloning maps/sets that contained `id`).
    - Sets `activeChatId: id`, `swipeIndex: new Map()`, and `activeChat: null` when `!id`.
    - When `id !== prev`:
      - If `id` is truthy: restores `typingCharacterName` from `perChatTyping.get(id) ?? null`, `delayedCharacterInfo` from `perChatDelayed.get(id) ?? null`, `hasActiveGeneration = abortControllers.has(id)`, `isStreaming = hasActiveGeneration`, `streamingChatId = hasActiveGeneration ? id : null`, `streamBuffer = hasActiveGeneration ? (streamBuffers.get(id) ?? "") : ""`, `thinkingBuffer = hasActiveGeneration ? (thinkingBuffers.get(id) ?? "") : ""`, `regenerateMessageId = regenerateMessageIdByChatId.get(id) ?? null`, `streamingCharacterId = streamingCharacterIdByChatId.get(id) ?? null`.
      - If `!id`: resets those same active streaming/typing/delayed/buffer/regenerate/character fields to `null`/`false`/`""`.
    - Persists `id` to `localStorage` (`"marinara-active-chat-id"`) or removes it if `!id`.
  - `setMessages`, `addMessage`, `updateLastMessage(content)` (replaces `content` on last message if present).
  - `setStreaming(streaming, chatId?)`:
    - When `streaming` is true: ignores if `chatId && state.activeChatId && state.activeChatId !== chatId`; sets `{ isStreaming: true, streamingChatId: chatId ?? state.activeChatId ?? null }`.
    - When `streaming` is false: ignores if `chatId && state.streamingChatId && state.streamingChatId !== chatId`; sets `{ isStreaming: false, streamingChatId: null }`.
  - `setAssistantPhase(chatId, phase: "thinking" | "updating" | "idle")`: deletes entry on `"idle"`, sets otherwise (no-op if unchanged).
  - `setAbortController(chatId, controller)`: sets or deletes in `abortControllers`.
  - `stopGeneration()`: checks `activeChatId`, then `streamingChatId` in `abortControllers`; if found, aborts and returns. Otherwise aborts the first non-aborted controller in `abortControllers.values()` and returns.
  - `appendStreamBuffer` / `setStreamBuffer` / `clearStreamBuffer` and `appendThinkingBuffer` / `setThinkingBuffer` / `clearThinkingBuffer`:
    - Resolve `targetChatId = chatId ?? state.streamingChatId ?? state.activeChatId ?? ""`.
    - When `!targetChatId`, updates top-level buffer directly (and `clear*` also clears the map).
    - Otherwise updates per-chat map (`set*` deletes on empty text) and updates top-level buffer only if `state.activeChatId === targetChatId`.
  - `setRegenerateMessageId(id, chatId?)` and `setStreamingCharacterId(id, chatId?)`: mirror per-chat map + active top-level field using same `targetChatId` rule.
  - `setTypingCharacterName(name)`: sets `typingCharacterName: name, delayedCharacterInfo: null`.
  - `setDelayedCharacterInfo(info)`: sets `delayedCharacterInfo: info, typingCharacterName: null`.
  - `setGenerationPhase(chatId, phase)`: no-op if unchanged; sets `phase` + `Date.now()` in `generationPhaseStartedAtByChatId` or deletes both when falsy.
  - `setPerChatTyping(chatId, name)`: sets/deletes `perChatTyping`; if `name` truthy, deletes `chatId` from `perChatDelayed`.
  - `setPerChatDelayed(chatId, info)`: sets/deletes `perChatDelayed`; if `info` truthy, deletes `chatId` from `perChatTyping`.
  - `setVoiceNoteRecording(chatId, recording)`: adds/deletes from `voiceNoteRecordingChatIds` (no-op if unchanged).
  - `setGenerationFailure(chatId, failure)`: sets or deletes in `generationFailures`.
  - `clearPerChatState(chatId)`: deletes `chatId` from `perChatTyping`, `perChatDelayed`, `thinkingBuffers`; if `state.activeChatId === chatId`, sets `thinkingBuffer: ""`.
  - `setSwipeIndex(messageId, index)`: sets in `swipeIndex`.
  - New-chat setup intent actions:
    - `setShouldOpenSettings(v, chatId?)`: sets `shouldOpenSettings: v`; if `v && chatId`, creates/preserves `newChatSetupIntent` for `chatId` with `openSettings: true`, preserving `openWizard`/`shortcutMode` if existing intent has same `chatId` (else `false`); if `v` without `chatId`, keeps existing `newChatSetupIntent`; if `!v`, sets `newChatSetupIntent: null`.
    - `setShouldOpenWizard(v, chatId?)`: sets `shouldOpenWizard: v`; if `v && chatId`, sets `openWizard: true`, `openSettings` preserved if same `chatId` else `true`, `shortcutMode` preserved if same `chatId` else `false`; if `v` without `chatId`, keeps existing; if `!v`, sets `openWizard: false` on existing intent if any, else `null`.
    - `setShouldOpenWizardInShortcutMode(v, chatId?)`: sets `shouldOpenWizardInShortcutMode: v`; if `v && chatId`, sets `shortcutMode: true`, `openSettings` preserved if same `chatId` else `true`, `openWizard` preserved if same `chatId` else `true`; if `v` without `chatId`, keeps existing; if `!v`, sets `shortcutMode: false` on existing intent if any, else `null`.
    - `setNewChatSetupIntent(intent)`: sets `newChatSetupIntent`.
    - `consumeNewChatSetupIntent(chatId)`: returns `null` if no intent or `intent.chatId !== chatId`; otherwise clears `newChatSetupIntent: null`, `shouldOpenSettings: false`, `shouldOpenWizard: false`, `shouldOpenWizardInShortcutMode: false`, and returns the consumed intent.
    - `setPendingNewChatMode(mode)`: sets `pendingNewChatMode`.
  - `setInputDraft(chatId, text)` & `clearInputDraft(chatId)`: updates `inputDrafts` (deleting empty text) and persists via `saveDrafts`.
  - `setCurrentInput(text)`: sets `currentInput`.
  - `incrementUnread(chatId)`, `clearUnread(chatId)`, `hydrateUnread(unread, knownChatIds?)`:
    - `hydrateUnread` skips items with `count <= 0` or `state.activeChatId === item.chatId`, updates `unreadCounts`, and adds to `chatNotifications` unless `dismissedNotifications.has(item.chatId)`. When `knownChatIds` is provided, deletes any keys from `unreadCounts` and `chatNotifications` that are not in `known` or not in the hydrated `serverChatIds`.
  - `addNotification(chatId, characterName, avatarUrl, avatarCrop?)`: no-op if `state.activeChatId === chatId` or `dismissedNotifications.has(chatId)`; increments `count`, preserving previous `avatarCrop` if undefined (default `null`).
  - `dismissNotification(chatId)`: removes from `chatNotifications` and adds to `dismissedNotifications`.
  - `requestGotoMessage(chatId, messageNumber)`: sets `gotoRequest: { chatId, messageNumber, token: (state.gotoRequest?.token ?? 0) + 1 }`.
  - `clearGotoRequest()`: sets `gotoRequest: null`.
  - `reset()`: aborts all `abortControllers`, resets all fields to empty/default initial values, removes both `localStorage` keys.

### 2. `src/shared/stores/agent.store.ts`

- Exports `interface PendingCardUpdate`, `interface PendingLorebookUpdate`, and `useAgentStore`.
- Debug compaction constants: `MAX_DEBUG_STRING_LENGTH = 1_500`, `MAX_DEBUG_ARRAY_ITEMS = 20`, `MAX_DEBUG_OBJECT_KEYS = 40`, `MAX_DEBUG_LOG_ENTRIES = 80`.
  - Strings longer than `1_500` become `${value.slice(0, 1500)}\n\n[debug output truncated: ${value.length - 1500} more characters]`.
  - Objects/arrays at `depth >= 3` become `"[debug output truncated: nested value]"`.
  - Arrays longer than 20 keep first 20 compacted items + `"[debug output truncated: ${len - 20} more items]"`.
  - Plain objects with > 40 keys keep first 40 compacted entries + `__truncated: "${len - 40} more keys"`.
  - `compactDebugEntry` fills `timestamp: entry.timestamp ?? Date.now()`, compacts `args`, `results`, `toolCall.arguments`, and `toolResult.result`.
- State & actions:
  - `activeAgents`, `lastResults` (`Map`, capped at 50 entries evicting oldest key on insert, value compacted), `debugLog` (capped at last 80 entries), `isProcessing`.
  - `failedAgentTypes`, `failedAgentFailures`:
    - `setFailedAgentTypes(types)` synthesizes `{ agentType, agentName: agentType, error: null, reasonLabel: null }` entries.
    - `setFailedAgentFailures(failures)` syncs `failedAgentTypes = failures.map(f => f.agentType)`.
    - `addFailedAgentFailure(failure)` replaces any existing failure with same `agentType`, appends new failure, syncs `failedAgentTypes`.
    - `clearFailedAgentTypes()` clears both.
  - `thoughtBubbles`: `addThoughtBubble(agentId, agentName, content)` updates in-place if `agentId` already exists, else appends and slices to last 50; `dismissThoughtBubble(index)`; `clearThoughtBubbles()`.
  - `echoMessages` (capped at last 500), `echoVisibleCount` (0), `echoBaseline` (0), `echoLoadedChatId` (`null`); `addEchoMessage`, `setEchoMessages`, `clearEchoMessages` (resets all 4 echo fields), `setEchoVisibleCount`, `setEchoBaseline`, `setEchoLoadedChatId`.
  - `cyoaChoices`, `cyoaChoicesChatId`: `setCyoaChoices(choices, chatId = null)`, `clearCyoaChoices()`.
  - `pendingCardUpdates`: `enqueuePendingCardUpdate` (slices to last 20), `dismissPendingCardUpdate(id)`, `clearPendingCardUpdates()`.
  - `pendingLorebookUpdates`: `enqueuePendingLorebookUpdate` (slices to last 50), `dismissPendingLorebookUpdate(id)`, `clearPendingLorebookUpdates()`.
  - `clearDebugLog()`: clears `debugLog` and `lastResults`.
  - `reset()`: resets all fields to initial values.

### 3. `src/shared/stores/translation.store.ts`

- Exports `useTranslationStore`.
- Initial state: `config: { provider: "google", targetLanguage: "en" }`, `translations: {}`, `translating: {}`.
- Actions: `setConfig`, `setTranslation(id, text)`, `removeTranslation(id)`, `setTranslating(id, val)`, `clearAll()` (clears `translations` and `translating`, preserving `config`), `seedFromMessages(messages)`:
  - Iterates `messages`; parses `msg.extra` via `JSON.parse` if string, skips invalid JSON; collects `extra.translation` when non-empty string.
  - Merges `{ ...seeded, ...s.translations }` so existing/in-flight translations win over seeded values.

### 4. `src/shared/stores/gallery.store.ts`

- Exports `useGalleryStore`.
- State: `pinnedImages: ChatImage[]`, `illustratingChatIds: string[]`.
- Actions:
  - `pinImage(image)`: appends if no item with matching `image.id` exists.
  - `unpinImage(imageId)`: filters out matching `id`.
  - `startIllustrating(chatId)`: trims `chatId`; returns `false` if empty or already in `illustratingChatIds`; otherwise appends and returns `true`.
  - `finishIllustrating(chatId)`: trims `chatId`; removes from `illustratingChatIds`.
  - `runIllustration(chatId, task)`: trims `chatId`; throws `"Cannot start illustration without a chat id."` if empty; throws `"Illustration is already generating for this chat."` if `!get().startIllustrating(id)`; runs `await task()` and always calls `get().finishIllustrating(id)` in `finally`.

### 5. `src/shared/stores/dialog.store.ts`

- Exports `type AlertDialogState`, `type ConfirmDialogState`, `type ConfirmOptionDialogState`, `type PromptDialogState`, `type AppDialogState`, and `useDialogStore`.
- State: `dialog: AppDialogState | null`.
- Actions: `openDialog(dialog)`, `closeDialog()` (sets `null`).

### 6. `src/shared/stores/ui/model.ts`

- Exports all UI store constants, types, normalizers, and detail-route helpers:
  - Trance enums/types: `TRANCE_VIEW_MODES = ["progressive", "full", "focus"] as const`, `TRANCE_BACKDROPS = ["drift", "breathe", "spiral", "plain"] as const`, `TRANCE_VOICE_MODES = ["off", "read-along", "eyes-closed"] as const`, `TRANCE_PACES = ["press", "auto"] as const`, `TRANCE_BUTTON_WORDS = ["quiet", "affirming"] as const`, `TRANCE_AMBIENCES = ["auto", "rain", "ocean", "wind", "chimes", "pad", "binaural", "off"] as const`, plus `TranceViewMode`, `TranceBackdrop`, `TranceVoiceMode`, `TrancePace`, `TranceButtonWords`, `TranceSoundscape`, `TranceAmbience`.
  - Re-exports `type { QuoteFormat, TextBlipMode }`.
  - Layout/settings types: `Panel`, `FontSize` (`12 | 14 | 16 | 17 | 19 | 22`), `VisualTheme`, `HudPosition`, `TrackerPanelSide`, `TrackerThoughtBubbleDisplay`, `ImagePromptFormat`, `TrackerTemperatureUnit`, `TRACKER_PANEL_SIZE_PROFILES = ["compact", "standard", "expanded"] as const`, `TrackerPanelSizeProfile`, `TrackerDataPanelSection`, `EchoChamberSide`, `UserStatus`, `RoleplayAvatarStyle`, `ConversationMessageStyle`, `SummaryPopoverSourceMode`, `QuickReplyActionScope`, `QuickReplyModeScope`, `QUICK_REPLY_ICON_IDS` (`["file-text", "wand", "user-check", "message-circle", "scroll-text", "bookmark", "zap", "dices"] as const`), `QuickReplyIconId`, `UserQuickReplyActionConfig`, `APP_LANGUAGE_OPTIONS = [{ id: "en", label: "English" }] as const`, `AppLanguage`, `CONVERSATION_MESSAGE_STYLE_OPTIONS`, `FullPageRoutePatch`, `UIState`.
  - Dimension & scale constants: `SIDEBAR_WIDTH_DEFAULT = 320`, `RIGHT_PANEL_WIDTH_DEFAULT = 320`, `SIDEBAR_WIDTH_MIN = 280`, `SIDEBAR_WIDTH_MAX = 520`, `RIGHT_PANEL_WIDTH_MIN = 280`, `RIGHT_PANEL_WIDTH_MAX = 520`, `IMAGE_DIMENSION_MIN = 64`, `IMAGE_DIMENSION_MAX = 4096`, `TRACKER_DATA_PANEL_SECTIONS = ["world", "persona", "characters", "quests", "custom"]`, `ROLEPLAY_AVATAR_SCALE_MIN = 0.75`, `ROLEPLAY_AVATAR_SCALE_MAX = 2.5`, `ROLEPLAY_SPRITE_SCALE_MIN = 0.5`, `ROLEPLAY_SPRITE_SCALE_MAX = 1.75`, `DEFAULT_SUMMARY_POPOVER_SETTINGS`, `CLEARED_DETAIL_IDS`.
  - Pure helpers:
    - `clampImageDimension(value)`: rounds finite numbers (else `0`) and clamps to `[64, 4096]`.
    - `getTrackerPanelWidthForProfile(profile)`: `compact -> 280`, `standard -> 340`, `expanded -> 420`.
    - `normalizeTrackerPanelSizeProfile(value, legacyWidth?)`: returns valid profile if recognized; else clamps finite `legacyWidth` to `[280, 420]` and maps `<= 300 -> "compact"`, `>= 380 -> "expanded"`, else `"standard"`.
    - `normalizeTrackerThoughtBubbleDisplay(value)`: `"inline" | "floating"`, fallback `"inline"`.
    - `normalizeTrackerTemperatureUnit(value)`: delegates to `normalizeTemperatureUnit`.
    - `normalizeTextBlipMode(value)`: `"default" | "custom"`, fallback `"off"`.
    - `normalizeConversationMessageStyle(value)`: `"bubble"` else `"classic"`.
    - `normalizeTrackerPanelCollapsedSections(value)`: keeps only keys in `TRACKER_DATA_PANEL_SECTIONS` whose value is strictly `true`.
    - `normalizeTrackerPanelSectionOrder(value)`: deduplicates valid section names in order, then appends any missing sections in `TRACKER_DATA_PANEL_SECTIONS` order.
    - `normalizeSummaryPopoverSettings(value)`: accepts both `hideSummarizedMessages` and `hideSummarisedMessages` (UK spelling alias).
    - `normalizeUserQuickReplyActions(value)`: trims & truncates `id` (80), `label` (24), `commandTemplate` (500); defaults invalid `iconId` to `"wand"`, invalid `scope` to `"global"`, `enabled` to `raw.enabled !== false`; drops entries missing required `id`/`label`/`commandTemplate`, duplicate `id`, `scope === "mode"` without valid `mode`, or `scope === "chat"` without non-empty `chatId`; caps at 24 items.
    - Mobile detail routing (`typeof window !== "undefined" && window.innerWidth < 768`):
      - `mobilePanelClosePatch()`: `{ rightPanelOpen: false }` on mobile, `{}` otherwise.
      - `openDetailRouteState(state, patch)`: merges `CLEARED_DETAIL_IDS`, `patch`, and on mobile sets `rightPanelOpen: false` and `mobileDetailOriginPanel: state.rightPanelOpen ? state.rightPanel : state.mobileDetailOriginPanel`.
      - `closeDetailRouteState(state, patch)`: merges `patch`, `editorDirty: false`, `mobileDetailOriginPanel: null`, and on mobile if `state.mobileDetailOriginPanel` was set, restores `{ rightPanelOpen: true, rightPanel: originPanel }`.

### 7. `src/shared/stores/ui/persistence.ts`

- Exports `UI_STORE_NAME = "marinara-engine-ui-tauri"`, `UI_STORE_VERSION = 14`, `partializeSetupJourneyState`, `createDebouncedUiStorage`, `partializeUiState`, `migrateUiState`.
- `partializeSetupJourneyState(state)`: persists `recovery` only when `recovery.stage` is one of `["created", "reconciled", "preset-applied", "greeting-initialized", "finalizing"]` (picking `{ createdChatId, journeyId, stage }`), and picks `{ journeyId, mode, originCharacterId, selectedConnectionId, dismissed, completed }` from `intent`.
- `createDebouncedUiStorage()`: wraps `createJSONStorage` with a 1000ms debounced `setItem` writer, registers `(flush, cancel)` via `trackPendingUiStorageFlush` from `./pending-ui-storage-writes`, and flushes on `window` `"beforeunload"` and `document` `"visibilitychange"` when `document.visibilityState === "hidden"`.
- `partializeUiState(state)`: returns the exact persisted UI settings subset (omitting transient fields like `rightPanelOpen`, `rightPanel`, `settingsTab`, `pendingSettingsDestination`, `modal`, detail route IDs, `editorDirty`, `mobileDetailOriginPanel`, `onboardingTourOpen`, `userStatus`, `centerCompact`, `mobileChatToolsOpen`), normalizing `userStatusManual: state.userStatusManual === "dnd" ? "dnd" : "active"`.
- `migrateUiState(persistedState)`:
  - Copies plain object (or `{}`), removes `chibiDekiEnabled`, `chibiProfessorMariEnabled`, and `trackerPanelWidth`.
  - Renames Spotify-era keys (`spotifyPlayerEnabled -> musicPlayerEnabled`, `spotifyMobileWidgetCollapsed -> musicPlayerMobileWidgetCollapsed`, `spotifyMobileWidgetPosition -> musicPlayerMobileWidgetPosition`) only if the new key is not already present, always deleting the old key.
  - Upgrades `sidebarWidth === 280` (`LEGACY_SIDEBAR_WIDTH_DEFAULT`) to `320` (`SIDEBAR_WIDTH_DEFAULT`) and clamps `sidebarWidth` / `rightPanelWidth` to `[280, 520]`.
  - Normalizes tracker fields (`trackerPanelThoughtBubbleDisplay`, `trackerPanelDockedThoughtsAlwaysVisible === true`, `trackerPanelSizeProfile` with `legacyWidth`, `trackerTemperatureUnit`, `trackerPanelCollapsedSections`, `trackerPanelSectionOrder`), `conversationMessageStyle`, `summaryPopoverSettings`, `userQuickReplyActions`, `quoteFormat`, `notificationSound`, `customNotificationSound`, `textBlipMode`, `customTextBlipSound`.
  - Forces `showTimestamps = true`, `mobileChatToolsOpen = false`.
  - Defaults `showMemoryRecallIndicators`, `editMessagesOnDoubleClick`, `imagePromptIncludeAppearances` to `!== false`.
  - Retires `marinara-game-asset:` `chatBackground`: decodes path via `decodeLocalAssetPath`; if it starts with `"__user_bg__/"`, converts to `userBackgroundUrl(filename)`, otherwise clears to `null`.
  - Normalizes `imagePromptFormat` (`"tags"` else `"descriptive"`) and `imageStyleProfiles`: if no valid persisted profiles exist and `imagePromptFormat === "tags"`, sets `defaultProfileId: "danbooru"`.
  - Normalizes `echoChamberDismissedChatIds` to trimmed keys with strictly `true` values.
  - Normalizes `userStatusManual` and `userStatus` to `"dnd"` or `"active"`.
  - Sets `followSystemTheme = persisted.followSystemTheme === true`.
  - Validates all `trance*` fields against their enum lists with defaults `"progressive"`, `"drift"`, `"off"`, `"press"`, `"quiet"`, `"auto"`, and `tranceAmbienceVolume` clamped to `[0, 1]` (default `0.5`).

### 8. `src/shared/stores/ui.store.ts`

- Re-exports the exact constants, helpers, and types from `./ui/model` expected by consumers (`APP_LANGUAGE_OPTIONS`, `CONVERSATION_MESSAGE_STYLE_OPTIONS`, `IMAGE_DIMENSION_MAX`, `IMAGE_DIMENSION_MIN`, `RIGHT_PANEL_WIDTH_MAX`, `RIGHT_PANEL_WIDTH_MIN`, `SIDEBAR_WIDTH_MAX`, `SIDEBAR_WIDTH_MIN`, `TRACKER_DATA_PANEL_SECTIONS`, `TRACKER_PANEL_SIZE_PROFILES`, `QUICK_REPLY_ICON_IDS`, `getTrackerPanelWidthForProfile`, and all public types).
- Exports `useUIStore = create<UIState>()(persist(..., { name: UI_STORE_NAME, version: UI_STORE_VERSION, storage: createDebouncedUiStorage(), migrate: migrateUiState, partialize: partializeUiState }))`.
- Default values match `UIState` (notably `theme: systemColorScheme()`, `followSystemTheme: true`, `fontSize: 17`, `chatFontSize: 16`, `streamingSpeed: 50`, `messagesPerPage: 20`, `imageBackgroundWidth/Height: 1280/720`, `imagePortraitWidth/Height: 1024/1024`, `imageSelfieWidth/Height: 896/1152`, `musicPlayerMobileWidgetPosition: { x: 16, y: 96 }`, `narrationOpacity: 80`, `chatFontOpacity: 90`, `textStrokeWidth: 0.5`, `textStrokeColor: "#000000"`, `convoGradient: { dark: { from: "#0a0a0e", to: "#1c2133" }, light: { from: "#f2eff7", to: "#eae6f0" } }`, `notificationSound: "frog"`, `enterToSendRP: false`, `enterToSendConvo: true`, `tranceAmbienceVolume: 0.5`, `sceneAmbientVolume: 0.35`, `sceneEffectsVolume: 0.6`).
- Key clamping & behavioral rules:
  - `setSidebarWidth`, `setRightPanelWidth`: `[280, 520]`.
  - `setTrackerPanelEnabled(false)` also closes `trackerPanelOpen`; `toggleTrackerPanel` and `setTrackerPanelOpen` stay `false` when `!trackerPanelEnabled`.
  - `setChatBackgroundBlur`: finite rounded clamped to `[0, 24]` (non-finite -> `0`).
  - `setStreamingSpeed`: `[1, 100]`; `setNarrationOpacity` / `setChatFontOpacity`: `[0, 100]`; `setRoleplayAvatarScale`: `[0.75, 2.5]`; `setRoleplaySpriteScale`: `[0.5, 1.75]`; `setTextStrokeWidth`: `[0, 5]`; `setTranceAmbienceVolume` / `setSceneAmbientVolume` / `setSceneEffectsVolume`: `[0, 1]`.
  - `setRemoteRuntimeUrl`: trims value; `setUserActivity`: slices to 120 chars.
  - `setMusicPlayerMobileWidgetPosition`: finite rounded `>= 8` (fallback `{ x: 16, y: 96 }`).
  - `setEchoChamberOpen(open, chatId?)` / `toggleEchoChamber(chatId?)`: trims `chatId`; when non-empty, deletes from `echoChamberDismissedChatIds` when opening or sets `[chatKey]: true` when closing.
  - `setUserStatus(status)`: locks to `"dnd"` while `userStatusManual === "dnd"`; otherwise maps `"dnd"` -> `"active"`.
  - `setUserStatusManual(status)`: sets `userStatusManual: status === "dnd" ? "dnd" : "active"` and `userStatus: status`.
  - `openCharacterLibrary()` clears all detail IDs, sets `characterLibraryOpen: true`, `botBrowserOpen: false`, `editorDirty: false`, `rightPanelOpen: false`.
  - `openBotBrowser()` clears all detail IDs, sets `botBrowserOpen: true`, `characterLibraryOpen: false`, and applies `mobilePanelClosePatch()`.
  - `hasAnyDetailOpen()` checks all 9 detail IDs + `characterLibraryOpen` + `botBrowserOpen`; `closeAllDetails()` clears all of them plus `editorDirty: false` and `mobileDetailOriginPanel: null`.
