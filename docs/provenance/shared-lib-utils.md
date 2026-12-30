# Shared Lib Utilities — Clean-Room Specification

This document specifies the behavioral contracts for the 23 `src/shared/lib/` utility modules rebuilt under issue `#1580` (`TB-1b`).

## Scope (23 files)

### Group A — Binary, Media, Display & Parsing (11 files)

1. `src/shared/lib/zip.ts`
2. `src/shared/lib/png-parser.ts`
3. `src/shared/lib/regex-script-import.ts`
4. `src/shared/lib/chat-attachment-images.ts`
5. `src/shared/lib/character-display.ts`
6. `src/shared/lib/utils.ts`
7. `src/shared/lib/dialogue-quotes.ts`
8. `src/shared/lib/tracker-metadata.ts`
9. `src/shared/lib/avatar-color-extraction.ts`
10. `src/shared/lib/url-blob.ts`
11. `src/shared/lib/gallery-upload.ts`

### Group B — Dialogs, Voice, Input & Misc Helpers (12 files)

12. `src/shared/lib/agent-cadence.ts`
13. `src/shared/lib/app-dialogs.ts`
14. `src/shared/lib/custom-emoji.ts`
15. `src/shared/lib/character-import.ts`
16. `src/shared/lib/voice-recorder.ts`
17. `src/shared/lib/backgrounds.ts`
18. `src/shared/lib/send-shortcuts.ts`
19. `src/shared/lib/chat-display.ts`
20. `src/shared/lib/translate-text.ts`
21. `src/shared/lib/number-input.ts`
22. `src/shared/lib/draft-translation.ts`
23. `src/shared/lib/temperature-units.ts`

---

## Module Specifications

### 1. `src/shared/lib/zip.ts`

