# Conversation Mode & Mode Router Clean-Room Specification (`#1580`)

This specification defines the behavioral, UI, portal/z-index, accessibility, and responsive contracts for the 12 remaining legacy files across `src/features/modes/conversation/` (9 files) and `src/features/modes/router/` (3 files).

## Scope (12 files)

### Group A — Conversation Messages, Surface & Route (6 files)

1. `src/features/modes/conversation/components/VoiceNotePlayer.tsx`
2. `src/features/modes/conversation/components/ConversationMessageShared.tsx`
3. `src/features/modes/conversation/components/ConversationMessage.tsx`
4. `src/features/modes/conversation/components/ChatConversationSurface.tsx`
5. `src/features/modes/conversation/components/ConversationModeRoute.tsx`
6. `src/features/modes/conversation/components/ConversationAutonomousEffects.tsx`

### Group B — Autonomous Hooks, Avatar Overrides & Mode Router (6 files)

7. `src/features/modes/conversation/hooks/use-conversation-avatar-overrides.ts`
8. `src/features/modes/conversation/hooks/autonomous/use-autonomous-messaging.ts`
9. `src/features/modes/conversation/hooks/autonomous/use-background-autonomous.ts`
10. `src/features/modes/router/components/RecentChats.tsx`
11. `src/features/modes/router/components/ModeHomeSurface.tsx`
12. `src/features/modes/router/components/ModeSurface.tsx`

## Global Constraints

- Never import `useMutation` directly from `@tanstack/react-query`.
- Never use font sizes below `0.5625rem`.
- Keep lazy imports in `ModeSurface.tsx` (`lazy(MODE_ROUTE_LOADERS.*)`), `ModeHomeSurface.tsx` (`quickStartModePreloads`), `ConversationMessage.tsx` (dynamic `import("../../../../shared/api/selfie-api")`), and `use-background-autonomous.ts` (dynamic `import("../../../../../engine/generation/start-generation")`) so Vite code-splitting and bundle budgets stay intact!
- Strict `knip` hygiene: export only the exact public API specified below.

## Portals, Z-Index, and Mobile (`390x844`) Contract

- `ConversationMessageOverlays` renders the Model Thoughts modal and image lightbox via `createPortal(..., document.body)` with `fixed inset-0 z-[100]` and `max-md:pt-[env(safe-area-inset-top)]`.
- `ConversationMessage` supports coarse-pointer double-tap (<=350ms) to edit when `editMessagesOnDoubleClick` is enabled, and renders attachment Regenerate/Remove controls visible on mobile (`sm:opacity-0 sm:group-hover/att:opacity-100`).
- `ConversationAutonomousEffects` notification toast renders at `absolute right-4 top-14 z-20`.
- `ModeHomeSurface` uses responsive container queries (`grid-cols-2 @xl:grid-cols-4`, `@md:w-[calc(50%-0.25rem)]`, `@xl:w-[calc(33.333%-0.34rem)]`), switches logo between `/de-koi-logo.svg` (`light`) and `/de-koi-logo-dark.svg` (dark), and supports the Pond theme layout (`HomeKoiRing`, Deki dialogue box, `HomeModeChoices`, `LotusDivider`, `RecentChats` placed under mode cards on Pond and above on non-Pond).

---

## Detailed File Specifications

### 1. `conversation/components/VoiceNotePlayer.tsx`

- Export `VoiceNotePlayer({ chatId, filename, url, transcript, className })`.
- Resolves audio URL via `resolveVoiceNoteFileUrl(chatId, filename, url)`.
- Play/pause toggle (`aria-label={playing ? "Pause voice message" : "Play voice message"}`), progress bar, `m:ss` elapsed/duration readout (`"Voice message unavailable"` on error), optional `"Show transcript"` / `"Hide transcript"` toggle (`aria-expanded`), and `<audio preload="metadata">` element.

### 2. `conversation/components/ConversationMessageShared.tsx`

- Export:
  - `MESSAGE_EDIT_GESTURE_IGNORE_SELECTOR` (`"button, a, textarea, input, select, label, [role='button'], [contenteditable='true'], .mari-message-actions"`)
  - `type ConversationMessageExtra`, `EMPTY_MESSAGE_EXTRA`, `interface ConversationMessageProps`, `interface ConversationAvatarRender`, `interface ConversationMessageRenderContext`
  - `formatGenerationDuration(durationMs)` (`<60s`: `${s.toFixed(1)}s`, else `${m}m ${ss}s`)
  - `readGenerationDurationMs(generationInfo)` (supports `durationMs` or `duration * 1000`)
  - `resolveConversationAvatar(info, fallbackUrl)` (handles `"default"`, `"hide"`, `"emoji"`, `"sprite"`/`"gallery"` resolved `conversationAvatarSrc`)
  - `HiddenFromAIConversationButton`, `MsgAction`, `MessageSelectCheckbox`, `ConversationMessageBodyContent`, `ConversationMessageTranslation`, `ConversationMessageAttachments`, `ConversationMessageSwipeControl`, `ConversationMessageAvatarColumn`, `ConversationMessageMeta`, `ConversationMessageSystem`, `ConversationMessageOverlays`.
