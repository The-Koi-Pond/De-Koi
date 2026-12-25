# TTS Config Card: Behavior Spec

Status: draft 2026-12-22. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Text-to-Speech configuration card rendered inside the Connections panel (`TTSConfigCard`), exported from `src/features/shell/settings/index.ts`. It is the only input the builder uses. It describes behavior, contracts, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/shell/settings/components/settings/TTSConfigCard.tsx`

Place the rebuilt module under `src/features/shell/settings/components/tts-config/` split into focused files (for example: `TTSConfigCard.tsx`, `tts-config-helpers.ts`, `TTSFieldPrimitives.tsx`, `CharacterVoicesSection.tsx`, `NpcDefaultVoicesSection.tsx`). Delete `src/features/shell/settings/components/settings/TTSConfigCard.tsx` in the same change, update `src/features/shell/settings/index.ts` to re-export `TTSConfigCard` from the new location, and update the import path in `src/features/shell/settings/components/settings/TTSConfigCard.narrator.spec.tsx`.

Verify `node scripts/code-provenance.mjs --fast src/features/shell/settings/components/tts-config` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `33a5234b03` (`--fast`):

| File                                                                | Not owned | Of lines |
| ------------------------------------------------------------------- | --------: | -------: |
| `src/features/shell/settings/components/settings/TTSConfigCard.tsx` |       975 |    1,189 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- `src/shared/hooks/use-tts.ts` (`useTTSConfig`, `useUpdateTTSConfig`, `useTTSVoices`)
- `src/features/catalog/characters/index.ts` (`useCharacterSummaries`)
- `src/shared/lib/tts-service.ts` (`ttsService`)
- `src/shared/lib/tts-dialogue.ts` (`clientSidePlaybackRate`)
- `src/shared/lib/character-display.ts` (`parseCharacterDisplayData`)
- `src/engine/contracts/types/tts.ts` (`TTSAudioFormat`, `TTSConfig`, `TTSSource`, `TTSVoiceAssignment`, `TTSVoiceMode`, `ELEVENLABS_TTS_LANGUAGE_OPTIONS`, `TTS_API_KEY_MASK`)
- `src/shared/components/ui/HelpTooltip.tsx` (`LabelWithHelp`)
- `src/shared/lib/error-message.ts` (`toUserMessage`)
- `src/shared/lib/utils.ts` (`cn`)
- `sonner` (`toast`)
- `lucide-react` icons (`Volume2`, `Key`, `Globe`, `Check`, `Loader2`, `RefreshCw`, `Play`, `Square`, `ChevronDown`, `ChevronUp`, `Plus`, `X`)

## Public Contract

- Exports `export function TTSConfigCard()` (no props).
- Re-exported from `src/features/shell/settings/index.ts` so `ConnectionsPanel.tsx` and its tests keep working without changing their import path.
- While `useTTSConfig()` has `isLoading === true`, render `null`.

## Provider Defaults & Constants

| Source (`TTSSource`) | Label               | Default Base URL            | Default Model            | Default Voice | Idle Subtitle           |
| -------------------- | ------------------- | --------------------------- | ------------------------ | ------------- | ----------------------- |
| `openai`             | `OpenAI-compatible` | `https://api.openai.com/v1` | `tts-1`                  | `alloy`       | `OpenAI-compatible TTS` |
| `elevenlabs`         | `ElevenLabs`        | `https://api.elevenlabs.io` | `eleven_multilingual_v2` | `""`          | `ElevenLabs TTS`        |
| `pockettts`          | `PocketTTS`         | `http://localhost:8000`     | `pocket-tts`             | `alba`        | `Local PocketTTS`       |

- ElevenLabs suggested models (for `<datalist id="elevenlabs-tts-models">`): `eleven_v3`, `eleven_multilingual_v2`, `eleven_flash_v2_5`, `eleven_turbo_v2_5`, `eleven_flash_v2`.
- Request timeout bounds: default `60_000` ms, min `1_000` ms, max `1_800_000` ms (30 minutes). Non-finite values fall back to `60_000`; finite values are rounded and clamped to `[1_000, 1_800_000]`.

