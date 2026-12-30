# Shared Lib Core (CSS Sanitizer, Slash Commands, Markdown, TTS, Macros) — Clean-Room Specification

This document specifies the behavioral and security contracts for the 8 core `src/shared/lib/` modules rebuilt under issue `#1580` (`TB-1a`).

## Scope (8 files)

1. `src/shared/lib/chat-css.ts`
2. `src/shared/lib/creator-notes-css.ts`
3. `src/shared/lib/slash-commands.ts`
4. `src/shared/lib/markdown.tsx`
5. `src/shared/lib/tts-dialogue.ts`
6. `src/shared/lib/tts-service.ts`
7. `src/shared/lib/tts-audio-cache.ts`
8. `src/shared/lib/chat-macros.ts`

## Security & Behavioral Guarantees

- All existing unit/security tests in `src/shared/lib/` (`chat-css.spec.ts`, `chat-macros.spec.ts`, `markdown.spec.tsx`, `markdown.streaming.spec.ts`, `slash-commands.spec.ts`, `slash-commands.scene.spec.ts`, `tts-audio-cache.spec.ts`, `tts-dialogue.spec.ts`, `tts-service.spec.ts`) plus `provenance-tb1a.golden.spec.ts` MUST pass 100%.
- Never weaken any CSS/HTML security check (fixed-point stripping, CSS escape canonicalization, `url()`/`src()`/`image-set()`/`@import`/`@namespace`/`@font-face` restrictions, `:visited` neutralization, `:has()` removal, `position: fixed` -> `position: absolute`, theme token blocklist, `!important` iterative removal, `content:` HTML stripping & 200-char cap, `</style` breakout removal, `blockExternalImages` link fallback).

---

## Module Specifications

### 1. `src/shared/lib/chat-css.ts`

Exports:

- `export type ChatModeFilter = "roleplay" | "conversation";`
- `export interface ParsedCssRule { selector: string; body: string; }`
- `filterCssByMode(css: string, chatMode: ChatModeFilter): string`:
  - Matches `@chat-mode (roleplay|conversation|game) { ... }` using quote/escape/comment/brace-aware block scanning.
  - Emits CSS outside `@chat-mode` blocks in all modes, emits matching mode body, drops non-matching (and `game`) bodies, joins chunks with `"\n"`.
- `cssTargetsTypingIndicator(css: string): boolean`:
  - Strips comments and quoted strings, tests `/\.mari-typing|data-typing-name/i`.