- `ConversationMessageBodyContent` handles collapsed hidden state, inline `ConversationMessageEditForm` (`cancel`, `save`, optional `save & resend`, Escape cancels, `applyTextareaQuoteFormat`), streaming pending indicator with `useReplyWait` + `SLOW_REPLY_HINT`, `VoiceNotePlayer` for voice-note attachments (non-streaming), streaming/static markdown (`stabilizeStreamingMarkdown`, `renderMarkdownBlocks`, `applyInlineMarkdown`, `@mention` highlighting, direct image URL rendering / external image blocking), `MessageReasoningPanel`, `CharacterWebResearchCard`, `GenerationInterruptedStatus`, and `CharacterWebResearchSources`.
- `ConversationMessageAvatarColumn` uses `ResolvedAvatarImage` (`thumbnailSize={128}`) for standard avatars.

### 3. `conversation/components/ConversationMessage.tsx`

- Export `ConversationMessage = memo(..., areConversationMessagePropsEqual)`.
- Connects `useUIStore`, `useTranslate`, `useMessageSpeech`, `useUpdateMessageExtra`, `useQueryClient`, `resolveMessageMacros`, `formatTextQuotes`, `copyToClipboard`, `readStoredThinking`, `resolvePromptSnapshotFromExtra`, `messageAttachmentsFromExtra`, `hasGenerationReplayDetails`.
- Handles selfie attachment regeneration via dynamic `import("../../../../shared/api/selfie-api")` (`toast.loading("Making a new selfie...")` -> `selfieApi.regenerate(...)` -> invalidate `chatKeys.messages(message.chatId)`), and illustration attachment regeneration by removing the attachment then calling `onIllustrateMoment`.
- Listens to `window` `"marinara:start-edit-message"` custom event matching `detail.messageId === message.id`.
- Renders `ConversationMessageSystem` for `role === "system"`, `ConversationMessageBubble` for `messageStyle === "bubble"`, else `ConversationMessageLine`.

### 4. `conversation/components/ChatConversationSurface.tsx`

- Export `ChatConversationSurface`.
- Manages local `summaryDraft: SaveMomentSummaryDraft | null` via `buildSaveMomentSummaryDraft`.
- Wraps `<div data-component="ChatArea.Conversation" className="flex flex-1 overflow-hidden">` containing `ConversationView`, `ChatCommonOverlays`, and `AgentThoughtBubbles`.

### 5. `conversation/components/ConversationModeRoute.tsx`

- Imports `"../../../../styles/globals/06-chat-mode-themes.css"`.
- Export `ConversationModeRoute({ activeChatId })`.
- Composes `useChatSurfaceData` (`fallbackChatMode: "conversation"`, `personaFallback: "active-persona"`), `useConversationAvatarOverrides`, `useChatMetadataSync`, `useChatOverlays`, `useSpriteMetadataState`, `useChatTimelineActions`, `useEditAndResend` (pairing user message swipe changes via `pairReplyWithUserVersion`), `useChatTranscriptShortcuts`, `useChatTtsAutoplay` (`mode: "conversation"`), `useNewChatDraft`, `activeSceneOfOrigin`, and `buildConversationMusicContext`.
- Dispatches music playback context events (`dispatchMusicPlaybackEvent`) and handles `MUSIC_AI_PICK_REQUEST_EVENT` via `handleMusicAiPickRequest` -> `retryTimelineAgent("music-dj", { allowDuringGeneration: true, requestedMusicVolume })`.
- Computes `typingStyledCharacterIds` when `cardCssMode === "exclusive"` using `extractCreatorNotesCss`, `filterCssByMode(css, "conversation")`, and `cssTargetsTypingIndicator`.
- Renders `CreatorNotesCssInjector` (`chatMode="conversation"`), `ChatConversationSurface`, and conditional `NewChatConnectionGate`.

### 6. `conversation/components/ConversationAutonomousEffects.tsx`

- Export `ConversationAutonomousEffects`.
- Wires `useAutonomousMessaging` with notification ping (`convoNotificationSound`), unread increment when inactive, 5s dismissible toast `"${name} messaged you!"`, and user activity tracking (skipping initial history hydration count).

### 7. `conversation/hooks/use-conversation-avatar-overrides.ts`

- Export `useConversationAvatarOverrides(baseCharacterMap: CharacterMap): CharacterMap`.
- Collects `sprite` and `gallery` `conversationAvatar` refs and resolves URLs via `useQuery` (`queryKey: ["conversation-avatar-override", avatarOverrideRefs]`, `staleTime: 0`) calling `spriteApi.list` and `storageApi.list("character-gallery", { filters: { characterId } })`, returning an updated `CharacterMap` with `conversationAvatarSrc` populated.