## Draft State, Sync & Auto-Save

1. **Hydration:** Whenever `savedConfig` from `useTTSConfig()` becomes available or updates, populate local draft state from `savedConfig` (using the defaults above for optional fields: `source ?? "openai"`, `voicesPath ?? ""`, `audioFormat ?? "mp3"`, `narratorVoiceEnabled ?? false`, `narratorVoice ?? ""`, `voiceMode ?? "single"`, `voiceAssignments ?? []`, `npcDefaultVoicesEnabled ?? false`, `npcDefaultMaleVoices ?? []`, `npcDefaultFemaleVoices ?? []`, `requestTimeoutMs ?? 60_000`, `elevenLabsStability ?? 0.5`, `elevenLabsLanguageCode ?? ""`, `autoplayStreaming ?? false`, `dialogueOnly ?? false`, `fanficSoundEffects ?? false`, `speechInputProvider ?? false`, `voiceCallThinkingSounds ?? true`, `sttModel ?? ""`), and reset `saveStatus` to `"idle"`.
2. **Voices query:** Call `useTTSVoices(savedSource, savedConfig?.baseUrl ?? defaults[savedSource].baseUrl, savedConfig?.voicesPath ?? "", savedConfig?.enabled ?? false)` keyed on the _saved_ config so typing in the URL/path inputs does not refetch until saved.
   - Normalize `voicesData`: `voices = voicesData?.voices ?? []`, `voiceOptions = voicesData?.voiceOptions ?? voices.map(id => ({ id, name: id }))`, `voicesFromProvider = voicesData?.fromProvider ?? false`, `voicesProviderError = voicesData?.providerError`.
3. **Payload builder:** Builds a full `TTSConfig` from current draft state plus any partial overrides:
   - Always includes `dialogueScope: "all"` and `dialogueCharacterName: ""`.
   - Preserves `TTS_API_KEY_MASK` when `apiKey === TTS_API_KEY_MASK`, otherwise sends the draft `apiKey`.
4. **Debounced save (`scheduleSave`):**
   - Clears any pending debounce timer, resets `saveStatus` to `"idle"`, and clears `previewError`.
   - After 600 ms, calls `saveNow(payload)`.
   - On failure: sets `saveStatus` to `"error"` and calls `toast.error("Couldn't save the voice settings. Try again.")`.
   - Pending debounce timer is cleared on unmount.
5. **Immediate save (`saveNow`):**
   - Clears any pending debounce timer, sets `saveStatus` to `"saving"`, awaits `updateConfig.mutateAsync(payload)`, sets `saveStatus` to `"saved"`, and schedules a 2,000 ms reset back to `"idle"` (only if still `"saved"`).

## Header & Collapse Behavior

- Card container styled with a subtle rose/orange tint and rounded border, defaulting to **collapsed** (`expanded = false`).
- Header shows:
  - `Volume2` icon badge.
  - Title: `Text to Speech`.
  - Subtitle:
    - When `enabled` is false: `selectedSource.idleText`.
    - When `enabled` is true: `"{label} · {model || defaultModel} · {voiceLabel}{builtInSuffix}"` where:
      - `voiceLabel` is `Per character` (or `Per character · N custom` when `N > 0` assignments have both `characterId` and `voice`) in `per-character` mode, otherwise `voice || (source === "elevenlabs" ? "No voice selected" : selectedSource.voice)`.
      - `builtInSuffix` is `" (built-in voices)"` only when `source === "openai"` and `!voicesFromProvider`; otherwise `""`.
  - Enable toggle switch: `<label title={enabled ? "Disable TTS" : "Enable TTS"}>` showing `"On"` or `"Off"` with a checkbox that updates `enabled` and schedules save.
  - Expand/collapse button: `<button type="button" title={expanded ? "Collapse" : "Expand"}>` toggling `expanded` and showing `ChevronUp` / `ChevronDown`.

## Expanded Form Sections (in order)

