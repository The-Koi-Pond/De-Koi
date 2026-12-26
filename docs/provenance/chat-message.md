# Chat Message: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the mode-aware chat message renderer (`ChatMessage`) previously implemented in `src/features/modes/shared/chat-ui/components/ChatMessage.tsx`. It is the only input the builder uses. It describes behavior, security/sanitization contracts, visual structure, props, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/shared/chat-ui/components/ChatMessage.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/shared/chat-ui/components/chat-message/` (for example: `index.ts`, `ChatMessage.tsx`, `chat-message-html.ts`, `chat-message-generation.ts`, `EditTextarea.tsx`, `MessageActionBar.tsx`, `MessageAttachmentsList.tsx`, `MessageAvatars.tsx`, `MessageOverlays.tsx`, `RoleplayMessageView.tsx`, `ConversationMessageView.tsx`, `SystemAndNarratorViews.tsx`).

Update:

- `src/features/modes/shared/chat-ui/index.ts` to re-export from `./components/chat-message`
- `src/features/modes/shared/chat-ui/components/ChatMessage.spec.tsx` to import `ChatMessage` from `./chat-message`
- `CLAUDE.md` line 65 to point to `src/features/modes/shared/chat-ui/components/chat-message/chat-message-html.ts` (replacing `ChatMessage.tsx`)

Verify `node scripts/code-provenance.mjs --fast src/features/modes/shared/chat-ui/components/chat-message` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `9a328c0424` (`--fast`):

| File                                                           | Not owned | Of lines |
| -------------------------------------------------------------- | --------: | -------: |
| `src/features/modes/shared/chat-ui/components/ChatMessage.tsx` |     1,701 |    2,423 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling components under `src/features/modes/shared/chat-ui/components/`:
  - `StreamingPendingIndicator`
  - `GenerationReplayDetailsModal`, `hasGenerationReplayDetails`
  - `ImagePromptPanel`
  - `SaveMomentAction`, `IllustrateMomentAction`
  - `SwipeJumpControl`
  - `MessageReasoningPanel`
  - `CharacterWebResearchCard`, `CharacterWebResearchSources`
  - `GenerationInterruptedStatus`
  - `RoleplayQualityCorrectionNotice`
  - `ResolvedAvatarImage`
  - `MessageAttachmentImagePreview`
  - `MessageMemoryIndicators`
- Sibling hooks & libs under `src/features/modes/shared/chat-ui/`:
  - `hooks/use-message-speech` (`useMessageSpeech`)
  - `lib/save-moment` (`buildSaveMomentSource`, type `SaveMomentDestination`, type `SaveMomentSource`)
  - `lib/message-thinking` (`readStoredThinking`)
  - `lib/message-attachments` (`isImageMessageAttachment`, `messageAttachmentsFromExtra`)
  - `lib/prompt-snapshot` (`resolvePromptSnapshotFromExtra`)
  - `lib/merged-group-label` (`mergedGroupDisplayLabel`, `mergedGroupNames`)
  - `lib/merged-message-cycle-clock` (`subscribeMergedMessageCycle`)
  - `types` (`CharacterMap`, `ExpressionAvatarResolver`, `MessageSelectionToggle`, `PeekPromptOptions`, `PersonaInfo`, `RegenerateOptions`)