### 8. `conversation/hooks/autonomous/use-autonomous-messaging.ts`

- Export `useAutonomousMessaging(chatId, autonomousEnabled, exchangesEnabled, conversationStatusMessagesEnabled, onAutonomousMessage?)` returning `{ recordUserActivity, recordAssistantActivity, ensureSchedules }`.
- Polls at 10s initial delay then 30s interval (guarded by epoch ref and active `abortControllers`).
- Refreshes conversation status messages via `maybeRefreshConversationStatusMessages`, records presence (`recordAutonomousClientPresence`), skips when `userStatus === "dnd"` or `(await generationRunnerHealth()).textingFirst`, checks `checkConversationAutonomous` + `getConversationBusyDelay`, runs `generate({ chatId, connectionId: null, forCharacterId, textsFirst: true })`, optionally chains character-to-character exchanges (`checkConversationCharacterExchange`) with 2–5s delay when `exchangesEnabled`, and cleans up all timers/locks on unmount or chat change.

### 9. `conversation/hooks/autonomous/use-background-autonomous.ts`

- Export `useBackgroundAutonomousPolling()`.
- Derives eligible inactive conversation chats (`id !== activeChatId && mode === "conversation" && metadata.autonomousMessages === true`) from `useChatSummaries()`.
- Polls at 20s initial delay then 30s interval; skips when `generationRunnerHealth().textingFirst` or `userStatus === "dnd"` or chat already generating.
- Uses `acquireChatGenerationController`/`releaseChatGenerationController`, dynamically imports `startGeneration`, updates TanStack Query (`resetQueries` + `markAutonomousUnread` when inactive; `invalidateQueries` when active), plays notification ping, increments unread, adds notification, calls `showLocalChatNotification`, and shows `toast(..., { icon: "💬" })`.

### 10. `router/components/RecentChats.tsx`

- Export `RecentChats()`.
- Loads up to 3 recent chats (`useRecentChatSummaries(3)` and `type ChatListItem` from `../../../catalog/chats/index`) and their character summaries (`useCharacterSummariesByIds`). Returns `null` when empty.
- Renders `"Recent"` strip with Pond-aware `ModeIcon` badges (calling `useIsPondTheme()` from `../../../../shared/components/ModeIcon` for Pond styling) and `CharacterAvatarImage` (`thumbnailSize={96}`, initial fallback on load error). Clicking sets `activeChatId`.

### 11. `router/components/ModeHomeSurface.tsx`

- Export `HOME_SPLASH_TEXTS` (exact 10 splash strings), `pickHomeSplashText(random = Math.random)`, and `ModeHomeSurface({ onOpenDiscover, hasActivity = false, readinessSurface = null })`.
- Prewarms mode chunks (`conversation`, `roleplay`, `fanfic`, `trance`) on pointer enter/focus/click.
- Renders a shared `<h3>` home title (`koi-glow-text de-koi-display-title`) flanked by decorative `/koi-mark.svg` icons (`alt="" aria-hidden="true"`) around `<span>De-Koi</span>` in BOTH Pond and standard hero layouts (required by `tests/e2e/app.spec.ts` `getByRole("heading", { level: 3, name: /De-Koi/ })`).
- Renders Pond theme hero (`homeTitle`, `HomeKoiRing`, hopping Deki, dialogue box using `getDekiHomeLine` + `SETUP_STEP_ACTION_LABELS`, `HomeModeChoices`, `RecentChats`, `LotusDivider`) OR standard theme hero (theme-aware De-Koi SVG logo, animated `HomeSplashLetters`, `homeTitle`, 4 `QuickStartCard`s, `"Next steps"` suggestions via `getHomeSuggestions`), plus conditional `NewChatConnectionGate`.
- Preserves `data-component="ChatArea.EmptyState"`, `data-home-section="readiness|recent-chats|mode-cards|suggestions"`, and `data-home-suggestion={suggestion.destination}` attributes.

### 12. `router/components/ModeSurface.tsx`

- Export `ModeSurface({ onOpenDiscover, readinessSurface = null })`.
- Lazily loads `ConversationModeRoute`, `RoleplayModeRoute`, `FanficModeRoute`, `TranceModeRoute` from `MODE_ROUTE_LOADERS`.
- Clears `activeChatId` on 404 `ApiError` or when chat is absent from loaded `chatSummaries` (and not loading/fetching).
- Renders `ModeHomeSurface` when no `activeChatId`, `RestoringChatState` (`data-component="ModeSurface.RestoringChat"`) while loading or on error, and `<Suspense>`-wrapped mode route (`key={activeChatId}` on `fanfic` and `trance`; `fallbackChatMode="roleplay"` on `RoleplayModeRoute`).
