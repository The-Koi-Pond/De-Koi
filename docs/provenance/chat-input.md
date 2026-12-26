# Chat Input: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the mode-aware shared chat composer (`ChatInput`, used by Roleplay and shared chat surfaces) previously implemented in `src/features/modes/shared/chat-ui/components/ChatInput.tsx`. It is the only input the builder uses. It describes behavior, attachment and draft pipelines, submitted-input recovery, send and quick-reply paths, slash autocomplete, Roleplay Enter-tip UX, pickers, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/shared/chat-ui/components/ChatInput.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/shared/chat-ui/components/chat-input/` (for example: `index.ts`, `ChatInput.tsx`, `chat-input-helpers.ts`, `use-chat-input-attachments.ts`, `use-chat-input-draft.ts`, `use-chat-input-send.ts`, `ChatInputCharacterPicker.tsx`).

Only export `ChatInput` from `src/features/modes/shared/chat-ui/components/chat-input/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/modes/shared/chat-ui/index.ts` to re-export `ChatInput` from `./components/chat-input` (replacing `export * from "./components/ChatInput"`)

Verify `node scripts/code-provenance.mjs --fast src/features/modes/shared/chat-ui/components/chat-input` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `332cdf2218` (`--fast`):

| File                                                         | Not owned | Of lines |
| ------------------------------------------------------------ | --------: | -------: |
| `src/features/modes/shared/chat-ui/components/ChatInput.tsx` |       800 |    1,463 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling chat-ui components & helpers:
  - `../QuickConnectionSwitcher` (`QuickConnectionSwitcher`)
  - `../QuickPersonaSwitcher` (`QuickPersonaSwitcher`)
  - `../QuickSwitcherMobile` (`QuickSwitcherMobile`)
  - `../SlashCommandFeedback` (`SlashCommandFeedback`)
  - `../QuickReplyMenu` (`QuickReplyMenu`, type `QuickReplyAction`)
  - `../submitted-input-recovery` (`createSubmittedInputRecoveryHarness`)
  - `../input-button-styles` (`CHAT_INPUT_ICON_BUTTON_CLASS`, `CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS`, `CHAT_INPUT_ICON_BUTTON_IDLE_CLASS`, `CHAT_INPUT_ICON_BUTTON_READY_CLASS`, `CHAT_INPUT_ICON_BUTTON_DISABLED_CLASS`)
  - `../../lib/chat-input-errors` (`attachmentTooLargeMessage`, `attachmentUnreadableMessage`, `commandFailureMessage`, `sendFailureMessage`, `translationFallbackMessage`)
  - `../../lib/custom-quick-replies` (`buildUserQuickReplyMenuEntries`)
  - `../../lib/missing-model-recovery` (`MISSING_MODEL_RECOVERY_MESSAGE`)
  - `../../lib/generation-guide-events` (`GENERATION_GUIDE_USED_EVENT`, type `GenerationGuideUsedDetail`)
  - `../../types` (type `PeekPromptOptions`)
- Runtime, catalog & engine:
  - `src/features/runtime/generation/index` (`GenerationFailureNotice`, `isReportedGenerationFailure`, `useGenerate`)
  - `src/features/catalog/regex-scripts/regex-application` (`readScopedRegexMode`, `useApplyRegex`)
  - `src/features/catalog/chats/index` (`useCreateMessage`, `useDeleteMessage`, `useUpdateMessageExtra`, `chatKeys`)
  - `src/features/catalog/characters/index` (`characterKeys`)
  - `src/features/catalog/gallery/index` (`invalidateGalleryImagesForChat`, `invalidateGalleryImagesForManagedAttachments`)
  - `src/features/catalog/personas/index` (`personaKeys`)
  - `src/engine/contracts/types/chat` (type `Message`)
  - `src/engine/shared/text/generation-guide` (`buildGuidedGenerationInstructionMessage`)
