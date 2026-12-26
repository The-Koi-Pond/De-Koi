# Conversation View: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Discord/texting-style Conversation view (`ConversationView`) previously implemented in `src/features/modes/conversation/components/ConversationView.tsx`. It is the only input the builder uses. It describes behavior, layout, scroll/reveal state machines, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/conversation/components/ConversationView.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/conversation/components/conversation-view/` (for example: `index.ts`, `ConversationView.tsx`, `conversation-view-helpers.ts`, `ConversationHeaderBar.tsx`, `ConversationTypingIndicators.tsx`, `ConversationMobileSheets.tsx`, `use-conversation-scroll.ts`, `use-conversation-part-reveal.ts`).

Update:

- `src/features/modes/conversation/components/ChatConversationSurface.tsx` to import `ConversationView` from `./conversation-view`
- `src/shared/lib/local-notifications.spec.ts` line 136 to point to the file in `src/features/modes/conversation/components/conversation-view/` that calls `showLocalChatNotification`

Verify `node scripts/code-provenance.mjs --fast src/features/modes/conversation/components/conversation-view` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `f6dfe080ca` (`--fast`):

| File                                                              | Not owned | Of lines |
| ----------------------------------------------------------------- | --------: | -------: |
| `src/features/modes/conversation/components/ConversationView.tsx` |       961 |    1,668 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling conversation components & helpers:
  - `src/features/modes/conversation/components/ConversationMessage` (`ConversationMessage`)
  - `src/features/modes/conversation/components/ConversationInput` (`ConversationInput`)
  - `src/features/modes/conversation/components/VoiceCallOverlay` (`VoiceCallOverlay`)
  - Lazy `src/features/modes/conversation/components/ConversationAutonomousEffects` (`ConversationAutonomousEffects`)
  - `src/features/modes/conversation/lib/conversation-part-reveal` (`clearConversationRevealGeneration`, `collectFreshAssistantPartRevealStarts`, `findFreshAssistantNotificationMessage`, `isCurrentConversationRevealGeneration`, `resolveConversationVisiblePartCount`, `startConversationRevealGeneration`, type `ConversationRevealGenerationMap`)
  - `src/features/modes/conversation/lib/conversation-streaming-draft` (`resolveConversationRegenerationDisplay`, `conversationTypingLabel`, `shouldShowConversationTypingIndicator`)
  - `src/features/modes/conversation/lib/voice-call-ports` (type `VoiceCallSendOptions`)
  - `src/features/modes/conversation/status-display` (`getConversationCharacterStatusDetail`, `getConversationCharacterStatusTitle`)
- Shared chat-ui & scene-ui:
  - `src/features/modes/shared/chat-ui/index` (`ChatBranchSelector`, type `ChatBranchSelectorHandle`, `MakeFromThisButton`, `MakeFromThisDialog`, `useJumpToMessage`, `getTranscriptRenderWindow`, `preserveTranscriptScrollAfterPrepend`, `readTranscriptScrollMetrics`, `resolveTranscriptScrollState`, `scheduleTranscriptBottomLock`, `scheduleTranscriptScrollWrite`, `scrollTranscriptToBottom`, `shouldFollowTranscriptBottom`, `shouldRevealLatestTranscriptWindow`, `SLOW_REPLY_HINT`, `TRANSCRIPT_RENDER_WINDOW_STEP`, `useReplyWait`, type `SaveMomentSource`, lazy `SummaryPopover`)
  - `src/features/modes/shared/chat-ui/types` (`CharacterMap`, `MessageSelectionToggle`, `PeekPromptOptions`, `PersonaInfo`, `RegenerateOptions`)
  - `src/features/modes/shared/scene-ui/SceneInProgressCard` (`SceneInProgressCard`)