1. **Source** (`<select>`): `OpenAI-compatible` (`openai`), `ElevenLabs` (`elevenlabs`), `PocketTTS` (`pockettts`).
   - Changing source resets draft state and schedules save with:
     - `source: nextSource`, `baseUrl: defaults.baseUrl`, `voicesPath: ""`, `apiKey: ""`, `model: defaults.model`, `voice: defaults.voice`, `audioFormat: "mp3"`, `narratorVoiceEnabled: false`, `narratorVoice: defaults.voice`, `voiceMode: "single"`, `voiceAssignments: []`, `npcDefaultVoicesEnabled: false`, `npcDefaultMaleVoices: []`, `npcDefaultFemaleVoices: []`, `elevenLabsLanguageCode: ""`.
2. **Base URL** (text input with `Globe` icon, monospace, provider-specific help text and placeholder). Changing the Base URL origin while `apiKey` is the masked placeholder clears `apiKey` to `""`.
3. **Voice Lookup Path** (`source === "openai"` only): monospace text input, placeholder `"/audio/voices"`.
4. **API Key** (`type="password"` input with `Key` icon): preserves `TTS_API_KEY_MASK` if unchanged; helper note explaining encryption at rest and how to keep or clear the key.
5. **Model** (text input, placeholder `selectedSource.model`):
   - For `elevenlabs`: attaches `list="elevenlabs-tts-models"` with `<datalist>` of the 5 suggested models and helper note distinguishing `eleven_v3`, `ttv` voice-design models, and NanoGPT `Elevenlabs-V3`.
6. **Audio Format** (`source !== "elevenlabs"` only): `<select>` with `MP3` (`mp3`) and `WAV` (`wav`).
7. **Request Timeout** (`type="number"`, `min={1000}`, `max={1800000}`, `step={1000}`): normalizes via timeout clamping helper and notes default `60000 ms` / max `1800000 ms`.
8. **Voice Option** (`<select>`): `One voice for all characters` (`single`) and `Selected per character` (`per-character`).
9. **All Characters Voice** (`voiceMode === "single"` only):
   - When `source === "pockettts"`: text input with `<datalist id="pockettts-voices">` populated from `voiceOptions`, placeholder `"alba or a voice URL/path"`.
   - Otherwise: `<select>` disabled when `fetchingVoices || voiceOptions.length === 0`, with:
     - For `elevenlabs`: `<option value="">Select an ElevenLabs voice</option>`.
     - When `fetchingVoices`: `<option value="">Loading voices…</option>`.
     - When `!fetchingVoices && voiceOptions.length === 0 && !voicesError`: prompt to enter API key/save/refresh (`elevenlabs`) or save config (`openai`).
     - When `!fetchingVoices && voicesError`: `<option value="">Could not load voices</option>`.
     - Options rendered as `option.name === option.id ? option.id : "${option.name} (${option.id})"`.
   - Adjacent Refresh button (`type="button"`, `title="Refresh voices from provider"`, `RefreshCw` icon spinning while fetching, disabled when `fetchingVoices || !savedConfig?.enabled`) calling `refetchVoices()`.
   - Contextual notes below:
     - If `voicesProviderError && !fetchingVoices`: error text showing `Provider voice lookup failed: {voicesProviderError}. Showing fallback voices.`
     - If `!voicesFromProvider`: provider-specific fallback note for `openai` (when `voices.length > 0`), `elevenlabs` (when `!fetchingVoices`), and `pockettts` (when `voices.length > 0`).
10. **Voice Input**:
    - Toggle `"Transcribe my voice with this provider"`: checked when `speechInputProvider && source !== "pockettts"`, disabled when `source === "pockettts"`.
    - When `source === "pockettts"`: note that PocketTTS can only speak.
    - When `speechInputProvider && source !== "pockettts"`: text input with `aria-label="Speech-to-text model"`, placeholder `"scribe_v1 (default)"` for `elevenlabs` or `"whisper-1 (default)"` for `openai`.
11. **Voice Call Sounds**:
    - Toggle `"Thinking sounds on voice calls"` bound to `voiceCallThinkingSounds`.