- Shared stores, APIs, hooks & UI:
  - `src/shared/stores/chat.store` (`useChatStore`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/api/message-attachment-api` (`prepareManagedImageAttachmentBatch`, `deletePreparedManagedImageAttachments`, type `PreparedManagedImageAttachments`)
  - `src/shared/lib/ephemeral-attachment-drafts` (`ephemeralAttachmentDrafts`, type `EphemeralAttachmentDraft`)
  - `src/shared/lib/chat-attachment-images` (`prepareImageAttachment`)
  - `src/shared/lib/url-blob` (`blobToDataUrl`)
  - `src/shared/lib/slash-commands` (`matchSlashCommand`, `getSlashCompletions`, type `SlashCommand`, type `SlashCommandContext`)
  - `src/shared/lib/chat-macros` (`createInputMacroResolverForChat`, `isPromptPreviewMacro`)
  - `src/shared/lib/chat-display` (`parseChatMetadata`)
  - `src/shared/lib/dialogue-quotes` (`formatTextQuotes`)
  - `src/shared/lib/textarea-quotes` (`applyTextareaQuoteFormat`)
  - `src/shared/lib/send-shortcuts` (`isSendShortcut`, `sendShortcutHint`)
  - `src/shared/lib/chat-scroll-events` (`requestChatScrollToBottom`)
  - `src/shared/lib/discovery-navigation` (`DISCOVERY_APP_EVENT`, type `DiscoveryAppEventDetail`)
  - `src/shared/lib/error-message` (`toUserMessage`)
  - `src/shared/lib/utils` (`cn`, type `AvatarCropValue`)
  - `src/shared/hooks/use-draft-translation` (`getDraftTranslationActionState`, `useDraftTranslation`)
  - `src/shared/components/ui/AvatarImage` (`AvatarImage`)
  - `src/shared/components/ui/UserQuickReplyIcon` (`UserQuickReplyIcon`)
  - `src/shared/components/ui/emoji-picker` (`EmojiPicker`)
  - `src/shared/components/ui/SpeechToTextButton` (`SpeechToTextButton`)
- External packages: `react` (`memo`, hooks, `ReactNode`), `react-dom` (`createPortal`), `@tanstack/react-query` (`useQueryClient`, type `InfiniteData`), `sonner` (`toast`), `lucide-react` icons.

## Public Contract

Export `ChatInput` (wrapped in `memo`) from `src/features/modes/shared/chat-ui/components/chat-input/index.ts`.

Props:

- `mode?: "conversation" | "roleplay"` (default `"conversation"`)
- `characterNames?: string[]` (default `[]`)
- `groupResponseOrder?: string`
- `chatCharacters?: Array<{ id: string; name: string; avatarUrl: string | null; avatarCrop?: AvatarCropValue | null }>`
- `onExpressionChange?: (characterId: string, expression: string, options?: { immediate?: boolean }) => void | Promise<void>`
- `onPeekPrompt?: (options?: PeekPromptOptions) => void`
- `renderAboveInput?: (getDraft: () => string) => ReactNode` — rendered at the top of the input container, above the slash-command popover; receives a `getDraft` reader.
- `renderInputAction?: (getDraft: () => string, setDraft: (text: string) => void) => ReactNode` — mode-specific buttons placed immediately before the Send/Stop button; receives `getDraft` and `setDraft` (which formats quotes, resizes textarea, syncs state/draft, and refocuses).

## Store, Query & Settings Integration

- From `useChatStore`:
  - `activeChatId`, `streamingChatId`, `isStreaming` (`isStreaming = isStreamingGlobal && streamingChatId === activeChatId`), `activeChat`, `currentInput`, `setInputDraft`, `clearInputDraft`, `setCurrentInput`, and `.getState()` for `inputDrafts`, `stopGeneration`, `activeChat`, `activeChatId`.
- From `useUIStore`:
  - `enterToSend`: `mode === "conversation" ? s.enterToSendConvo : s.enterToSendRP`
  - `guideGenerations`, `showQuickRepliesMenu`, `showQuickReplyPostOnly`, `showQuickReplyGuide`, `showQuickReplyImpersonate`, `userQuickReplyActions`, `speechToTextEnabled`, `quoteFormat`.
  - `useUIStore.getState().setEnterToSendRP(true)` from the Roleplay Enter-tip button.
- From `useQueryClient()`:
  - Read `chatKeys.messages(activeChatId)` directly via `qc.getQueryData<InfiniteData<Message[]>>(...)` (do NOT create a `useQuery` observer on an infinite query key) and subscribe to `qc.getQueryCache().subscribe(...)` for `event.type === "updated"` matching `chatKeys.messages(activeChatId)` so `lastMessageRole` and `latestAssistantMessage` stay reactive.
- Chat metadata:
  - Parse `activeChat?.metadata` (object or JSON string) via `parseChatMetadata`.
  - `showDraftTranslateButton = chatMetadata.showInputTranslateButton === true`.

## Attachment Pipeline & Ownership

- Uses `ephemeralAttachmentDrafts` scoped by `mode` (`"conversation"` or `"roleplay"`):
  - Subscribe to `ephemeralAttachmentDrafts.subscribe(...)` for `(changedMode === mode && activeChatId === changedChatId)`.
  - Track pending reads with `ephemeralAttachmentDrafts.pendingReads(mode, activeChatId)` and `ephemeralAttachmentDrafts.adjustPendingReads(mode, originChatId, delta)`.
  - Append finished reads via `ephemeralAttachmentDrafts.append(mode, originChatId, attachment)` so switching chats mid-read never leaks into another chat.
- Supported types:
  - Images (`file.type.startsWith("image/")`) → prepared via `prepareImageAttachment(file, displayName)`.
  - Text/structured files (`text/*`, `application/json`, `application/xml`, `application/yaml`, `application/x-yaml`, or lowercase extension in `{ csv, json, jsonl, log, markdown, md, txt, xml, yaml, yml }`) → read via `blobToDataUrl(file, "Failed to read file")` with MIME inferred from extension if `file.type` is empty.
  - Max 20 MB per file → `toast.error(attachmentTooLargeMessage(file.name))`.
  - Unsupported file → `toast.error(...)` explaining supported image/text types.
  - Read/prepare failure → `toast.error(attachmentUnreadableMessage(displayName))`.
- Input methods: hidden `<input type="file" multiple accept="image/*,.txt,.md,.markdown,.json,.jsonl,.csv,.log,.xml,.yaml,.yml" />`, drag-and-drop on input container (`isDragging` visual highlight), and clipboard paste (`onPaste`).
- Previews above the input box: image thumbnail (`h-8 w-8 rounded object-cover`) for images, `FileText` icon for text files, truncated filename (`max-w-[7.5rem]`), remove (`X`) button, plus `Reading file...` spinner chip while `isReadingAttachments`.

## Text Draft Persistence, Textarea & Events

- Uncontrolled `<textarea>` (`textareaRef`) with `syncInputState(value)` updating `hasInput` and `setCurrentInput(value)`.
- On input: apply `applyTextareaQuoteFormat(el, quoteFormat)`, update `hasInput` and `setCurrentInput`, debounce 300ms save to `setInputDraft` / `clearInputDraft`, rAF-batched auto-resize (`height = "auto"; height = scrollHeight + "px"`), and update slash completions.
- On `activeChatId` change: flush previous chat's text draft and attachments (`ephemeralAttachmentDrafts.replace`), then restore the new chat's text draft (`inputDrafts.get(activeChatId)`) and attachments (`ephemeralAttachmentDrafts.read(mode, activeChatId)`), and resize textarea.
- On unmount and on window `pagehide`: cancel pending timers/rAF and flush current text draft (and attachments on unmount).
- `DISCOVERY_APP_EVENT` listener: when `detail?.type === "open-chat-destination" && detail.destination === "slash-commands"`, if textarea is empty set value to `"/"` and run input handler (opening completions), then focus textarea.
- `GENERATION_GUIDE_USED_EVENT` listener: when `detail?.chatId === activeChatId` and `textarea.value.trim() === detail.text`, clear textarea, reset height, sync empty state, and `clearInputDraft(activeChatId)`.
- Dismiss slash command `feedback` automatically when `hasInput` becomes true.

## Submitted-Input Recovery

- Reuse `createSubmittedInputRecoveryHarness` from `../submitted-input-recovery` with snapshot `{ chatId, text, height, attachments, completions }`.
- Wire `readCurrent`, `restoreVisible`, `restoreInactive`, and `persistText` so failed or unsuccessful submissions restore text, height, attachments, and completions (either into the live textarea if the chat is still visible or back into `inputDrafts` + `ephemeralAttachmentDrafts` if the user switched chats).
- Use `.generation(submitted)` for slash commands, quick-reply slash commands, and normal AI generation (calling `markUserMessageAccepted()` from `onUserMessageAccepted`, `unsuccessful()` when `generate` returns `false`, and `failure(error)` on catch).
- Use `.postOnly(submitted)` for manual-mode send and Post-only quick reply (calling `markAuxiliaryDataRollbackFailed()` / `markSubmittedMessageRollbackFailed()` if cleanup fails, and passing `restored: recovery.restore` + `savedDataMayRemain: submissionRecovery.savedDataMayRemain` to `sendFailureMessage`).

## Send, Retry, Continue, Stop & Roleplay Enter Tip

- `canRetry = !isStreaming && lastMessageRole === "user"`.
- `canContinue = !isStreaming && mode === "roleplay" && lastMessageRole === "assistant"`.
- `sendButtonLabel`:
  - `isStreaming` → `"Stop generating"`
  - `hasInput || attachments.length > 0` → `"Send message"` (tooltip adds `(${sendShortcut})` when `sendShortcut` is present)
  - `canRetry` → `"Retry generation"`
  - `canContinue` → `"Continue response"`
  - else → `"Send message"`
- Clicking Send when `isStreaming` calls `useChatStore.getState().stopGeneration()`.
- Send paths (`handleSend`):
  1. Guard: return if `!activeChatId || isStreaming`; if `isReadingAttachments`, show `toast.info("Still reading attached files. Send will be ready in a moment.")` and return.
  2. Empty input: if `groupResponseOrder === "manual"`, return. Otherwise if latest message is `user`, or `assistant` in `roleplay` mode, call `generate({ chatId: activeChatId, connectionId: null })`.
  3. Normalize with `formatTextQuotes(raw.trim(), quoteFormat)`.
  4. Prompt preview macro (`isPromptPreviewMacro(normalized)`): clear input/completions/attachments/draft and call `onPeekPrompt?.({ userMessage: raw.trim(), attachments })`.
  5. Slash command (`matchSlashCommand(normalized)`): run with `SlashCommandContext` (including `mode`, `latestAssistantMessage`, `illustrate` with `illustratorManualRequest: true` and optional `illustratorGuidance`, `characters: chatCharacters`, `setSpriteExpression` wired to `onExpressionChange(characterId, expression, { immediate: true })`) and `submittedInputRecovery.generation(...)`.
  6. Missing connection check: if `activeChat && !activeChat.connectionId`, show `toast.error(MISSING_MODEL_RECOVERY_MESSAGE)` and return (do not clear input).
  7. Preprocess: `createInputMacroResolverForChat` + `applyToUserInput` (with `readScopedRegexMode`) + optional `translateInput` (with `translationFallbackMessage("sent")` fallback toast) + `resolveInputMacros`.
  8. Manual group mode (`groupResponseOrder === "manual"`): prepare managed image attachments, `createMessage` (`role: "user"`, `content: message`, `characterId: null`), `updateMessageExtra`, invalidate gallery for managed attachments, `requestChatScrollToBottom({ chatId, behavior: "auto" })`; full rollback + `submittedInputRecovery.postOnly` on error.
  9. Normal AI send: call `generate({ chatId, connectionId: null, userMessage: message, ...(pendingAttachments.length ? { attachments: pendingAttachments } : {}), onUserMessageAccepted })` with `submittedInputRecovery.generation(...)`, and invalidate gallery in `finally` if attachments were sent.
- Roleplay Enter tip (`localStorage` key `"de-koi:rp-enter-tip-seen"`):
  - In `roleplay` mode when `sendShortcut` is set (Enter adds newline), if the user presses unmodified `Enter` on a non-empty single-line draft and has not seen the tip, show an inline `role="status"` bar: `"Enter adds a new line here. {sendShortcut} sends (or tap the arrow)."` with `"Send with Enter"` (`setEnterToSendRP(true)` + dismiss + focus) and `"Keep it"` (dismiss).

## Quick Reply Menu, Slash Autocomplete & Controls

- **QuickReplyMenu** (`showQuickRepliesMenu && quickReplyActions.length > 0`, `disabled={quickReplyActions.every((action) => action.disabled)}`):
  - **Post only** (`showQuickReplyPostOnly`, `FileText` icon): posts user message + managed attachments with rollback & `submittedInputRecovery.postOnly`, no AI generation.
  - **Guide reply** (`showQuickReplyGuide`, `WandSparkles` icon): disabled if `requiresManualGuideTarget` (`groupResponseOrder === "manual" && characterNames.length > 1`) or `hasPendingAttachments` or `!hasInput`; runs `/guided ${text}`.
  - **Impersonate** (`showQuickReplyImpersonate`, `UserCheck` icon): disabled if `hasPendingAttachments` or `!hasInput`; runs `/impersonate ${text}`.
  - **Custom user quick replies**: appended via `buildUserQuickReplyMenuEntries(...)` with `<UserQuickReplyIcon />`.
- **Slash command autocomplete:**
  - Triggered when trimmed text starts with `/` and has no space (`getSlashCompletions(trimmed)`).
  - Keyboard: `ArrowUp`/`ArrowDown` cycle, `Tab` or unmodified `Enter` inserts `/${cmd.name} `, `Escape` dismisses. Clicking (`onMouseDown` with `e.preventDefault()`) inserts `/${cmd.name} `, calls input handler, and refocuses.
- **Layout & theme hook classes:**
  - Outer container has `mari-chat-input chat-input-container px-3 pb-3`.
  - Main input bar has `mari-chat-input-box` and `rounded-2xl border-2` (with `flex-wrap` when `roomyInput = mode === "roleplay"`).
  - Textarea has `mari-chat-input-textarea`, `aria-label="Message"`, `spellCheck`, `autoCorrect="on"`, `autoCapitalize="sentences"`; in `roomyInput` mode gets `order-first max-h-[min(24rem,45dvh)] min-h-[4.5rem] basis-full`, else `max-h-[12.5rem] min-h-[2.5rem]`.
  - Send/Stop button has `mari-chat-send-btn` (and `ml-auto` when `roomyInput`).
- **Controls in input bar:**
  - Paperclip attach button, `<QuickConnectionSwitcher className="hidden sm:flex" />`, `<QuickPersonaSwitcher className="hidden sm:flex" />`, `<QuickSwitcherMobile />` (`sm:hidden`).
  - Textarea.
  - Desktop Emoji button + `<EmojiPicker />` (`hidden sm:block`).
  - Manual character picker (`showCharPicker = !!chatCharacters && chatCharacters.length > 1 && !!groupResponseOrder`): portal menu (`createPortal(..., document.body)`) positioned above the button, `"Trigger Response"` header, character avatar/initial + name, guards against concurrent triggers for the same chat via ref, sends guided instruction when `guideGenerations && hasInput`.
  - Optional Translate draft button (`showDraftTranslateButton`), optional `<SpeechToTextButton />` (`speechToTextEnabled`), `<QuickReplyMenu />`, `renderInputAction?.(getDraft, setDraft)`, Send/Stop button.
- **Button hygiene:** Every non-submit `<button>` must have `type="button"`.
