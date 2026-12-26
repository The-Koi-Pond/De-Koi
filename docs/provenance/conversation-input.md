# Conversation Input: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Discord/texting-style Conversation composer (`ConversationInput`) previously implemented in `src/features/modes/conversation/components/ConversationInput.tsx`. It is the only input the builder uses. It describes behavior, attachment and draft pipelines, send and quick-reply paths, autocomplete, pickers, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/conversation/components/ConversationInput.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/conversation/components/conversation-input/` (for example: `index.ts`, `ConversationInput.tsx`, `conversation-input-helpers.ts`, `use-conversation-attachments.ts`, `use-conversation-draft.ts`, `use-conversation-send.ts`, `use-conversation-autocomplete.ts`, `ManualCharacterPicker.tsx`).

Only export `ConversationInput` from `src/features/modes/conversation/components/conversation-input/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/modes/conversation/components/conversation-view/ConversationView.tsx` to import `ConversationInput` from `../conversation-input`
- `src/features/modes/conversation/components/ConversationInput.attachment-drafts.spec.ts` to read the file(s) in `conversation-input/` that own `ephemeralAttachmentDrafts.read("conversation", ...)` (and still assert no `pendingAttachmentDraftsRef` and the `AppShell.tsx` close-guard)
- `src/features/modes/conversation/components/ConversationInput.saved-status-removal.spec.ts` to check all source files under `conversation-input/` (confirming none expose or persist saved persona statuses)

Verify `node scripts/code-provenance.mjs --fast src/features/modes/conversation/components/conversation-input` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `2014f608a2` (`--fast`):

| File                                                               | Not owned | Of lines |
| ------------------------------------------------------------------ | --------: | -------: |
| `src/features/modes/conversation/components/ConversationInput.tsx` |       882 |    1,624 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling conversation helper:
  - `src/features/modes/conversation/status-display` (`getConversationCharacterStatusDetail`, `getConversationCharacterStatusTitle`)
- Shared chat-ui:
  - `src/features/modes/shared/chat-ui/index` (and `src/features/modes/shared/chat-ui`):
    - `attachmentTooLargeMessage`, `attachmentUnreadableMessage`, `commandFailureMessage`, `sendFailureMessage`, `translationFallbackMessage`
    - `GENERATION_GUIDE_USED_EVENT`, type `GenerationGuideUsedDetail`
    - `CHAT_INPUT_ICON_BUTTON_CLASS`, `CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS`, `CHAT_INPUT_ICON_BUTTON_IDLE_CLASS`, `CHAT_INPUT_ICON_BUTTON_READY_CLASS`, `CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS`
    - `QuickConnectionSwitcher`, `QuickPersonaSwitcher`, `QuickReplyMenu`, `QuickSwitcherMobile`, `SlashCommandFeedback`, `buildUserQuickReplyMenuEntries`, type `QuickReplyAction`, type `PeekPromptOptions`
- Runtime, catalog & engine:
  - `src/features/runtime/generation/index` (`GenerationFailureNotice`, `isReportedGenerationFailure`, `markMessageSentDuringReply`, `useGenerate`)
  - `src/features/catalog/regex-scripts/regex-application` (`readScopedRegexMode`, `useApplyRegex`)
  - `src/features/catalog/chats/index` (`useCreateMessage`, `useDeleteMessage`, `useUpdateMessageExtra`, `useChat`, `chatKeys`)
  - `src/features/catalog/characters/index` (`characterKeys`)
  - `src/features/catalog/gallery/index` (`invalidateGalleryImagesForChat`, `invalidateGalleryImagesForManagedAttachments`)
  - `src/features/catalog/personas/index` (`personaKeys`)
  - `src/engine/contracts/types/chat` (type `Message`)
  - `src/engine/shared/text/generation-guide` (`buildGuidedGenerationInstructionMessage`)