- `export type StoredZipFile = { name: string; data: string | Uint8Array };`
- `export function createStoredZip(files: StoredZipFile[]): Blob` (`type: "application/zip"`):
  - Writes valid uncompressed (method 0) ZIP archive with local headers (`0x04034b50`), central directory (`0x02014b50`), end-of-central-directory (`0x06054b50`), IEEE 802.3 CRC-32, DOS timestamp.
  - Normalizes paths (replaces `\` with `/`, sanitizes parts with `[^a-zA-Z0-9._ -]+` -> `_`, fallback `"file.txt"`) and deduplicates collisions via `-2`, `-3` before extension.

### 2. `src/shared/lib/png-parser.ts`

- `export async function parsePngCharacterCard(file: File): Promise<{ json: Record<string, unknown>; imageDataUrl: string }>`:
  - Validates 8-byte PNG signature (`[137, 80, 78, 71, 13, 10, 26, 10]`), throwing `"Not a valid PNG file"` on mismatch.
  - Scans chunks (`tEXt` and uncompressed `iTXt`) for keywords `"ccv3"` and `"chara"`, decoding UTF-8 JSON (direct or base64-encoded), stopping at `IEND`.
  - Prefers `"ccv3"` over `"chara"`; throws `"No character data found in PNG — this doesn't appear to be a SillyTavern character card"` if neither found.
  - Returns `{ json, imageDataUrl }` (via `FileReader.readAsDataURL`).

### 3. `src/shared/lib/regex-script-import.ts`

- `export async function importRegexScriptsForCharacter(importResult: { characterId?: string; character?: { data?: Record<string, unknown> } | unknown }): Promise<number>`:
  - Reads `character.data.extensions.regex_scripts`; skips entries missing `findRegex` or failing `isPatternSafe(pattern)`.
  - Parses `/pattern/flags` literals; maps placement `1 -> "user_input"`, `2 -> "ai_output"` (defaults to both when empty); derives `applyMode` via `regexApplyModeFromSillyTavern`; validates with `createRegexScriptSchema.parse`; creates via `storageApi.create("regex-scripts", payload)` with `Promise.allSettled`, returning count of fulfilled creations.

### 4. `src/shared/lib/chat-attachment-images.ts`

- `export interface PreparedImageAttachment { type: string; data: string; name: string; resized: boolean }`
- `export async function prepareImageAttachment(blob: Blob, displayName = "image"): Promise<PreparedImageAttachment>`:
  - Decodes via `createImageBitmap(blob)` (always closes bitmap in `finally`).
  - Passes through unchanged (`resized: false`) unless `image/gif`, `blob.size > 1.5MB`, or `width`/`height > 1536`.
  - Otherwise compresses to JPEG on white background across attempts `[{ edge: 1536, quality: 0.82 }, { edge: 1280, quality: 0.76 }, { edge: 1024, quality: 0.68 }]` until `<= 4MB` (throws `"Image attachment remains too large after compression"` if still over), replacing extension with `.jpg` and setting `resized: true`.

### 5. `src/shared/lib/character-display.ts`

- Exports `CharacterDisplayInfo`, `CharacterLookupAliasKind` (`"fullTitle" | "explicitAlias" | "parenthetical" | "titleLead"`), `CharacterLookupAliasCandidate`, `getCharacterLookupAliasCandidates`, `getCharacterTitle`, `parseCharacterDisplayData`.
- Extracts cleaned (`<= 96` chars) full titles, leading title before `-`/`–`/`—`, parenthetical `[...]`/`(...)` aliases, and explicit aliases after `aka`/`a.k.a.`/`also known as`/`alias(es)`/`nickname(s)` split on `|`, `/`, `;`, or newlines.
- `parseCharacterDisplayData` parses string/object `raw.data` safely (name fallback `"Unknown"`, trimmed `comment`).

### 6. `src/shared/lib/utils.ts`

- Exports `cn`, `generateClientId` (`crypto.randomUUID()` with fallback), `copyToClipboard` (`navigator.clipboard.writeText` with hidden `<textarea>` `execCommand("copy")` fallback), `AvatarCrop`, `LegacyAvatarCrop`, `AvatarCropValue`, `isLegacyAvatarCrop`, `parseAvatarCropJson`, `normalizeAvatarCropValue`, `getAvatarCropStyle`.
- Validates `AvatarCrop` (`srcWidth > 0`, `srcHeight > 0`, `srcX >= 0`, `srcY >= 0`, `srcX + srcWidth <= 1.001`, `srcY + srcHeight <= 1.001`) and `LegacyAvatarCrop` (`zoom > 0`, finite `offsetX`/`offsetY`).
- `getAvatarCropStyle`: returns `{}` when null or identity legacy crop without `fullImage`; `objectFit: "contain"` + optional `transform` for legacy `fullImage`; `position: "absolute"`, `width: ${100/srcWidth}%`, `height: ${100/srcHeight}%`, `left: ${(-srcX/srcWidth)*100}%`, `top: ${(-srcY/srcHeight)*100}%`, `maxWidth: "none"`, `maxHeight: "none"`, `objectFit: "fill"` for `AvatarCrop`.

### 7. `src/shared/lib/dialogue-quotes.ts`

- Exports `QUOTE_FORMATS = ["straight", "typographic"] as const`, `QuoteFormat`, `DIALOGUE_QUOTE_PATTERN_SOURCE`, `DIALOGUE_QUOTE_CAPTURE_GROUP_PATTERN_SOURCE`, `normalizeQuoteFormat`, `formatTextQuotes`, `stripSurroundingDialogueQuotes`.
- Preserves fenced code blocks, inline code, and HTML tags untouched during `formatTextQuotes`.
- Supports stripping `""...""`, `"..."`, `“...”`, `«...»`, `「...」`, `『...』`.

### 8. `src/shared/lib/tracker-metadata.ts`

- Exports `CharacterLookupDisplayRow`, `normalizeStringArray`, `normalizeMaybeJsonStringArray`, `normalizeLookupText`, `addExactNameLookups`, `addAliasLookups`.
- `addExactNameLookups` & `addAliasLookups` only register unambiguous (unique characterId) keys in tier order (`fullTitle`, `explicitAlias`, `parenthetical`, `titleLead`), never overwriting existing map entries.

### 9. `src/shared/lib/avatar-color-extraction.ts`

- `export async function extractColorsFromImage(imgSrc: string): Promise<[string, string, string]>`:
  - Draws image to `64x64` canvas (`crossOrigin = "anonymous"`), filters pixels with `a >= 128` and luminance in `[15, 240]` (rejecting `"Not enough color data in the avatar"` if `< 3`), runs 3-level median cut, sorts averaged colors by HSV saturation descending, returns `[nameHex, dialogueHex, "rgba(r, g, b, 0.25)"]`.

### 10. `src/shared/lib/url-blob.ts`

- Exports `loadUrlBlob` (supports `data:` URLs directly or GET via `urlBinaryApi.load`), `blobToDataUrl` (encodes bytes via `bytesToBase64`, Node-safe), `urlToDataUrl`, `downloadBlob`.

### 11. `src/shared/lib/gallery-upload.ts`

- Exports `describeGalleryUploadFailures` (lists up to 3 `${name} — ${reason}` joined by `"; "`, appends `; and ${extra} more`, ensures trailing sentence punctuation) and `runGalleryUploadBatch` (runs `Promise.allSettled`, throws `Error(describeGalleryUploadFailures(failures))` ONLY when `uploaded.length === 0 && failures.length > 0`).

### 12. `src/shared/lib/agent-cadence.ts`

- Exports `AgentRunIntervalMeta`, `getAgentRunIntervalMeta` (`illustrator`: 5/100 assistant messages; `lorebook-keeper`: 8/100; `card-evolution-auditor`: 8/100; `chat-summary`: 5/200 user messages; custom `!isBuiltIn`: 1/200 user messages; else `null`), `getCadenceInputValue` (`1 -> "Every run"`), `parseOptionalCadenceInputValue`, `parseCadenceInputValue`, `stepCadenceValue`.

### 13. `src/shared/lib/app-dialogs.ts`

- Exports `ConfirmDialogWithOptionResult`, `resolveActiveDialog`, `dismissActiveDialog`, `showAlertDialog`, `showConfirmDialog`, `showConfirmDialogWithOption`, `showPromptDialog`.
- Opening a new dialog resolves any previously active dialog with its dismiss fallback (`false`, `{ confirmed: false, optionChecked: false }`, `null`, or `undefined`) before opening in `useDialogStore`.

### 14. `src/shared/lib/custom-emoji.ts`

- Exports `CustomKind = "emoji" | "sticker"`, `CustomTagPatch`, `CustomKindValidation`, `slugifyCustomName` (lowercase alphanumeric + single `_`, trimmed, max 32 chars), `validateDimensionsForKind` (max 256 for emoji with sticker hint if `<= 512`; max 512 for sticker), `readImageDimensions`.

### 15. `src/shared/lib/character-import.ts`

- Exports `EmbeddedLorebookImportPreview` (`{ filename: string; success: boolean; name?: string; hasEmbeddedLorebook: boolean; embeddedLorebookEntries: number; error?: string }`), `hasLorebookEntries`, `readEmbeddedLorebookFromCharacterPayload` (reads `data.character_book` for `chara_card_v2`/`chara_card_v3`, else `raw.character_book`), `confirmEmbeddedLorebookImport`, `inspectCharacterFilesForEmbeddedLorebooks`.
- `confirmEmbeddedLorebookImport(characterName, embeddedLorebook)`: counts entries; when `entryCount === 0` returns `true` immediately without prompting; otherwise delegates to `confirmAction({ action: "import", resource: "embedded lorebook", name: characterName, message: ... })` from `./action-contracts`.
- `inspectCharacterFilesForEmbeddedLorebooks(files)`: returns `[]` if empty; otherwise constructs a `FormData`, appends each file under `"files"`, calls `importApi.stCharacterInspect<{ success: boolean; results: EmbeddedLorebookImportPreview[] }>(form)`, and returns `result.results.filter((item) => item.success && item.hasEmbeddedLorebook)`.

### 16. `src/shared/lib/voice-recorder.ts`

- Exports `VOICE_NEEDS_HTTPS_MESSAGE`, `UtteranceOptions`, `loadSpeechConfig` (30s TTL cache calling `ttsApi.config()`), `providerSpeechInputEnabled`, `canRecordAudio`, `openMicrophone`, `stopStream`, `startRecording`, `createSpeechStartDetector` (4 consecutive loud frames unguarded; 4 of last 6 frames at `2x` level while guarded), `recordUtterance` (WebAudio RMS meter polling every 50ms, abort/silence/max-utterance handling).

### 17. `src/shared/lib/backgrounds.ts`

- Exports `chatBackgroundMetadataToUrl` (passes through `USER_BACKGROUND_URL_PREFIX`, `https?:`/`data:`/`blob:`, `/` paths; wraps bare filenames with `userBackgroundUrl`) and `chatBackgroundUrlToMetadata` (strips `USER_BACKGROUND_URL_PREFIX` via `decodeLocalAssetPath`).

### 18. `src/shared/lib/send-shortcuts.ts`

- Exports `isSendShortcut(event, enterToSend)` (false if composing, non-Enter, or Shift; true if `enterToSend || ctrlKey || metaKey`) and `sendShortcutHint(enterToSend, env?)` (`null` if `enterToSend` or coarse pointer, else `"⌘+Enter"` on Apple or `"Ctrl+Enter"`).

### 19. `src/shared/lib/chat-display.ts`

- Exports `ChatDisplaySource`, `normalizeChatCharacterIds`, `parseChatMetadata`, `getChatDisplayName` (prefers non-empty `metadata.branchName`), `getConnectedChatDisplayName` (falls back to `chat.name` when display name is `"New Branch"`).

### 20. `src/shared/lib/translate-text.ts`

- Exports `translateText(text, options?)` reading `useTranslationStore.getState().config` and returning `result.translatedText` from `translationApi.translateText`.

### 21. `src/shared/lib/number-input.ts`

- Exports `getFiniteNumberInputValue(value, fallback, { min?, max? } = {})`.

### 22. `src/shared/lib/draft-translation.ts`

- Exports `translateDraftText(text, options?)`: trims text (returns `null` if blank), dynamically imports `./translate-text`, catches non-abort errors with `toast.error(toUserMessage(error, "translateDraft"))` and returns `null`.

### 23. `src/shared/lib/temperature-units.ts`

- Exports `TEMPERATURE_UNITS = ["celsius", "fahrenheit"] as const`, `TemperatureUnit`, `normalizeTemperatureUnit`.

## `src/shared/lib/utils.ts` — `getAvatarCropStyle` Exact Contract

- When `!crop`: return `{}`.
- When `isLegacyAvatarCrop(crop)`:
  - `isIdentityCrop = crop.zoom === 1 && crop.offsetX === 0 && crop.offsetY === 0`
  - `transform = "scale(" + crop.zoom + ") translate(" + crop.offsetX + "%, " + crop.offsetY + "%)"`
  - If `crop.fullImage`: return `{ objectFit: "contain", ...(isIdentityCrop ? {} : { transform }) }`.
  - Else if `isIdentityCrop`: return `{}`.
  - Else: return `{ transform }`.
- When current-format `AvatarCrop` (`{ srcX, srcY, srcWidth, srcHeight }`):
  - If `srcWidth <= 0 || srcHeight <= 0`: return `{}`.
  - ALWAYS return (even when `srcX === 0 && srcY === 0 && srcWidth === 1 && srcHeight === 1` — NEVER short-circuit full-frame current crops to `{}`!):
    - `position: "absolute"`
    - `width: "${100 / srcWidth}%"`
    - `height: "${100 / srcHeight}%"`
    - `left: "${(-srcX / srcWidth) * 100}%"`
    - `top: "${(-srcY / srcHeight) * 100}%"`
    - `maxWidth: "none"`
    - `maxHeight: "none"`
    - `objectFit: "fill"`