- `stripCssComments(css: string): string`:
  - Strips `/* ... */` outside quoted strings (respecting CSS newline bad-string termination and `\` escapes).
- `canonicalizeKeywordEscapes(css: string): string`:
  - Outside quoted strings, decodes CSS escape sequences (`\XX` hex or `\c`) ONLY when the decoded character matches `/^[-A-Za-z@]$/`; preserves digit/punctuation escapes (like `.\32 xl`, `.w-1\/2`) and all string literal contents.
- `stripCssAtRuleStatements(css: string, ruleNames: readonly string[]): string`:
  - Strips `@<name>` statements outside strings (case-insensitive, word-boundary via non-ident char after name), consuming up to top-level `;` or `{` or EOF (respecting quotes & parentheses).
- `sanitizeCssUrlFunctions(css: string, isAllowedUri: (uri: string) => boolean, blockedUrlReplacement: string): string`:
  - Quote/paren-aware scanner matching `url(`, `src(`, `image-set(`, `-webkit-image-set(` when not preceded by ident char.
  - For `url`/`src`: unquotes + decodes CSS escapes, keeps verbatim if `isAllowedUri(uri)` else replaces with `blockedUrlReplacement`.
  - For `image-set`/`-webkit-image-set`: recursively sanitizes inner functions and replaces disallowed or unclosed string literals with `'"about:invalid"'`.
- `parseTopLevelCssRules(css: string): ParsedCssRule[]`:
  - Quote/escape/brace-aware parser splitting top-level `selector { body }` rules; bare `;` and stray `}` reset the prelude.
- `splitCssDeclarations(declarations: string): string[]`:
  - Splits on top-level `;` outside quotes and parentheses.
- `stripCssImportant(css: string): string`:
  - Iteratively strips `/!\s*important\b/gi` until fixed point.
- `stripDangerousCss(css: string): string`:
  - Strips comments, then runs up to 5 fixed-point passes of:
    1. `canonicalizeKeywordEscapes`
    2. `sanitizeCssUrlFunctions` allowing only `/^data:(?:image\/|font\/|application\/(?:font|x-font))/i`, replacing blocked URLs with `"url(about:invalid)"`
    3. `stripCssAtRuleStatements(out, ["import", "namespace"])`
    4. `@font-face { ... }`: kept ONLY if it has >=1 `url(...)`, EVERY `url(...)` is a font data URI (`data:font/` or `data:application/(?:font|x-font)`), and has no `\blocal\s*\(`; else replaced with `" "`
    5. Strips `expression(...)`, `javascript:`, `vbscript:`, `behavior:...`, `-moz-binding:...` (replaced with `" "`)
    6. Replaces `:visited` with `:link`
- `scopeChatCss(css: string, scopeSelector: string): string`:
  - Runs card-only sanitizer (up to 5 fixed-point passes: `stripDangerousCss`, strip `:has(...)`, `position: fixed` -> `position:absolute`, sanitize `content:` declarations — allow empty quotes, quoted text with `[<>]` stripped and capped at 200 chars, or allowed expressions `counter`/`counters`/`attr`/quote keywords/`none`/`normal`, else `content: ''`; strip `</style`; strip theme token declarations from the 34-token blocklist (`--background`..`--sidebar-ring`, `--color-background`..`--color-ring`); `stripCssImportant`; strip `</style`).
  - Namespaces `@keyframes <name>` -> `@keyframes mc-<name>` and non-keyword animation names in `animation`/`animation-name` declarations with `mc-`.
  - Namespaces kept `@font-face` family names to `"mc-font-<sanitized>-<fnv1a-base36-salt>"` (salted by `${scopeSelector}\\0${css}`) and rewrites matching quoted/unquoted `font`/`font-family` references.
  - Parses top-level rules: keeps `@keyframes` and `@font-face` intact, recursively scopes other `@`-rules (like `@media`), and scopes selector lists:
    - `:root`, `html`, `body` (standalone or prefix) -> `scopeSelector`
    - `[data-card-css]` standalone or followed by space -> `scopeSelector`
    - `[data-card-css]` chained with `:`/`[`/`.` when `scopeSelector` includes `[data-card-css=` -> replace prefix with `scopeSelector`
    - Otherwise `${scopeSelector} ${sel}`.

### 2. `src/shared/lib/creator-notes-css.ts`

- Exports `extractCreatorNotesCss(creatorNotes: string): { css: string; text: string }`:
  - Extracts all `<style ...>...</style>` blocks (case-insensitive), joins inner CSS with `"\n"`, returns trimmed remaining `text`.

### 3. `src/shared/lib/slash-commands.ts`

- Exports `SlashCommand`, `SlashCommandContext`, `buildSlashHelpText()`, `listSlashCommandHelp()`, `matchSlashCommand(input)`, `getSlashCompletions(partial)`.
- Built-in commands (with aliases):
  - `/roll` (`r`, `dice`): parses `(\d+)?d(\d+)([+-]\d+)?` (default `1d20`), posts narrator message `🎲 **${notation}** → **${sum}**${detail}`.
  - `/sys` (`system`): creates `system` message.
  - `/guided` (`narrator`, `narrate`, `nar`): calls `ctx.generate` with `buildNarratorInstructionMessage(args)` and `generationGuideSource: "narrator"`.
  - `/scene` (`rp`): checks `isActiveSceneChat(chat)` (returns `SCENE_INSIDE_SCENE_REFUSAL`), checks history when args empty, plans/creates scene via `startRoleplayScene`, switches active chat, runs opening generation with `openingGenerationGuide`.
  - `/amend` (`revise`): requires args + `ctx.latestAssistantMessage`, calls `ctx.generate` with `regenerateMessageId` and `buildAmendGenerationInstructionMessage`.
  - `/illustrate`: requires `ctx.latestAssistantMessage` and `ctx.illustrate`, calls `ctx.illustrate({ forMessageId, ...(guidance ? { guidance } : {}) })`.
  - `/continue` (`cont`): calls `ctx.generate({ chatId, connectionId: null })`.
  - `/as` (`respond`): matches character name case-insensitively in `ctx.characterNames`, calls `ctx.generate` with `userMessage: "[Respond as ${match}]"`.
  - `/emote` (`emotion`, `sprite`): supports listing emotes, `/emote joy`, `/emote "Character" joy`, `/emote "all" joy`, named args (`name=`, `character=`, `expression=`, `emotion=`, `sprite=`), exact or substring expression match via `spriteApi.list`, calls `ctx.setSpriteExpression` + `ctx.invalidate()`.
  - `/impersonate` (`imp`): reads `useUIStore.getState()` impersonate settings and calls `ctx.generate({ impersonate: true, ... })`.
  - `/impersonate_prompt` (`imp_prompt`): `reset`/`clear`/`default` clears `impersonatePrompt: null`, else strips surrounding straight/typographic quotes and patches chat metadata.
  - `/remind` (`reminder`, `timer`): parses `((?:\d+[hms])+)\s+(.+)`, schedules `setTimeout` that creates narrator `⏰ **Reminder:** ...` message, calls `invalidate()`, shows 30s toast.
  - `/random` (`rand`, `event`): triggers generation with narrator random event instruction.
  - `/goto` (`jump`, `scroll`): validates positive integer, calls `useChatStore.getState().requestGotoMessage(ctx.chatId, n)`.
  - `/help`: returns `buildSlashHelpText()`.
  - `/hide` & `/unhide`: parses 1-indexed positions/ranges (`5`, `3-8`, `2-5,9,12`), validates against `messages.length`, patches `hiddenFromAI`/`hiddenFromAi` only for messages whose state actually changes, invalidates, shows toast.
  - `/macros` (`macro`): returns categorized `SUPPORTED_MACROS` help text including `{{prompt}}`.

### 4. `src/shared/lib/markdown.tsx`

- Exports `MarkdownRenderOptions`, `applyInlineMarkdown(text, keyPrefix, _depth?, options?)`, `renderMarkdownBlocks(text, renderInline?, keyBase?, options?)`, `applyInlineMarkdownHTML(html)`, `stabilizeStreamingMarkdown(text)`.
- `applyInlineMarkdown`: backslash escapes, `![alt](https?://...)` (renders `<a target="_blank" rel="noopener noreferrer">` with `[Image: alt]` / `[External image]` when `options?.blockExternalImages`, else `<img loading="lazy" decoding="async" />`), `[text](https?://...)`, `` `code` `` (`.mari-md-inline-code`, no recursion), `==mark==` (`.mari-md-highlight`), `~~del~~` (`.mari-md-strikethrough`), `***bi***`, `**b**`, `__i__`, `*i*`, `_i_` (word-boundary guarded), max depth `6`.
- `renderMarkdownBlocks`: fenced code blocks (`.mari-md-codeblock` + `.mari-md-codeblock-lang`; unclosed fences render as plain text), escaped block markers, headings (`h1`–`h6`, `.mari-md-heading`), `<hr>`, standalone image lines, blockquotes (`.mari-md-blockquote`), tables (`.mari-md-table-wrapper` / `.mari-md-table` with alignment from separator row), task lists (`.mari-md-task-list` / `.mari-md-task-item` / `.mari-md-checkbox`), unordered (`.mari-md-ul`) and ordered (`.mari-md-ol`, `start` attribute when != 1) lists with nested indentation (`indent >= 2`).
- `applyInlineMarkdownHTML`: string-to-string HTML path escaping backslashed markdown punctuation to `&#code;`, converting fenced code blocks (with `<br>`), inline code, highlight, strikethrough, headings, bold-italic, bold, italics, and `&gt;` blockquotes.
- `stabilizeStreamingMarkdown`: skips when inside an unclosed code fence, skips leading `* ` list bullet on last line, tracks inline code and stacked `***`/`**`/`~~`/`==`/`*` markers, closes unclosed non-empty spans at end of streaming text.

### 5. `src/shared/lib/tts-dialogue.ts`

- Exports `TTSVoiceRequest`, `CachedTTSVoiceRequest`, `clientSidePlaybackRate`, `normalizeTTSCharacterName`, `hashTTSCacheKey`, `withTTSVoiceRequestCacheKeys`, `resolveTTSVoiceForSpeaker`, `resolveTTSNarratorVoice`, `splitTTSChunks`, `buildTTSVoiceRequests`.
- `clientSidePlaybackRate`: returns `1` unless `cfg.source === "openai"` and `!baseUrl.includes("api.openai.com")` and finite `speed > 0`.
- `normalizeTTSCharacterName`: lowercases, replaces `[_-]+` and `\s+` with single space, trims.
- `hashTTSCacheKey`: DJB2 (`5381`, `(hash * 33) ^ charCodeAt`, unsigned base36).
- `withTTSVoiceRequestCacheKeys`: stamps `cacheKey: chat-voice-line-v1:${messageId}:${index}:${messageHash}` and `cacheAliases: [chat-voice-line-text-v1:${textHash}]` incorporating full config signature + voice/speaker/tone/text.
- `resolveTTSVoiceForSpeaker`: supports synthetic narrator voice (`single` mode + `narratorVoiceEnabled`), `per-character` assignments (exact characterId, exact normalized name, unambiguous stripped base name), ElevenLabs `npcDefaultVoicesEnabled` gendered/neutral deterministic pool assignment, and fallback `config.voice`.
- `splitTTSChunks`: splits paragraphs, strips effect tags `{shake:...}` -> inner text, `[tag:...]` and `<...>` tags, splits chunks > 900 chars at sentence -> clause -> word -> hard-slice boundaries.
- `buildTTSVoiceRequests`: handles `<speaker="...">...</speaker>`, `dialogueOnly` (speaker tags, VN `[Name][Tag]: line`, quoted dialogue), auto-split narration/dialogue when `narratorVoiceEnabled` in `single` mode, drops empty ElevenLabs voice entries, maps synthetic narrator speaker to `"Narrator"`.

### 6. `src/shared/lib/tts-service.ts`

- Exports `ttsService` singleton (`subscribe`, `getState`, `getActiveId`, `getLastError`, `generateAudio`, `speak`, `speakSequence`, `stop`, `pause`, `resume`, `restart`).
- Tracks sequence counter to ignore stale async resolutions, manages `AbortController`, object URLs (`URL.createObjectURL`/`revokeObjectURL`), `HTMLAudioElement`, inter-part `pauseBeforeMs` waits, `lookahead` prefetching, `onPartStart`, `onPartAudible`, `onSoundEffectsFailed` (skips remaining `sound_effect` parts after first failure), `holdWaiters` for pausing between parts, and optional `id`-scoped `stop(id)`/`pause(id)`/`resume(id)`.

### 7. `src/shared/lib/tts-audio-cache.ts`

- Exports `clearTTSAudioCache()` and `getOrCreateCachedTTSAudioBlob(key, create, aliases?, signal?)`.
- Two-tier cache: 150-entry LRU `Map` in memory + IndexedDB database `"marinara-tts-audio-cache"` store `"voiceLines"` (index `"lastUsedAt"`).
- Deduplicates in-flight requests across `key` and `aliases` with per-caller `AbortSignal` reference counting: aborting one caller rejects only that caller with `AbortError`; the underlying `create` controller aborts only when `waiters` drops to `0`.

### 8. `src/shared/lib/chat-macros.ts`

- Exports `MacroCharacterData`, `MacroPersonaData`, `getChatCharacterIds`, `buildMessageMacroContext`, `resolveMessageMacros`, `createMessageMacroResolver`, `isPromptPreviewMacro`, `createInputMacroResolverForChat`.
- Appends active `altDescriptions` to persona `description` joined by `"\n"`, selects chat characters in `characterIds` order, resolves persona by `chat.personaId` or `isActive === true | "true"`, delegates to `resolveMacros(template, macroContext, { trimResult: false })`.
- `isPromptPreviewMacro`: matches `/^\{\{\s*(?:prompt|prompt_preview|preview_prompt)\s*\}\}$/i`.