- Shared stores, APIs, hooks & UI:
  - `src/shared/stores/chat.store` (`useChatStore`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/api/message-attachment-api` (`prepareManagedImageAttachmentBatch`, `deletePreparedManagedImageAttachments`, type `PreparedManagedImageAttachments`)
  - `src/shared/lib/ephemeral-attachment-drafts` (`ephemeralAttachmentDrafts`)
  - `src/shared/lib/chat-attachment-images` (`prepareImageAttachment`)
  - `src/shared/lib/url-blob` (`blobToDataUrl`, `loadUrlBlob`)
  - `src/shared/lib/slash-commands` (`matchSlashCommand`, `getSlashCompletions`, type `SlashCommand`, type `SlashCommandContext`)
  - `src/shared/lib/chat-macros` (`createInputMacroResolverForChat`, `isPromptPreviewMacro`)
  - `src/shared/lib/chat-display` (`parseChatMetadata`)
  - `src/shared/lib/dialogue-quotes` (`formatTextQuotes`)
  - `src/shared/lib/textarea-quotes` (`applyTextareaQuoteFormat`)
  - `src/shared/lib/send-shortcuts` (`isSendShortcut`)
  - `src/shared/lib/status-shapes` (`presenceDotClass`)
  - `src/shared/lib/chat-scroll-events` (`requestChatScrollToBottom`)
  - `src/shared/lib/error-message` (`toUserMessage`)
  - `src/shared/lib/utils` (`cn`, type `AvatarCropValue`)
  - `src/shared/hooks/use-draft-translation` (`getDraftTranslationActionState`, `useDraftTranslation`)
  - `src/shared/components/ui/AvatarImage` (`AvatarImage`)
  - `src/shared/components/ui/UserQuickReplyIcon` (`UserQuickReplyIcon`)
  - `src/shared/components/ui/emoji-picker` (`EmojiPicker`)
  - `src/shared/components/ui/GifPicker` (`GifPicker`)
  - `src/shared/components/ui/SpeechToTextButton` (`SpeechToTextButton`)
- External packages: `react`, `react-dom` (`createPortal`), `@tanstack/react-query` (`useQueryClient`, type `InfiniteData`), `sonner` (`toast`), `lucide-react` icons.

## Public Contract

Export `ConversationInput` from `src/features/modes/conversation/components/conversation-input/index.ts`.

Props:

- `characterNames?: string[]` (default `[]`)
- `groupResponseOrder?: string`
- `chatCharacters?: Array<{ id: string; name: string; avatarUrl: string | null; avatarCrop?: AvatarCropValue | null; conversationStatus?: "online" | "idle" | "dnd" | "offline"; conversationStatusMessage?: string; conversationActivity?: string; conversationAvailabilityExplanation?: string }>`
- `onPeekPrompt?: (options?: PeekPromptOptions) => void`

## Store, Query & Settings Integration

- From `useChatStore`:
  - `activeChatId`, `isStreaming` (for `activeChatId`, e.g. `streamingChats[activeChatId]`), `delayedCharacterInfo` (for `activeChatId`), `activePersonaId`, `setInputDraft`, `clearInputDraft`, and `useChatStore.getState()` for `inputDrafts`, `stopGeneration`, `activeConnectionId`, `setPendingGuidedGeneration`, etc.
- From `useUIStore`:
  - `sendShortcut`, `quoteFormat`, `guideGenerations`, `speechToTextEnabled`, `showQuickRepliesMenu`, `quickReplyActions` (user custom quick replies), `autoTranslateInput` / `translateProvider` (check how `useGenerate` / `useDraftTranslation` / `useUIStore` expose input translation settings and `translateInput` from `useGenerate` or translation helper — inspect those team-owned neighbors).
- From `useGenerate()`:
  - `generate`, `retryAgents`, `translateInput` (verify exact return shape from `src/features/runtime/generation/index.ts`).
- From `useChat(activeChatId)` and `parseChatMetadata(activeChat?.metadata)`:
  - `chatName` (for placeholder when `characterNames.length > 1`)
  - `chatMetadata.showInputTranslateButton === true` controls visibility of the Translate Draft button
  - Chat metadata also feeds `readScopedRegexMode` and macro resolution (`createInputMacroResolverForChat`).
- From `useQueryClient()`:
  - Subscribe to `qc.getQueryCache().subscribe(...)` for `chatKeys.messages(activeChatId)` to track the latest message's role (`lastMessageRole`: `"user" | "assistant" | null`) from `InfiniteData<{ messages: Message[] }>` (check exact page shape of `chatKeys.messages(activeChatId)` in `src/features/catalog/chats/index.ts`).
  - Also keep a helper to find the latest assistant message from the cached pages for slash commands (e.g. `/illustrate` / `SlashCommandContext`).

## Attachment Pipeline & Ownership

- Attachment shape: `{ type: string; data: string; name: string }`.
- Ownership:
  - Must use `ephemeralAttachmentDrafts` with scope `"conversation"` (`ephemeralAttachmentDrafts.read("conversation", chatId)`, `.write(...)`, `.clear(...)`, and pending-read tracking if provided by `ephemeralAttachmentDrafts` — inspect `src/shared/lib/ephemeral-attachment-drafts.ts`).
  - Must **not** introduce a `pendingAttachmentDraftsRef` (enforced by `ConversationInput.attachment-drafts.spec.ts`).
- Supported file types:
  - Images: `file.type.startsWith("image/")` → processed with `prepareImageAttachment(file)`.
  - Text/structured files: `file.type.startsWith("text/")`, MIME `application/json`, `application/xml`, `application/yaml`, `application/x-yaml`, or lowercase extension in `{ csv, json, jsonl, log, markdown, md, txt, xml, yaml, yml }` → MIME inferred from extension if `file.type` is empty, read via `blobToDataUrl(file)`.
  - Max file size: 20 MB per file; show `toast.error(attachmentTooLargeMessage(file.name))` when exceeded.
  - Unsupported or unreadable files: show `toast.error(attachmentUnreadableMessage(file.name))`.
- Pending reads:
  - Track in-flight file reads so an indicator chip (`Reading file...` with spinner) displays while reading and the Send button is disabled while `isReadingAttachments` is true.
  - Scope reads to the `chatId` active when the read started so switching chats mid-read writes to the originating chat's ephemeral draft store without polluting the newly active chat's visible attachment state.
- Input methods:
  - Hidden `<input type="file" multiple accept="image/*,.txt,.md,.markdown,.json,.jsonl,.csv,.log,.xml,.yaml,.yml" />` triggered by the Attach (`+`) button.
  - Drag-and-drop on the input bar (`onDragOver`, `onDragLeave`, `onDrop`) with visual highlight (`isDragging` border/bg/shadow).
  - Clipboard paste (`onPaste`) extracting files/images from `clipboardData.items` / `clipboardData.files` (prevent default only when pasting files, not plain text).
- Preview chips:
  - Shown above the input bar whenever `attachments.length > 0 || isReadingAttachments`.
  - Each chip displays a `FileText` icon for non-image attachments, truncated filename (`max-w-[120px]`), and a remove (`X`) button.

## Text Draft Persistence & Textarea Behavior

- Uncontrolled `<textarea>` with `textareaRef` for crisp typing, mirrored to `hasInput` (`boolean`) via `syncInputState(value)`.
- Auto-resize textarea height on input up to 160px (`min(scrollHeight, 160)`), throttled/debounced cleanly; reset height to `"auto"` on clear.
- Quote formatting: apply `applyTextareaQuoteFormat` on input according to `quoteFormat` from `useUIStore`.
- Per-chat draft lifecycle:
  - On `activeChatId` change: flush previous chat's current textarea value to `setInputDraft` (or `clearInputDraft` if empty), then restore the new chat's text draft from `useChatStore.getState().inputDrafts[activeChatId]` and attachments from `ephemeralAttachmentDrafts.read("conversation", activeChatId)`.
  - Debounced 300ms save to `setInputDraft(activeChatId, value)` during typing.
  - Flush current draft on unmount and on window `pagehide`.
- `GENERATION_GUIDE_USED_EVENT` listener:
  - When a `CustomEvent<GenerationGuideUsedDetail>` fires for the current `activeChatId` and `textarea.value.trim() === detail.text`, clear the textarea, reset height, update `hasInput`, and `clearInputDraft(activeChatId)`.
- Placeholder text:
  - If `groupResponseOrder === "manual"`: `characterNames.length > 0 ? "Message freely; @" + characterNames[0] + " to get a reply" : "Message freely..."`
  - Otherwise: `characterNames.length > 1 && chatName ? "Message " + chatName + ", / for commands" : characterNames.length > 0 ? "Message @" + characterNames[0] + ", / for commands" : "Message..."`
- Saved persona statuses:
  - Do **not** expose or persist saved persona statuses anywhere in this module (enforced by `ConversationInput.saved-status-removal.spec.ts`).

## Send, Retry, Keep-Going & Stop States

- `isActuallyGenerating`: `isStreaming && !delayedCharacterInfo` (when a character reply is delayed/queued rather than actively streaming, the user can still send messages).
- `hasContent`: `hasInput || attachments.length > 0`.
- `canRetry`: `!hasContent && lastMessageRole === "user"`.
- `canKeepGoing`: `!hasContent && lastMessageRole === "assistant"`.
- `canSubmit`: `hasContent || canRetry || canKeepGoing`.
- Send button behavior:
  - Clicking when `isActuallyGenerating` calls `useChatStore.getState().stopGeneration()` (icon: `StopCircle`).
  - Clicking when idle calls `handleSend({ keepGoing: true })`.
  - Pressing the send keyboard shortcut (`isSendShortcut(e, sendShortcut)`) calls `handleSend()` (without `keepGoing: true`, so pressing Enter in an empty box retries a trailing user message if `canRetry`, but does **not** trigger keep-going on a trailing assistant message).
  - Icon states when not generating: `RefreshCw` if `showRetrySendState` (`canRetry`), `ChevronsRight` if `showKeepGoingSendState` (`canKeepGoing`), otherwise `Send`.
  - Title / `aria-label` reflects the active state (Stop generating / Retry / Continue or Keep going / Send).

## Send Paths & Rollback Semantics

When `handleSend(options?: { keepGoing?: boolean })` runs for an active `chatId`:

1. **Empty input handling:**
   - If trimmed text is empty and there are no attachments:
     - If `lastMessageRole === "user"`, trigger retry via `generate({ chatId })` (no new user message).
     - Else if `options?.keepGoing && lastMessageRole === "assistant"`, trigger keep-going via `generate({ chatId })`.
     - Otherwise no-op.
2. **Prompt preview macro (`isPromptPreviewMacro(raw)`):**
   - Clear textarea, draft, and attachments; call `onPeekPrompt?.({ userMessage, attachments })` and return.
3. **Send while streaming (`isStreaming` is true, e.g. delayed reply or sending another message mid-reply):**
   - Clear input/draft/attachments optimistically.
   - Apply user-input regex (`applyRegex.applyToUserInput` respecting `readScopedRegexMode`), optional input translation, and macro resolution (`createInputMacroResolverForChat`).
   - Prepare managed image attachments (`prepareManagedImageAttachmentBatch`) if images are attached, create the user message (`createMessage`), and update message extra (`updateMessageExtra`) with attachment metadata; if any step fails, roll back (delete created message and `deletePreparedManagedImageAttachments`, restore draft & attachments, show error toast via `sendFailureMessage`).
   - Invalidate gallery queries for chat/managed attachments when images were saved, request scroll to bottom (`requestChatScrollToBottom`), and if `groupResponseOrder !== "manual"` call `markMessageSentDuringReply(chatId)`.
4. **Slash commands (`matchSlashCommand(raw)`):**
   - Clear input/draft/attachments optimistically.
   - Build `SlashCommandContext` (inspect `src/shared/lib/slash-commands.ts` for exact required fields, including `chatId`, `activePersonaId`, `latestAssistantMessage`, `generate`, `illustrate` via `retryAgents(..., ["illustrator"], ...)`, query invalidations for `chatKeys` / `characterKeys` / `personaKeys`, `setFeedback`, `onPeekPrompt`, etc.).
   - Execute the matched command; display returned feedback in `SlashCommandFeedback`.
   - On failure (unless abort error), restore draft/attachments and show error toast via `commandFailureMessage`.
5. **Normal send:**
   - Snapshot raw text and attachments, clear input/draft/attachments optimistically, and track `userMessageAccepted = false`.
   - Apply user-input regex, optional input translation (with `translationFallbackMessage` toast if translation fails and falls back to original text), and macro resolution.
   - Extract `@mentions` against `characterNames` (longest-first case-insensitive matching on the raw input so multi-word names match before shorter prefixes).
   - **Manual group mode with no mentions (`groupResponseOrder === "manual" && mentioned.length === 0`):**
     - Post user message directly (same managed-attachment prepare + `createMessage` + `updateMessageExtra` + rollback on failure + gallery invalidation + `requestChatScrollToBottom`), without triggering AI generation.
   - **Otherwise (AI reply expected):**
     - Call `generate(...)` passing `chatId`, processed content, attachments, mentioned character names/targets if applicable, and `onUserMessageAccepted: () => { userMessageAccepted = true; }` (check exact `generate` option names in `src/features/runtime/generation/index.ts`).
     - If `generate` throws or rejects:
       - Only restore the user's draft and attachments if `!userMessageAccepted` (avoid duplicating an already-saved user message back into the box).
       - If `!isReportedGenerationFailure(error) && !isAbortError(error)`, show `toast.error(sendFailureMessage(...))`.

## Quick Reply Menu Actions

Shown when `showQuickRepliesMenu && quickReplyActions.length > 0` via `<QuickReplyMenu />`.

Built-in actions (available when `activeChatId` is set):

- **Post only** (`UserCheck` icon): saves the current message/attachments as a user message without triggering AI generation (same save + managed attachment + rollback + gallery invalidation + scroll-to-bottom pipeline). Disabled when `!hasContent` or reading attachments.
- **Guide reply** (`WandSparkles` icon): submits the current input as a guided generation instruction (via `/guided` slash command or `buildGuidedGenerationInstructionMessage` + `generate` — inspect `src/shared/lib/slash-commands.ts` and `src/engine/shared/text/generation-guide.ts` to match exact contract).
- **Impersonate**: triggers `/impersonate` (generates a suggested user reply into the input box or via slash command).
- **User custom quick replies**: appended via `buildUserQuickReplyMenuEntries(...)` using `<UserQuickReplyIcon />`, executing each custom quick reply's text/slash command.

## Autocomplete (`/` Slash Commands & `@` Mentions)

- **Slash commands:**
  - When input starts with `/` (and no space yet, or matching `getSlashCompletions`), show the slash completion popover above the input bar (`max-h-[min(18rem,45dvh)]`, scrollable).
  - Keyboard navigation: `ArrowDown` / `ArrowUp` cycle `selectedCompletion`, `Tab` or `Enter` inserts `/${cmd.name} ` and clears completions, `Escape` closes completions.
  - Clicking an item (`onMouseDown` with `e.preventDefault()`) inserts `/${cmd.name} `, updates draft, clears completions, and refocuses the textarea.
- **`@mention` autocomplete:**
  - When typing `@<query>` (preceded by start-of-string or whitespace) and `characterNames.length > 0`, filter `characterNames` case-insensitively.
  - Keyboard navigation: `ArrowDown` / `ArrowUp` cycle `selectedMention`, `Tab` or `Enter` inserts `@<name> ` replacing from `mentionStartPos` to cursor, `Escape` closes.
  - Clicking an item (`onMouseDown` with `e.preventDefault()`) calls `insertMention(name)`.

## Pickers, Controls & Failure Retry

- **Left controls:**
  - Desktop (`hidden sm:flex`): Attach button (`+`), `<QuickConnectionSwitcher />`, `<QuickPersonaSwitcher />`.
  - Mobile (`flex sm:hidden`, below textarea in wrapped layout): Attach button (`+`), `<QuickSwitcherMobile />`.
- **Right controls:**
  - **GIF button & `<GifPicker />`:** toggling closes Emoji picker. Selecting a GIF URL loads the blob via `loadUrlBlob(url)`, prepares it via `prepareImageAttachment`, and appends it to attachments (showing toast on failure).
  - **Emoji button & `<EmojiPicker />`:** desktop only (`hidden sm:block`); toggling closes GIF picker. Selecting an emoji inserts it at the current textarea selection, updates draft, and returns focus to the textarea.
  - **Manual character picker (`showCharPicker = groupResponseOrder === "manual" && (chatCharacters?.length ?? 0) > 1`):**
    - Button (`Users` icon) toggles a portal menu (`createPortal(..., document.body)`) positioned above/aligned to the button (repositioned on open/resize/scroll, closed on outside click or `Escape`).
    - Header: `"Trigger Response"`.
    - Lists each character in `chatCharacters` with `AvatarImage` (or initial fallback), `presenceDotClass(char.conversationStatus)` dot, name, and `getConversationCharacterStatusDetail(char)` subtitle; `title` uses `getConversationCharacterStatusTitle(char, char.name)`; `aria-label` is `Trigger response from ${char.name}`; dimmed (`opacity-60`) when `dnd` or `offline`.
    - When `guideGenerations && hasInput`: button highlights with `ring-1 ring-foreground/20`, tooltip becomes `"Trigger character response (guided)"`, and selecting a character triggers a guided response for that character (clearing the input/draft on use). Otherwise selecting a character triggers a normal response from that character (`generate({ chatId, forceCharacterId: char.id, ... })` — check exact option name in `useGenerate`).
  - **Translate draft button (`showDraftTranslateButton = chatMetadata.showInputTranslateButton === true`):**
    - Uses `useDraftTranslation()` and `getDraftTranslationActionState(...)`.
    - Shows `Languages` icon when idle, `StopCircle` when `isTranslatingDraft`.
    - Clicking cancels when translating, otherwise translates the textarea draft in place, applies `quoteFormat`, updates draft, and refocuses.
  - **Speech-to-text (`speechToTextEnabled`):**
    - Renders `<SpeechToTextButton disabled={!activeChatId} onTranscript={handleSpeechTranscript} className={CHAT_INPUT_ICON_BUTTON_CLASS} iconSize={16} />`.
    - `handleSpeechTranscript` inserts the transcript at the cursor with smart leading/trailing spaces, applies `formatTextQuotes(..., quoteFormat)`, resizes textarea, updates draft, and refocuses.
  - **Quick reply menu** (`QuickReplyMenu`) and **Send/Stop/Retry/Keep-going button** (as specified above).
- **Failure notice:**
  - Renders `<GenerationFailureNotice chatId={activeChatId} onRetry={handleRetryFailure} />` above the input bar.
  - `handleRetryFailure(retryRequest)`: if `retryRequest` is null, calls `handleSend()`; otherwise calls `generate({ ...retryRequest, chatId: activeChatId })`, showing `toast.error` only if `!isReportedGenerationFailure(error) && !isAbortError(error)`.
- **Button hygiene:** Every non-submit `<button>` should have `type="button"`.