- Runtime, catalog, engine & shared utilities:
  - `src/features/runtime/visuals/index` (`ActiveWorldInfoButton`, `ActiveWorldInfoModal`)
  - `src/features/runtime/generation/index` (`useGenerate`)
  - `src/features/catalog/characters/index` (`CharacterPublicProfilePopover`, `invalidateCharacterCollectionQueries`, `resolveCharacterPublicProfile`, type `CharacterPublicProfilePopoverAnchor`)
  - `src/features/catalog/chats/index` (`useUpdateChatMetadata`)
  - `src/engine/contracts/types/chat` (type `Message`)
  - `src/engine/modes/chat/autonomous/autonomous.service` (`getConversationStatus`)
  - `src/engine/modes/chat/core/sent-media` (`sentMediaFromExtra`)
  - `src/engine/modes/chat/status/conversation-status-settings` (`resolveConversationStatusMessagesEnabled`)
  - `src/shared/api/storage-api` (`storageApi`)
  - `src/shared/api/conversation-settings-api` (`conversationSettingsApi`, `conversationSettingsKeys`)
  - `src/shared/stores/chat.store` (`useChatStore`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/lib/local-notifications` (`showLocalChatNotification`)
  - `src/shared/lib/notification-sound` (`playNotificationPing`)
  - `src/shared/lib/chat-scroll-events` (`CHAT_SCROLL_TO_BOTTOM_EVENT`, type `ChatScrollToBottomDetail`)
  - `src/shared/lib/utils` (`cn`, type `AvatarCropValue`)
  - `src/shared/lib/status-shapes` (`presenceDotClass`)
  - `src/shared/components/ui/AvatarImage` (`AvatarImage`)
  - `src/shared/components/mobile-shell-actions` (`SHELL_ACCENT_STYLES`, `TOOLS_PANELS`, `useTopBarActions`)
  - `src/shared/hooks/use-page-activity` (`usePageActivity`)
  - `src/shared/hooks/use-is-mobile` (`useIsMobile`)
  - `@tanstack/react-query` (`useQuery`, `useQueryClient`), `lucide-react` icons

## Public Contract

Export `ConversationView` from `src/features/modes/conversation/components/conversation-view/index.ts`.

Props (`ConversationViewProps`, matching `ChatConversationSurface.tsx`):

- `chatId: string`
- `messages: Message[] | undefined`
- `isLoading: boolean`
- `hasNextPage: boolean`
- `isFetchingNextPage: boolean`
- `fetchNextPage: () => void`
- `pageCount: number`
- `totalMessageCount: number`
- `characterMap: CharacterMap`
- `characterNames: string[]`
- `personaInfo?: PersonaInfo`
- `chatMeta: Record<string, unknown>`
- `chatName?: string`
- `chatGroupId?: string | null`
- `chatCharIds: string[]`
- `allCharacters?: Array<{ id: string; data: Record<string, unknown>; comment?: string | null; avatarPath?: string | null; avatarFilePath?: string | null; avatarFilename?: string | null }>`
- `typingStyledCharacterIds?: Set<string>`
- `onDelete: (messageId: string) => void`
- `onRegenerate: (messageId: string, options?: RegenerateOptions) => void | Promise<void>`
- `onEdit: (messageId: string, content: string) => void | Promise<void>`
- `onEditAndResend?: (messageId: string, content: string) => Promise<void>`
- `onSetActiveSwipe: (messageId: string, index: number) => void`
- `onPeekPrompt: (options?: PeekPromptOptions) => void`
- `onToggleHiddenFromAI?: (messageId: string, current: boolean) => void`
- `onBranch: (messageId: string) => void`
- `onSaveMomentSummary?: (source: SaveMomentSource) => void`
- `onIllustrate?: (source?: SaveMomentSource) => void | Promise<void>`
- `lastAssistantMessageId: string | null`
- `onOpenSettings: () => void`
- `onOpenFiles: () => void`
- `onOpenGallery: () => void`
- `multiSelectMode?: boolean`
- `selectedMessageIds?: Set<string>`
- `onToggleSelectMessage?: (toggle: MessageSelectionToggle) => void`
- `connectedChatName?: string`
- `onSwitchChat?: () => void`
- `activeOriginScene?: { chatId: string; name: string } | null`
- `onGoToScene?: (sceneChatId: string) => void`

## Layout, Background & Status Refresh

1. **Root container:** `.mari-chat-area.mari-card-css`, `data-chat-mode="conversation"`, `isolation: "isolate"`, styled with `convoGradient[theme]` from `useUIStore`:
   - When `theme === "dark"` and `dark.from === "#0a0a0e" && dark.to === "#1c2133"`, or `theme === "light"` and `light.from === "#f2eff7" && light.to === "#eae6f0"`, use `{ background: "var(--convo-background, var(--secondary))" }` so themes can override.
   - Otherwise use `{ background: "linear-gradient(135deg, ${g.from}, ${g.to})" }`.
2. **Periodic status refresh:** While `chatId` is set and `usePageActivity()` is true, call `getConversationStatus(storageApi, chatId)` immediately and every 60 seconds; if `persistedCharacterIds.length > 0`, call `invalidateCharacterCollectionQueries(qc)`.
3. **Autonomous effects:** Mount lazy `<ConversationAutonomousEffects key={chatId} ... />` when `!!chatMeta.autonomousMessages || !!chatMeta.characterExchanges || conversationStatusMessagesEnabled` (where `conversationStatusMessagesEnabled` is resolved via `resolveConversationStatusMessagesEnabled(chatMeta, conversationSettingsQuery.data?.statusMessagesEnabledByDefault === true)`).
4. **Voice call:**
   - Tracks `voiceCallChatId` in local state; `voiceCallOpen = voiceCallChatId === chatId` and resets to `null` when `chatId` changes so calls never bleed across chats.
   - `callCharacter` uses `chatCharIds[0]` from `characterMap`.
   - `sendCallText(text, options)` calls `generateForCall({ chatId, connectionId: null, userMessage: text, ...(options.deliveryTags ? { voiceCallDeliveryTags: true } : {}) })`.
   - Renders `<VoiceCallOverlay>` when `voiceCallOpen && callCharacter`.

## Desktop Sticky Header & Toolbar

Inside the `.mari-messages-scroll` container (`hidden md:flex sticky top-0 z-10`):

1. **Left — Character identity pill:**
   - Resolves `chatCharIds` via `characterMap`.
   - Single character: clickable button (`title="Open {name} profile"`, matching `aria-label`) with 20px avatar (or initial fallback) + `presenceDotClass(conversationStatus)` dot, character name, and truncated `getConversationCharacterStatusDetail(c)`.
   - Multiple characters: overlapping stack of up to 3 clickable character avatar buttons (`title={getConversationCharacterStatusTitle(c, "Open {name} profile")}`, `aria-label="Open {name} profile"`) with presence dots, followed by `"A & B"` (2 chars) or `"A + N"` (3+ chars).
2. **Right — Toolbar buttons:**
   - `<ChatBranchSelector>`
   - Chat Summary button (`aria-label="Chat Summary"`) opening lazy `<SummaryPopover>` when `summaryOpen && !isMobile` (`summaryContextSize` defaults to `50`, updates via `updateMeta.mutate({ id: chatId, summaryContextSize: size })`).
   - `<ActiveWorldInfoButton chatId={chatId} />`
   - Voice call button (`Phone`, `aria-label="Voice call with {callCharacter.name}"`) when `callCharacter` exists.
   - `<MakeFromThisButton onClick={() => setMakeFromOpen(true)} className="max-md:hidden" />`
   - Gallery (`aria-label="Gallery"`), Chat Files (`aria-label="Chat Files"`), optional Connected Chat switch button (`onSwitchChat`), and Chat Settings (`aria-label="Chat Settings"`).

## Mobile Top Bar & Accessible Top Sheets

- Registers right-slot actions via `useTopBarActions().setRightSlot`: optional Voice Call (`Phone`), `"Make from this"` (`Sparkles`), `"More options"` (`MoreVertical`, `aria-expanded={moreMenuOpen}`), and `"Tools"` (`LayoutGrid`, `aria-expanded={toolsSheetOpen}`). Clears on unmount.
- Focus-trap & inert handling when `toolsSheetOpen || moreMenuOpen`:
  - Marks `sheetContentRef` inert (`inert` attribute + `aria-hidden="true"`).
  - Saves `document.activeElement`, focuses the first focusable element inside the active sheet on `requestAnimationFrame`, traps `Tab` / `Shift+Tab`, closes on `Escape`, and restores focus on close unless `skipSheetFocusRestoreRef` was set by an action that opens another destination/modal.
- **Tools top sheet** (`role="dialog"`, `aria-modal="true"`, `aria-label="Tools"`, `md:hidden`): 2-column grid of `TOOLS_PANELS` opening the right panel and closing sidebar/details.
- **More options top sheet** (`role="dialog"`, `aria-modal="true"`, `aria-label="More options"`, `md:hidden`): Make a fic/trance/more, Branches (when `chatGroupId`, hidden `<ChatBranchSelector ref={mobileBranchSelectorRef} compact triggerAriaHidden triggerTabIndex={-1} />`), Summary (opens mobile `SummaryPopover` when `summaryOpen && isMobile`), World Info (opens `<ActiveWorldInfoModal>`), Gallery, Chat Files, divider, Chat Settings.

## Transcript Windowing, Grouping, Classic Part Splitting & Staggered Reveal

1. **Transcript window & scroll management:**
   - Uses `getTranscriptRenderWindow(messages, { startIndex: transcriptWindowStart })` and `useJumpToMessage(...)`.
   - Tracks `scroll`, `wheel`, `touchmove` with `resolveTranscriptScrollState`, `scrollTranscriptToBottom`, `scheduleTranscriptBottomLock`, `scheduleTranscriptScrollWrite`, `preserveTranscriptScrollAfterPrepend`, `shouldFollowTranscriptBottom`, `shouldRevealLatestTranscriptWindow`.
   - Listens to `window` event `CHAT_SCROLL_TO_BOTTOM_EVENT` for `detail.chatId === chatId` (forced bottom scroll window of 5 seconds).
   - Opens at bottom on initial load per `chatId`; preserves scroll height on `fetchNextPage` prepend and reveals newly prepended slice (`setTranscriptWindowStart(0)`).
   - Top `"Older Messages"` / `"Load More"` button when `hasNextPage || transcriptWindow.hiddenBeforeCount > 0`; loading spinner when `isLoading`; welcome line (`"This is the start of your conversation with {names}. Say hi!"`) when `!isLoading && !hasNextPage && messages?.length === 0`; bottom `"Newer Messages"` button when `transcriptWindow.hiddenAfterCount > 0`.
2. **Message preparation & grouping:**
   - Skips messages where `extra.hiddenFromUser === true`.
   - Inserts day separator dividers (`"Today"`, `"Yesterday"`, or full locale date) whenever `getDayKey(msg.createdAt)` changes.
   - Groups consecutive messages within 5 minutes (`5 * 60 * 1000` ms) with the same role, `characterId`, day, and (for user messages) matching `personaSnapshot.personaId` when both are set; computes `bubbleGroupPosition`: `"single" | "first" | "middle" | "last"`.
   - Strips leaked leading timestamps (`[HH:MM]`, `[HH.MM]`, `[DD.MM.YYYY]`) and leading `"CharacterName\n"` / `"CharacterName:\n"` prefixes from assistant display content (preserving `originalContent` when modified).
   - In `conversationMessageStyle === "classic"` for multi-line assistant messages: splits lines (preserving fenced code blocks) and chunks markdown blocks (code fences, pipe tables, bullet/numbered/task lists with indented continuations, blockquotes, and single lines) into `contentParts`.
3. **Staggered part reveal & notifications:**
   - Module-level `globalSeenKeys` `Set<string>` prevents replaying stagger timers or notification sounds across remounts of the same chat; resets per-chat refs/timers on `chatId` change and cleans up timers on unmount.
   - Uses `collectFreshAssistantPartRevealStarts`, `resolveConversationVisiblePartCount`, `startConversationRevealGeneration`, `isCurrentConversationRevealGeneration`, `clearConversationRevealGeneration`, and `findFreshAssistantNotificationMessage`.
   - When `newAssistantMessage` arrives after initial load settles:
     - Plays `playNotificationPing` if `useUIStore.getState().convoNotificationSound`.
     - Calls `showLocalChatNotification({ enabled: uiState.conversationBrowserNotifications, chatId, characterName: ..., tag: "marinara-conversation-${chatId}", media: sentMediaFromExtra(newAssistantMessage.extra) })`.
   - Reveals subsequent parts every `1500` ms, auto-scrolling when near bottom and not scrolled away.
4. **Message action bar exclusivity:** Tracks `activeActionMessageId` (reset on `chatId` change; dismissed on outside `pointerdown` outside `[data-message-id="${activeActionMessageId}"]`).

## Typing, Delayed & Wait Indicators

- **In-bubble vs standalone typing indicator:**
  - `showTypingIndicator = shouldShowConversationTypingIndicator(...)`.
  - Routes `typingLabel` into a `ConversationMessage` (`typingLabelInMessage`) ONLY when `typingTargetId = regenerateMessageId ?? lastAssistantMessageId` is in `renderedItems` AND either `regenerateMessageId != null` or that message's content is empty.
- **Delayed indicator:** When `delayedCharacterInfo && isStreaming && !streamBuffer && !thinkingBuffer`, renders `"{name} is/are busy - they'll respond when they're back"` (`dnd`) or `"{name} is/are away - they'll respond in a moment"`.
- **Standalone typing rows (`showTypingIndicator && !typingLabelInMessage`):**
  - Splits concrete participants into `typingStyledRows` (members in `typingStyledCharacterIds`, sorted alphabetically, each getting its own `TypingIndicatorRow` with `data-card-css={p.id}`) and `typingPlainNames` (combined into one `TypingIndicatorRow` shown first).
  - Each `TypingIndicatorRow` has `.mari-typing-indicator`, `data-card-css`, `data-typing-name`, `data-typing-activity` (`"voice-note"` | `"typing"`), `.mari-typing-dots` (3 pulsing dots), and `.mari-typing-text` (`conversationTypingLabel`).
  - Followed by `TypingWaitNote` using `useReplyWait(startedAt)` from `generationPhaseStartedAtByChatId` and `SLOW_REPLY_HINT`.
- **Scene in progress:** Renders `<SceneInProgressCard>` when `activeOriginScene && onGoToScene`.

## Input & Popovers

- `<ConversationInput key={chatId} ... />` passing `activeCharacterNames`, `groupResponseOrder` (when `activeChatCharIds.length > 1`), `chatCharacters` (when `activeChatCharIds.length > 1`), and `onPeekPrompt`.
- `<CharacterPublicProfilePopover>` with `Escape` close and `"Open full profile"` -> `openCharacterDetail`.
- `<MakeFromThisDialog source={{ id: chatId, mode: "conversation", characterIds: chatCharIds, linked: !!onSwitchChat }} />`.
- `<ActiveWorldInfoModal>` for mobile world info.

## Intentional Improvements Over Old Code

- Split the 2,067-line monolith into focused files under `src/features/modes/conversation/components/conversation-view/`.
- Add explicit `type="button"` on all non-submit buttons (Gallery, Chat Files, Switch Chat, Chat Settings, Older/Newer Messages).
- Fix mojibake section-divider comments from the old file.