12. **Narrator Voice** (shown in both `single` and `per-character` modes):
    - Toggle label: `"Split quoted dialogue from narration"` in `single` mode; `"Use a narrator voice for Fanfic"` in `per-character` mode.
    - On toggle change:
      - Computes `nextNarratorVoice = narratorVoice.trim() || voice.trim()`.
      - If turning on and `nextNarratorVoice` is empty, forces `narratorVoiceEnabled` to `false` and schedules save with `narratorVoiceEnabled: false`.
      - Otherwise updates `narratorVoiceEnabled`, updates `narratorVoice` to `nextNarratorVoice` when turning on if changed, and schedules save.
    - When `narratorVoiceEnabled` is true:
      - `pockettts`: text input with `list="pockettts-voices"`, `aria-label="Narrator voice selection"`, trimmed on change.
      - Other sources: `<select aria-label="Narrator voice selection">` disabled when `fetchingVoices || voiceOptions.length === 0`, with ElevenLabs placeholder `"Select narrator voice"`, loading/empty options, and `voiceOptions` list, trimmed on change.
13. **Character Voices** (`voiceMode === "per-character"` only):
    - Shows `voicesProviderError` warning if present and not fetching.
    - Builds sorted character options from `useCharacterSummaries()` using `parseCharacterDisplayData({ data, comment })`, ignoring entries without `id`, formatted as `comment ? "${name} — ${comment}" : name`, sorted by `name.localeCompare`.
    - Empty state when `voiceAssignments.length === 0`: `"Add a character voice to route TTS by speaker."`.
    - Each row renders:
      - Character `<select>` with `"Select character"` placeholder; disables options already assigned in other rows. Changing updates `characterId` and `characterName`.
      - Voice `<select>` (disabled when `fetchingVoices || voiceOptions.length === 0`), with `"Select voice"` placeholder for `elevenlabs`.
      - Remove button (`type="button"`, `title="Remove character voice"`).
      - When `source === "elevenlabs"`: text input (`maxLength={80}`, `id="tts-voice-delivery-tag-{index}"`, `aria-label="Tag before every sentence for {assignment.characterName || 'this character'}"`, placeholder `"Tag before every sentence (empty: the card's accent, if it names one)"`) bound to `assignment.deliveryTag ?? ""`.
    - `"Add character voice"` button (`type="button"`): disabled when `voiceOptions.length === 0 || characterOptions.length === 0 || allCharactersAssigned`. Adds an assignment for the first unassigned character (or first character) with `voiceOptions[0]?.id ?? voice` and `deliveryTag: ""`.
    - Note when `characterOptions.length === 0`: `"Add characters in the Characters tab before assigning character voices."`.
14. **Random NPC Voices** (`source === "elevenlabs"` only):
    - Toggle `"Use default voices for random NPCs"`.
    - Gender matching for ElevenLabs voices:
      - Inspects normalized text from `name`, `id`, `description`, `category`, and `labels` entries for whole-word female markers (`female`, `feminine`, `woman`, `girl`, `lady`) first, then male markers (`male`, `masculine`, `man`, `boy`, `gentleman`).
      - If metadata does not specify gender, falls back to built-in default ElevenLabs name sets:
        - Male: `adam`, `antoni`, `arnold`, `baxter`, `bill`, `brian`, `callum`, `caleb`, `charlie`, `chris`, `clyde`, `daniel`, `darian`, `dave`, `drew`, `eddie`, `eldrin`, `eric`, `ethan`, `fin`, `finley`, `george`, `giovanni`, `harry`, `james`, `jeremy`, `joseph`, `josh`, `kaelen`, `kellan`, `lawrence`, `liam`, `michael`, `patrick`, `paul`, `roger`, `river`, `ryan`, `sam`, `sawyer`, `thomas`, `warren`, `will`, `wyatt`.
        - Female: `alice`, `alicia`, `aria`, `charlotte`, `domi`, `dorothy`, `elli`, `elara`, `elowen`, `emily`, `florence`, `freya`, `gigi`, `glinda`, `grace`, `jade`, `jessica`, `laura`, `lily`, `maisie`, `matilda`, `mimi`, `nicole`, `rachel`, `river`, `sarah`, `serena`, `talia`.
      - If a gender has no matched voices from the loaded list, falls back to displaying all `voiceOptions` with a note telling the user to choose manually.
    - Turning the toggle on populates `npcDefaultMaleVoices` and/or `npcDefaultFemaleVoices` with the matched default IDs when that pool is empty OR when both pools have the exact same non-empty set of IDs (unpartitioned).
    - Renders `Male NPC defaults` and `Female NPC defaults` checkbox grids showing `"{count} selected"` (or `"No ElevenLabs voices loaded yet."` when empty), plus notes on unclear gender and saving/refreshing when `!voicesFromProvider`.