- Feature & shared utilities:
  - `src/features/catalog/chats/index` (`useUpdateMessageExtra`)
  - `src/features/catalog/regex-scripts/regex-application` (`useApplyRegex`)
  - `src/engine/contracts/types/chat` (type `Message`, type `MessageExtra`, type `MessageSwipe`)
  - `src/shared/stores/chat.store` (`useChatStore`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/hooks/use-translate` (`useTranslate`)
  - `src/shared/api/local-file-api` (`resolveAvatarFileUrl`)
  - `src/shared/lib/utils` (`cn`, `copyToClipboard`, `normalizeAvatarCropValue`, type `AvatarCropValue`)
  - `src/shared/lib/markdown` (`applyInlineMarkdown`, `renderMarkdownBlocks`, `applyInlineMarkdownHTML`)
  - `src/shared/lib/chat-macros` (`createMessageMacroResolver`)
  - `src/shared/lib/chat-css` (`canonicalizeKeywordEscapes`, `parseTopLevelCssRules`, `sanitizeCssUrlFunctions`, `splitCssDeclarations`, `stripCssAtRuleStatements`, `stripCssComments`, `stripCssImportant`)
  - `src/shared/lib/text-blip-sound` (`playTextBlip`)
  - `src/shared/lib/dialogue-quotes` (`formatTextQuotes`, type `QuoteFormat`)
  - `dompurify`, `zustand/react/shallow` (`useShallow`), `react-dom` (`createPortal`), `lucide-react` icons

## Public Contract

Export `ChatMessage` (wrapped in `React.memo`) from `src/features/modes/shared/chat-ui/components/chat-message/index.ts`.

Props (`ChatMessageProps`):

- `message: Message & { swipes?: Array<{ id?: string; content: string; characterId?: string | null; extra?: MessageSwipe["extra"] }> }`
- `isStreaming?: boolean`
- `onDelete?: (messageId: string) => void`
- `onRegenerate?: (messageId: string, options?: RegenerateOptions) => void | Promise<void>`
- `onEdit?: (messageId: string, content: string) => void | Promise<void>`
- `onSetActiveSwipe?: (messageId: string, index: number) => void`
- `onToggleConversationStart?: (messageId: string, current: boolean) => void`
- `onToggleHiddenFromAI?: (messageId: string, current: boolean) => void`
- `onPeekPrompt?: (options?: PeekPromptOptions) => void`
- `onBranch?: (messageId: string) => void`
- `onOpenCharacterProfile?: (characterId: string, anchorRect: DOMRect) => void`
- `onSaveMomentSummary?: (source: SaveMomentSource) => void`
- `onIllustrateMoment?: (source: SaveMomentSource) => void | Promise<void>`
- `onCloneSceneFromHere?: (messageId: string) => void`
- `saveMomentDestinations?: readonly SaveMomentDestination[]`
- `onSaveMomentDestination?: (destinationId: string, source: SaveMomentSource) => void | Promise<void>`
- `isCloneSceneFromHereDisabled?: boolean`
- `isLastAssistantMessage?: boolean`
- `characterMap?: CharacterMap`
- `chatMode?: string`
- `isGrouped?: boolean`
- `personaInfo?: PersonaInfo`
- `groupChatMode?: string`
- `chatCharacterIds?: string[]`
- `expressionAvatarResolver?: ExpressionAvatarResolver`
- `messageDepth?: number`
- `messageIndex?: number`
- `messageOrderIndex?: number`
- `multiSelectMode?: boolean`
- `isSelected?: boolean`
- `onToggleSelect?: (toggle: MessageSelectionToggle) => void`
- `showInlineReasoning?: boolean` (default `false`)

## HTML & CSS Sanitization Pipeline

This is a security-critical boundary. All model/user HTML in chat must pass through DOMPurify plus the custom CSS sanitizer using helpers from `src/shared/lib/chat-css.ts`.

1. **Detection:**
   - Plain image URL check: `/^https?:\/\/\S+\.(?:gif|png|jpe?g|webp)(?:\?[^\s]*)?$/i` (used to suppress duplicate attachment previews when the message content itself is an image URL).
   - Meaningful HTML tag check: matches opening tags for standard HTML content tags (`div`, `span`, `style`, `table`, `p`, `br`, `img`, `a`, `ul`, `ol`, `li`, `h1`–`h6`, `em`, `strong`, `b`, `i`, `pre`, `code`, `section`, `article`, `header`, `footer`, `nav`, `button`, `input`, `form`, `label`, `select`, `option`, `textarea`, `canvas`, `svg`, `video`, `audio`, `source`, `iframe`, `hr`, `blockquote`, `details`, `summary`, `figure`, `figcaption`, `main`, `aside`, `mark`, `small`, `sub`, `sup`, `del`, `ins`, `abbr`, `time`, `progress`, `meter`, `output`, `dialog`, `template`, `slot`, `ruby`, `rt`, `rp`, `bdi`, `bdo`, `wbr`, `area`, `map`, `track`, `embed`, `object`, `param`, `picture`, `portal`, `datalist`, `fieldset`, `legend`, `optgroup`, `caption`, `col`, `colgroup`, `thead`, `tbody`, `tfoot`, `th`, `td`, `dl`, `dt`, `dd`, `kbd`, `samp`, `var`, `cite`, `dfn`, `q`, `s`, `u`, `font`, `center`).
2. **Markdown-only path** (when HTML tag regex does not match):
   - Renders `renderMarkdownBlocks(formatTextQuotes(text, quoteFormat), (segment, keyPrefix) => applyInlineMarkdown(segment, keyPrefix))`.
3. **HTML path** (when HTML tag regex matches):
   - Formats quotes via `formatTextQuotes(text, quoteFormat)`.
   - Extracts all `<style>...</style>` blocks into `rawStyleBlocks` and removes them from the HTML.
   - Protects newlines inside quoted attribute values (`"..."` / `'...'`), replaces remaining newlines with `<br style="display:block;margin:0.2em 0">` while preserving newlines inside `<svg>...</svg>` and removing source-formatting newlines directly between tags (`>\s*\n\s*<`), then restores attribute newlines.
   - Converts markdown image syntax `![alt](https?://...)` into `<img src="..." alt="..." loading="lazy" decoding="async">`.
   - Sanitizes via `DOMPurify.sanitize` with:
     - `ALLOWED_TAGS`: `a`, `abbr`, `aside`, `b`, `bdi`, `bdo`, `blockquote`, `br`, `caption`, `center`, `cite`, `code`, `col`, `colgroup`, `dd`, `del`, `details`, `dfn`, `div`, `dl`, `dt`, `em`, `figcaption`, `figure`, `font`, `footer`, `h1`–`h6`, `header`, `hr`, `i`, `img`, `ins`, `kbd`, `li`, `main`, `mark`, `nav`, `ol`, `p`, `pre`, `q`, `s`, `samp`, `section`, `small`, `span`, `strong`, `sub`, `summary`, `sup`, `table`, `tbody`, `td`, `tfoot`, `th`, `thead`, `time`, `tr`, `u`, `ul`, `var`.
     - `ALLOWED_ATTR`: `alt`, `class`, `color`, `colspan`, `data-spk`, `decoding`, `href`, `id`, `loading`, `rel`, `rowspan`, `src`, `style` (when `allowStyle: true`), `target`, `title`.
     - `ALLOW_DATA_ATTR: false`, `ALLOW_UNKNOWN_PROTOCOLS: false`.
     - `FORBID_TAGS`: `animate`, `embed`, `foreignObject`, `iframe`, `math`, `object`, `script`, `svg`, `style`.
     - `FORBID_ATTR`: `onerror`, `onload`, `onclick`, `srcdoc`.
   - Registers a DOMPurify `afterSanitizeAttributes` hook (once):
     - On `<a>` elements with `target`, forces `rel="noopener noreferrer"`.
     - On elements with `style`, runs `sanitizeChatStyleDeclarations` and either updates `style` or removes it if empty.
   - Converts standalone `***` or `---` lines (bounded by start/end or `<br>`) to `<hr style="margin:0.75em 0;border:0;border-top:1px solid var(--border)">`.
   - Applies `applyInlineMarkdownHTML`, then runs `DOMPurify.sanitize` a second time with `allowStyle: true`.
   - Sanitizes and scopes `rawStyleBlocks` under `.{htmlScopeClass}` where `htmlScopeClass = "mari-html-message-" + (message.id.replace(/[^a-zA-Z0-9_-]/g, "") || "content")`:
     - Strips comments, canonicalizes keyword escapes, strips `<style>`/`</style>`, strips `@import` and `@namespace`, strips `expression(...)`, `javascript:`, `vbscript:`, neutralizes `behavior:` / `-moz-binding:`, filters `url(...)` to only allow `data:image/` or `https?://`, strips `!important`.
     - Parses top-level CSS rules (`parseTopLevelCssRules`):
       - `@keyframes`: sanitizes each keyframe's declarations.
       - `@media`, `@supports`, `@container`, `@layer`: recursively scopes inner rules.
       - Other `@`-rules: dropped.
       - Normal rules: prefixes each selector with `scopeSelector` (replacing `:root`/`html`/`body` with `scopeSelector`, keeping keyframe stops `from`/`to`/`N%` and already-scoped selectors as-is), and sanitizes declarations.
     - Declaration sanitization (`sanitizeChatStyleDeclarations`):
       - Normalizes property names (lowercased, stripping vendor prefix `^-\w+-`).
       - Drops layout-escape properties (`all`, `animation*`, `backdrop-filter`, `bottom`, `clip-path`, `contain`, `content`, `filter`, `inset*`, `left`, `perspective`, `position`, `right`, `rotate`, `scale`, `top`, `transform*`, `translate`, `z-index`, `behavior`, `binding`).
       - Drops `expression(`, `javascript:`, `vbscript:`.
       - Drops runaway viewport units (`vh`/`vw`/`vmin`/`vmax`/`dvh`/`dvw`/`lvh`/`lvw`/`svh`/`svw`) and 5+ digit pixel values (`\d{5,}px`) on size properties (`width`, `height`, `min-width`, `min-height`, `max-width`, `max-height`).
       - Drops declarations whose `url(...)` fails the allowed-URL check (`data:image/` or `https?://`).
     - Escapes `<` as `\3c ` and strips `</style` before emitting `<style>{scopedCss}</style>`.
   - Wraps HTML in `<div className={cn("max-w-full overflow-hidden", htmlScopeClass)} style={{ contain: "layout paint" }} dangerouslySetInnerHTML={{ __html: finalHtml }} />`.

## Generation Label & Duration Formatting

- Searches generation records in priority order: `extra.generationInfo`, `extra.generationPromptSnapshot.generationInfo`, and `(message as { generationInfo?: unknown }).generationInfo`.
- Never shown for `user` messages.
- **Generation label** (`showModelName` / `showTokenUsage`):
  - When `showModelName`: first non-empty string from `model`, `modelName`.
  - When `showTokenUsage`: checks top-level and `.usage` for:
    - Prompt tokens: `tokensPrompt`, `promptTokens`, `prompt_tokens`, `inputTokens`, `input_tokens`.
    - Completion tokens: `tokensCompletion`, `completionTokens`, `completion_tokens`, `outputTokens`, `output_tokens`.
    - Cached prompt tokens: `tokensCachedPrompt`, `cachedPromptTokens`, `cached_prompt_tokens`, `cacheReadInputTokens`, `cache_read_input_tokens` -> `"cache hit {N}"` when `> 0`.
    - Cache write tokens: `tokensCacheWritePrompt`, `cacheWritePromptTokens`, `cache_write_prompt_tokens`, `cacheCreationInputTokens`, `cache_creation_input_tokens` -> `"cache write {N}"` when `> 0`.
    - Duration: `durationMs`, `duration_ms` -> `"{(ms / 1000).toFixed(1)}s"`.
    - Token usage formats as `"{p} prompt + {c} output tok"`, `"{p} prompt tok"`, or `"{c} output tok"`.
  - Joins non-empty parts with `" · "`.
- **Generation duration action button:** shown for non-user messages whenever `durationMs > 0`; formats `< 60s` as `"{s.toFixed(1)}s"` and `>= 60s` as `"{m}m {ss}s"`, with title `"Response generated in {label}"`.

## Macro, Regex, Identity, Colors & Avatars

1. **Scoped character map & identity:**
   - Filters `characterMap` to `chatCharacterIds` when `chatCharacterIds` is provided.
   - `charInfo = scopedCharacterMap.get(message.characterId)`; `primaryCharInfo = charInfo ?? first non-null value in scopedCharacterMap`.
   - For user messages, `msgPersona = extra.personaSnapshot ?? null`. `userName = msgPersona?.name ?? personaInfo?.name ?? "You"`. `charName = primaryCharInfo?.name ?? "Assistant"`.
   - Runs `useApplyRegex(chatCharacterIds)` (`applyToUserDisplay` for user, `applyToAIOutput` for assistant/narrator, untouched for system) with `createMessageMacroResolver`, `depth: messageDepth`, `scopedMode` (from `useChatStore.activeChat.metadata.scopedRegexMode`), and `characterId`, then applies `resolveDisplayMacros`.
2. **Merged group chats** (`groupChatMode === "merged" && !isUser && chatCharacterIds.length > 1`):
   - `mergedNames = mergedGroupNames(chatCharacterIds, characterMap)`, `mergedDisplayName = mergedGroupDisplayLabel(mergedNames)`.
   - `mergedAvatars`: one entry per character in `chatCharacterIds` that has an expression or base `avatarUrl`.
   - `mergedNameColors`: per-character `nameColor` or fallback palette `["#c084fc", "#f472b6", "#fb923c", "#4ade80", "#60a5fa", "#facc15"]`.
   - Crossfading cycle driven via `subscribeMergedMessageCycle` + DOM refs (`opacity` 0/1 on `mergedAvatarRefs`, `mergedAvatarTailRefs`, and `[data-cycle-name]` spans — zero React re-renders per tick), observed via `IntersectionObserver` so off-screen messages unsubscribe, and skipped when `document.visibilityState === "hidden"`.
3. **Avatars & crops:**
   - Expression avatar override via `expressionAvatarResolver?.(message, isUser ? "persona:" + personaExpressionId : message.characterId)` overrides `baseAvatarUrl` and clears `avatarFilePath`, `avatarFilename`, and `avatarCrop`.
   - Compact avatar chips keep saved `avatarCrop` (both circles and rectangles); large Roleplay panel/tail images render with `crop={null}` and `object-top`.
   - Character fallback (no avatar, non-user, non-merged): shows uppercase first initial of `primaryCharInfo.name` if present, else `<Bot>` icon. User fallback shows `<User>` icon.
   - Clicking an avatar resolves full-resolution file URL via `resolveAvatarFileUrl(avatarFilename, avatarFilePath)` when present (caching resolved URL) and opens the image lightbox.
   - Clicking a non-user, non-merged character name calls `onOpenCharacterProfile(message.characterId, button.getBoundingClientRect())` with `aria-label="Open {displayName} profile"`.
4. **Colors & typography:**
   - Reads `chatFontSize`, `chatFontColor`, `chatFontOpacity`, `roleplayAvatarStyle`, `roleplayAvatarScale`, `textStrokeWidth`, `textStrokeColor`, `showModelName`, `showTokenUsage`, `showMessageNumbers`, `guideGenerations`, `theme`, `collapseHiddenMessages`, `editMessagesOnDoubleClick`, `quoteFormat`, `textBlipMode`, `customTextBlipSound` from `useUIStore` (`useShallow`).
   - Roleplay bubble background uses `boxColor` if set, else theme-aware `rgba(var(--rp-user-bubble-rgb, ...), ...)` / `rgba(var(--rp-assistant-bubble-rgb, ...), ...)` scaled by `chatFontOpacity / 100`.
   - `nameColor` starting with `"linear-gradient"` applies gradient text clipping styles (`WebkitBackgroundClip: "text"`, `WebkitTextFillColor: "transparent"`, `display: "inline-block"`).

## Editing, Gestures, Hidden Messages & Sound

1. **`EditTextarea`:**
   - Uncontrolled `<textarea>` initialized with `formatTextQuotes(initialContent, quoteFormat)`, auto-resizing while freezing `[data-chat-scroll]` `scrollTop`, focusing with `preventScroll: true`.
   - Normalizes quotes on `onInput` while preserving cursor selection.
   - `Cmd/Ctrl + Enter` saves; `Escape` cancels (unless saving).
   - Buttons: Cancel (`aria-label="Cancel edit"`, `title="Cancel (Esc)"`), Save (`aria-label="Save edit"`, `title="Save (Cmd+Enter)"`, shows spinner while saving). Surfaces save error text inline if `onSave` rejects.
   - `handleSaveEdit` trims content and only calls `onEdit` if changed, then exits edit mode.
2. **Scroll restoration & external edit trigger:**
   - `startEditing` saves `scrollTop` of nearest `[class*='overflow-y']` ancestor and restores it in `useLayoutEffect` when `editing` toggles.
   - Listens for `window` event `"marinara:start-edit-message"` and enters edit mode if `detail?.messageId === message.id` and `onEdit` is provided.
3. **Click / double-click / mobile tap:**
   - In `multiSelectMode`, clicking anywhere on the message calls `onToggleSelect?.({ messageId: message.id, orderIndex: messageOrderIndex ?? 0, checked: !isSelected, shiftKey: e.shiftKey })`.
   - Double-click on desktop (or double-tap <= 350 ms on `(pointer: coarse)`) enters edit mode when `editMessagesOnDoubleClick && onEdit && !editing`, ignoring clicks inside interactive elements (`button, a, textarea, input, select, label, [role='button'], [contenteditable='true'], .mari-message-actions`).
   - Single tap on `(pointer: coarse)` toggles `showActions`; tapping outside `msgRef` (`touchstart`) dismisses `showActions`.
4. **Hidden from AI:**
   - `isHiddenFromAI = extra.hiddenFromAI === true || extra.hiddenFromAi === true`.
   - `isHiddenExpanded = isHiddenFromAI && (!collapseHiddenMessages || manuallyExpandedHidden || editing || !!isStreaming)`.
   - `isHiddenCollapsed = isHiddenFromAI && collapseHiddenMessages && !isHiddenExpanded`.
   - Renders `HiddenFromAIBadge` in the header (clickable collapse/expand button with `aria-label` when `collapseHiddenMessages` is true; static badge with `title="Hidden from AI"` otherwise). Resets `manuallyExpandedHidden` when `message.id` changes or hidden/collapse flags clear.
5. **Streaming text blip:**
   - When `isStreaming && !isUser && !isSystem && !editing` and `message.content` grows with non-whitespace characters for the same `message.id`, calls `playTextBlip({ mode: textBlipMode, customSound: customTextBlipSound })`.

## Rendering Modes & Action Bar

1. **System messages (`isSystem`):**
   - Centered pill `.mari-system-message` / `.mari-system-message-content` showing `message.content`, multi-select highlight when selected, and hover delete button (`aria-label="Delete message"`) when `!multiSelectMode && onDelete`.
2. **Roleplay Narrator (`isRoleplay && isNarrator`):**
   - `.mari-message.mari-message-narrator.rpg-narrator-msg`, `data-card-css`, optional multi-select checkbox (`role="checkbox"`), amber-accented bubble with `Narrator` header divider (`hiddenFromAIHeader`, `genLabel`), italic `renderedContent` (unless `isHiddenCollapsed`), and hover delete button.
3. **Roleplay User/Assistant (`isRoleplay && !isNarrator`):**
   - Container: `.mari-message`, `mari-message-user flex-row-reverse` or `mari-message-assistant`, `data-message-id`, `data-message-role`, `data-card-css`, `data-grouped`, `style={{ "--roleplay-avatar-scale": roleplayAvatarScale }}`.
   - Optional multi-select checkbox (`role="checkbox"`, `aria-checked={isSelected}`, `aria-label={isSelected ? "Deselect message" : "Select message"}`).
   - Avatar presentation governed by `roleplayAvatarStyle`:
     - `"circles"` / `"rectangles"`: compact avatar column outside bubble (with `#messageIndex` underneath when `showActions || showMessageNumbers`), or spacer when `isGrouped`.
     - `"panel"`: glued in-bubble side panel (`!isGrouped`) with full-bleed `object-top` image + `.rpg-avatar-panel-tail` + bottom fade gradients matching `roleplayBubbleBg`; `#messageIndex` moves into the meta row.
     - `"none"`: no avatar or grouped spacer.
   - Meta row: `hiddenFromAIHeader`, name (`!isGrouped`), `formatTime(message.createdAt)`, `genLabel`, `<MessageMemoryIndicators isUser={isUser} memoryCapture={extra.memoryCapture ?? null} />`, optional panel `#messageIndex`.
   - Optional `"New Start"` divider (`isConversationStart`).
   - Bubble: `isHiddenCollapsed ? null`, `editing ? <EditTextarea />`, else `.mari-message-content` (`StreamingPendingIndicator` when streaming & empty, `.mari-streaming-reveal` wrapper while streaming, else `renderedContent`) + translation block (in-progress `"Translating…"` with Cancel button, or translated text).
   - Image attachments (`!editing && attachments.length > 0 && !IMAGE_URL_RE.test(message.content.trim())`): renders `<MessageAttachmentImagePreview>` for each image attachment, opening lightbox with `att.prompt`, with hover Regenerate image button (`onIllustrateMoment`, removes old attachment first via `useUpdateMessageExtra` and then calls `onIllustrateMoment(saveMomentSource)`) and Remove image button.
   - Swipes: `<SwipeJumpControl>` when `swipeCount > 1`.
   - Hover action bar (`.mari-message-actions`, reversed for user): Copy (briefly shows `✓` for 1.5s), `SaveMomentAction`, `IllustrateMomentAction` (if `onIllustrateMoment`), Translate, Generation Duration timer (if `generationDurationLabel`), Edit (if `onEdit`), Regenerate (if `onRegenerate`, highlighted with guided title/style when `guideGenerations`), Toggle Conversation Start (if `onToggleConversationStart`), Toggle Hidden From AI (if `onToggleHiddenFromAI`, Roleplay only), Peek Prompt (if `!isUser`), Stored Guidance (if `generationReplay`), View Thoughts (if `thinking && !isUser`), Branch (if `onBranch`, ref-locked pending state with spinner), Clone Scene From Here (if `onCloneSceneFromHere`, disabled by `isCloneSceneFromHereDisabled`), Delete (if `onDelete`), and TTS controls from `useMessageSpeech` (Pause/Resume & Restart when speaking and not loading; Speak/Stop/Loading button).
   - Post-bubble siblings:
     - `showInlineReasoning && !isUser && <MessageReasoningPanel reasoning={thinking} />`
     - `!isUser && extra.characterWebResearchRequest && <CharacterWebResearchCard ... />`
     - `!isUser && <GenerationInterruptedStatus ... />`
     - `!isUser && <RoleplayQualityCorrectionNotice ... />`
     - `!isUser && <CharacterWebResearchSources sources={extra.characterWebResearchSources} />`
     - `showThinking && thinking && <ThinkingModal>` (portaled to `document.body`, `"Model Thoughts"`, `aria-label="Close thoughts"`).
     - `generationReplay && <GenerationReplayDetailsModal>`
     - Image / Avatar lightbox overlay (`z-[100]`, click backdrop or close button `aria-label="Close image"` to dismiss, includes `<ImagePromptPanel prompt={avatarLightboxPrompt} />`).
4. **Conversation / Default Mode (`!isRoleplay && !isSystem`):**
   - Texting-style bubble layout (`.texting-bubble`, `.texting-bubble-user` / `.texting-bubble-other`), compact 32px circular avatar (with `invisible` when grouped), meta row (name omitted for user or grouped), `"New Start"` divider, bubble with edit/content/translation, attachments, swipes, action bar (identical to Roleplay except no Toggle Hidden From AI button and light-surface button styling), plus the same post-bubble siblings, modals, and lightbox.

## Intentional Improvements Over Old Code

- Split the 3,024-line monolith into focused files under `src/features/modes/shared/chat-ui/components/chat-message/`.
- Extract the HTML/CSS sanitizer (`chat-message-html.ts`), generation info formatting (`chat-message-generation.ts`), action bar (`MessageActionBar.tsx`), attachment list (`MessageAttachmentsList.tsx`), and modals/lightbox (`MessageOverlays.tsx`) to eliminate duplication between Roleplay and Conversation views.