15. **Speed** slider: `0.25` to `4.0`, step `0.05`, label `Speed — {speed.toFixed(2)}×`, ticks `0.25×`, `1.0×`, `4.0×`.
16. **Language** (`source === "elevenlabs"` only): `<select>` over `ELEVENLABS_TTS_LANGUAGE_OPTIONS` (option text `code ? "${label} (${code})" : label`). When non-empty, shows a note warning ElevenLabs may reject unsupported model/language pairs.
17. **Stability** (`source === "elevenlabs"` only): slider `0` to `1`, step `0.05`, label `Stability — {Math.round(elevenLabsStability * 100)}%`, ticks `Creative`, `Natural`, `Robust`.
18. **Auto-play** section with 5 toggles:
    - `Roleplay messages` (`autoplayRP`)
    - `Conversation messages` (`autoplayConvo`)
    - `Game narration` (`autoplayGame`)
    - `Stream as the model generates` (`autoplayStreaming`)
    - `Only read dialogues` (`dialogueOnly`, also passing `dialogueScope: "all", dialogueCharacterName: ""`)
19. **Fanfic Sound Effects** (`source === "elevenlabs"` only): toggle `"Play sound effects in Fanfic read-aloud"` (`fanficSoundEffects`).
20. **Actions footer & error banner**:
    - **Preview** button (`type="button"`):
      - `previewVoice` is `voiceAssignments.find(a => a.voice)?.voice ?? voice` in `per-character` mode, else `voice`.
      - Disabled when `!enabled || (!isStoppingPreview && source === "elevenlabs" && !previewVoice)` (remains clickable while `loading` or `playing` so users can cancel).
      - Title: `"Select an ElevenLabs voice first"` / `"Enable TTS first"` / `"Stop preview"` / `"Preview voice"`.
      - Label & icon: `Loading…` (`Loader2` spinning), `Stop` (`Square`), or `Preview` (`Play`).
      - Clicking when `playing` or `loading` calls `ttsService.stop()`.
      - Clicking when idle:
        - Clears `previewError`.
        - If `source === "elevenlabs"` and `!previewVoice`, shows `toast.error("Select an ElevenLabs voice before previewing.")` and returns.
        - Calls `saveNow(payload)` first (if save fails, sets `saveStatus` to `"error"` and surfaces `"Failed to save TTS settings before preview."`).
        - Calls `ttsService.speak("Hello! This is a preview of the text to speech voice.", "tts-preview", { throwOnError: true, voice: previewVoice, playbackRate: clientSidePlaybackRate(payload) })`.
        - Any error is converted via `toUserMessage(error, { fallback: "TTS preview failed. Try again." })`, stored in `previewError`, and shown via `toast.error`.
    - Subscribes to `ttsService.subscribe(...)` on mount; if state becomes `"error"`, sets `previewError` to `ttsService.getLastError() ?? "TTS preview failed."`.
    - Right-aligned save status indicator: `"Saving…"` (`Loader2`), `"Saved"` (`Check`), or `"Save failed"`.
    - Inline error banner below footer when `previewError` is non-null.

## Intentional Improvements Over Old Code

- Add explicit `type="button"` on all non-submit buttons (expand/collapse, refresh voices, preview, add/remove character voice) so they never accidentally submit an enclosing form.
- Keep all text sizes compliant with `pnpm check:text-size` (no sub-minimum font sizes).
- Split the 1,495-line monolith into focused files under `src/features/shell/settings/components/tts-config/`.
