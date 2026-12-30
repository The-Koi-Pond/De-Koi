# Engine Chat Mode Services Clean-Room Specification (`#1580`)

This specification defines the exact behavioral, parsing, scheduling, summary, and autonomy contracts for the 6 chat-mode engine files under `src/engine/modes/chat/` (Tier B batch `TB-4`).

## Scope (6 files)

### Group A — Schedules & Autonomous Messaging (2 files)

1. `src/engine/modes/chat/schedules/schedule.service.ts`
2. `src/engine/modes/chat/autonomous/autonomous.service.ts`

### Group B — Commands, Impersonate Prompt, Summaries & Transcript Sanitizer (4 files)

3. `src/engine/modes/chat/core/summaries/transcript-sanitize.ts`
4. `src/engine/modes/chat/commands/impersonate-prompt.ts`
5. `src/engine/modes/chat/commands/character-commands.ts`
6. `src/engine/modes/chat/core/summaries/auto-summary.service.ts`

## Global Constraints

- Strict `knip` hygiene: export ONLY the exact symbols documented below.
- Must pass all existing specs under `src/engine/modes/chat/` plus `src/engine/modes/chat/provenance-tb4.golden.spec.ts`, `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic`, `pnpm check:unused`, `pnpm format:check`, and `pnpm build`.
- Relative `.js` imports between sibling files in `src/engine/modes/chat/` match TypeScript bundler/Node conventions used across `src/engine/`.

---

## Detailed File Specifications

### 1. `src/engine/modes/chat/schedules/schedule.service.ts`

#### Exported Types

- `WeekSchedule`: `{ weekStart: string; days: Record<string, Array<{ time: string; activity: string; status: "online" | "idle" | "dnd" | "offline" }>>; inactivityThresholdMinutes: number; idleResponseDelayMinutes?: number; dndResponseDelayMinutes?: number; talkativeness: number }`
- `ConversationRoutine`: `{ weekStart: string; generatedAt: string; sleep: string; busy: Array<{ when: string; summary: string; availability: "available" | "delayed" | "busy" | "unavailable" }>; freeish: string[]; replyStyle: string; checkInStyle: string; socialEnergy: { level: "low" | "medium" | "high"; reason: string }; inactivityThresholdMinutes: number; idleResponseDelayMinutes?: number; dndResponseDelayMinutes?: number; talkativeness: number }`
- `GenerateConversationSchedulesInput`: `{ chatId: string; forceRefresh?: boolean; characterIds?: string[]; scheduleGenerationPreferences?: string }`
- `GenerateConversationSchedulesResult`: `{ results: Record<string, { status: string; schedule?: WeekSchedule; routine?: ConversationRoutine }>; schedules: Record<string, WeekSchedule>; routines: Record<string, ConversationRoutine> }`
- `ConversationAvailabilityDecision`: `{ source: "schedule" | "routine" | "fallback"; status: "online" | "idle" | "dnd" | "offline"; activity: string; availability: "available" | "delayed" | "busy" | "unavailable"; canReplyNow: boolean; canMessageFirst: boolean; delayKind: "none" | "short" | "long" | "blocked"; reason: string }`
- `ConversationAvailabilityExplanation`: `{ label: "Available" | "Delayed" | "Busy" | "Unavailable"; detail: string; message: string }`
- `ConversationAvailabilityAutonomousPolicy`: `{ canMessageFirst: boolean; canJoinCharacterExchange: boolean; inactivityThresholdMultiplier: number }`

#### Exported Functions & Behavior

- `getMonday(date: Date = new Date()): Date`: Monday of `date`'s week at local `00:00:00.000` (Sunday maps to previous Monday).
- `scheduleNeedsRefresh(schedule: Pick<WeekSchedule | ConversationRoutine, "weekStart">, now: Date = new Date()): boolean`: `getMonday(now).getTime() > new Date(schedule.weekStart).getTime()`.
- `getEnabledConversationRoutines(meta: Record<string, unknown>): Record<string, ConversationRoutine>`: enabled if `typeof meta.conversationSchedulesEnabled === "boolean" ? meta.conversationSchedulesEnabled : (hasRoutines || hasSchedules)`. Normalizes each routine entry (requiring non-empty `weekStart`, `generatedAt`, and at least one readable field among `sleep`, `busy`, `freeish`, `replyStyle`, `checkInStyle`, `socialEnergy.reason`; clamping `inactivityThresholdMinutes` to `[15, 360]` default 120, `talkativeness` to `[0, 100]` default 50, optional `idleResponseDelayMinutes` / `dndResponseDelayMinutes` to `[0, 120]`).
- `getEnabledConversationSchedules(meta: Record<string, unknown>): Record<string, WeekSchedule>`: returns `meta.characterSchedules` when enabled and non-empty object, else `{}`.
- `getCurrentStatus(schedule: WeekSchedule, now: Date = new Date())`: checks today's blocks (`Monday`..`Sunday`) for `start <= minute < end` (or `minute >= start` for overnight blocks where `start > end`); if none, checks previous day's overnight blocks (`start > end && minute < end`); otherwise `{ status: "online", activity: "free time" }`.
- `getAvailabilityDecision(profile, now = new Date(), fallbackActivity = "free time")`:
  - Routine detection: `profile` is non-null object, not array, and `!("days" in profile)`.
  - Routine status derivation:
    1. Sleep match (`sleep` text): `late night|night|asleep|sleep` matches `hour >= 23 || hour <= 4`; `mid-?morning|sleeps? in|late morning` matches `hour <= 9`; `early morning` matches `hour <= 6` -> `{ status: "offline", activity: routine.sleep }`.
    2. First `busy` entry matching both day (`weekday|school days|class days`, `weekend`, or named day(s) / any day) and period (`late night|after midnight`: `>=23||<=4`, `night|at night`: `>=20||<=4`, `morning`: `5..11`, `lunch|midday|noon`: `11..13`, `afternoon`: `12..17`, `dinner|after dinner|evening`: `17..22`, `after class|after work|gets? home`: `16..22`) -> maps `"available"->"online"`, `"delayed"->"idle"`, `"busy"->"dnd"`, `"unavailable"->"offline"`, `activity: entry.summary || entry.when`.
    3. First `freeish` entry matching timing -> `{ status: "online", activity: entry }`.
    4. `checkInStyle` matching timing -> `{ status: "online", activity: routine.checkInStyle }`.
    5. Default `{ status: "online", activity: "free time" }`.
  - Maps status -> `availability` (`online->available`, `idle->delayed`, `dnd->busy`, `offline->unavailable`), `delayKind` (`online->none`, `idle->short`, `dnd->long`, `offline->blocked`), `canReplyNow: status === "online"`, `canMessageFirst: status !== "offline"`, `reason: activity`, `source: "routine" | "schedule" | "fallback"`.
- `getAvailabilityExplanation(decision)`: maps `online->"Available"`, `idle->"Delayed"`, `dnd->"Busy"`, `offline->"Unavailable"`; strips trailing `[.!?]+` from `decision.reason || decision.activity || "free time"` (fallback `"free time"`); `message: "${label}: ${detail}."`.
- `getAvailabilityResponseDelay(decision, schedule?, urgent = false)`:
  - When `urgent`: `online|offline -> 0`, `idle -> (5 + random*10) * 1000`, `dnd -> (30 + random*60) * 1000`.
  - When not urgent: checks finite `idleResponseDelayMinutes` (for `idle`) or `dndResponseDelayMinutes` (for `dnd`), clamped `[0, 120]` * `60_000`; otherwise `online|offline -> 0`, `idle -> (60 + random*120) * 1000`, `dnd -> (120 + random*180) * 1000`.
- `getAvailabilityAutonomousPolicy(decision)`: if `!decision.canMessageFirst` -> `{ canMessageFirst: false, canJoinCharacterExchange: false, inactivityThresholdMultiplier: Infinity }`; else `{ canMessageFirst: true, canJoinCharacterExchange: decision.status !== "dnd", inactivityThresholdMultiplier: decision.status === "dnd" ? 3 : 1 }`.
- `generateConversationSchedules({ storage, llm }, input)`:
  - Validates chat exists (`"Chat not found"`) and `chat.mode === "conversation"` (`"Not a conversation chat"`).
  - Resolves connection via `resolveHelperRoute(storage, "schedules", { chatId })` falling back to `chat.connectionId` (supports `"random"` pool via `useForRandom`, specific ID via `loadConnectionRow`, or default/first connection); calls `noteHelperRun(storage, { task: "schedules", rule, connectionId, connection, chatId })`. Throws `"No connection configured"` if empty ID.
  - Uses `input.characterIds` if non-empty else `chat.characterIds`; throws `"No conversation characters are selected"` if empty.
  - Per character:
    - If `!forceRefresh` and existing routine fresh -> `{ status: "fresh", routine }`.
    - If `!forceRefresh` and no routine and existing schedule fresh -> `{ status: "fresh_legacy", schedule }`.
    - If `!forceRefresh`, checks other conversation chats (where schedules enabled) for fresh routine (`"shared"`) or fresh schedule (`"shared_legacy"`), preserving timing settings (`inactivityThresholdMinutes`, `idleResponseDelayMinutes`, `dndResponseDelayMinutes`) and syncing character extensions via `characterExtensionsPatch`.
    - Loads character (`"not_found"` if absent; `"skipped_assistant"` if `data.extensions.isBuiltInAssistant === true`).
    - Builds continuity context (previous routine or previous schedule + up to 2 week summaries, 7 day summaries, rolling summary capped 1200 chars, up to 8 recent character memories since previous weekStart; capped at 6000 chars) and active lorebook context (`resolveActiveLorebookScopeReason`, `loadLorebookEntriesForActivationBatch`, `lorebookEntryPassesContextFilters` with triggers `["chat", "conversation", "schedule"]`, entry max 1200 chars, total max 6000 chars).
    - Calls `llm.complete` (`temperature: 0.85`, `maxTokens: maxTokensOverride ?? 4096`), strips leading thinking blocks via `extractLeadingThinkingBlocks`, parses JSON (with fence/comment/trailing-comma/ellipsis/line repair).
    - Supports both fuzzy routine JSON (`status: "generated"`, deletes legacy schedule for that character) and legacy weekly `days` JSON (`status: "generated_legacy"`, validating `availability` labels and checking mismatches against `status`, inferring status from activity keywords when omitted).
    - Updates character extensions (`conversationStatus`, `conversationActivity`, `conversationStatusSource: "routine" | "schedule"`).
    - Records per-character `"error: <message>"` on failure. Throws if no requested character has a routine or schedule afterwards (surfacing first error message without `"error: "` prefix, or `"No usable routines were generated for this conversation"`).
    - Re-fetches fresh chat metadata, writes `patchChatMetadata` with `conversationSchedulesEnabled: true`, `characterRoutines`, `scheduleWeekStart: mondayStr`, and `characterSchedules` (or `null` if previously present and now empty), then syncs newly generated routines/schedules to other enabled conversation chats sharing those characters.

### 2. `src/engine/modes/chat/autonomous/autonomous.service.ts`

#### Exported Types & Functions

- Types: `AutonomousCheckResult`, `ConversationStatusResult`, `BusyDelayResult`.
- `getConversationStatus(storage, chatId)`:
  - Deduplicates concurrent in-flight calls per `(storage, chatId)` via a `WeakMap<StorageGateway, Map<string, Promise<ConversationStatusResult>>>`.
  - Loads chat (throws `"Chat was not found"` if absent) and unique `characterIds` via `storage.list("characters", { whereIn: { field: "id", values: characterIds } })`.
  - For each character: if routine needs refresh, tries inheriting a fresh routine from another conversation chat (deleting stale schedule for that char); else if schedule needs refresh, tries inheriting a fresh schedule; sets `needsRefresh = true` if stale and none inherited.
  - Computes `getAvailabilityDecision(profile, new Date(), profile ? "scheduled" : "unknown (no schedule)")` and `getAvailabilityExplanation(availability)`.
  - Syncs `conversationStatus`, `conversationActivity`, `conversationStatusSource`, `conversationAvailabilityExplanation` on character extensions via `characterExtensionsPatch` ONLY when at least one field actually changed (treating `null` and `undefined` as equal); collects updated IDs in `persistedCharacterIds`.
  - If any fresh availability was inherited, calls `storage.patchChatMetadata(chatId, nextMeta)`.
- `checkConversationAutonomous(storage, { chatId, userStatus?, maxFollowups? })`:
  - Returns `reason: "disabled"` if `meta.autonomousMessages !== true`, `"user_dnd"` if `userStatus === "dnd"`, `"scene_active"` if `meta.sceneStatus === "active"`.
  - Loads up to 80 recent messages with fields `["role", "createdAt", "characterId", "extra"]` and `fieldSelections: { extra: ["answersUserVersion"] }`, syncs in-memory `activity-state` from transcript (messages after last user message without `extra.answersUserVersion` count as autonomous follow-ups per character).
  - Builds autonomy profiles from enabled routines/schedules; for characters without one, synthesizes a scheduleless profile from `character.data.extensions.talkativeness` (default 50; values `<= 1` scaled `* 100`, clamped `[0, 100]`, threshold linear between 180..10m when `idle` or 360..30m when `active`). Excludes `meta.sceneBusyCharIds`.
  - Evaluates autonomous messaging: respects 5-minute `GENERATION_TIMEOUT_MS`, skips if `lastUserMessageAt === 0`, caps follow-ups at `clamp(floor(maxFollowups ?? 3), 1, 3)`, uses `baseThresholdMs = inactivityThresholdMinutes * 60_000 * policy.inactivityThresholdMultiplier`, doubles cooldown per follow-up (`2^sentCount`), ranks by `talkativeness + (status === "online" ? 20 : 0) - sentCount * 10`, returns top character with `reason: "user_inactivity"`.
  - Fallback when schedules or routines exist and no threshold triggered: if last message is `role === "user"`, generation is not active, and `inactivityMs >= 2 * 60_000`, picks the first non-scene-busy character whose policy has `canMessageFirst === true` and returns `{ shouldTrigger: true, characterIds: [id], reason: "user_inactivity", inactivityMs }`.
  - Otherwise `{ shouldTrigger: false, characterIds: [], reason: "waiting", inactivityMs: 0 }`.
- `getConversationBusyDelay(storage, { chatId, characterId })`: loads chat, derives decision from routine ?? schedule ?? null (fallback activity `"unknown"`), returns `{ delayMs: getAvailabilityResponseDelay(decision, profile), status: decision.status, activity: decision.activity }`.
- `checkConversationCharacterExchange(storage, { chatId, lastSpeakerCharId })`:
  - Returns `"disabled"` if `meta.characterExchanges !== true`, `"scene_active"` if `meta.sceneStatus === "active"`.
  - Hydrates activity state from messages if missing.
  - Requires `inactivityMs >= 30_000` and no active generation (auto-clearing after 5m).
  - Filters characters excluding `lastSpeakerCharId` where `policy.canJoinCharacterExchange === true`; picks random candidate and rolls `Math.random() * 100 <= candidate.weight` (`talkativeness`), returning `reason: "character_exchange"` or `"none"`.
- In-memory activity helpers (operating on `./activity-state.js`):
  - `recordUserActivity(chatId, { preserveGenerationInProgress? })`: updates `lastUserMessageAt = now`, clears `autonomousMessages`, clears `generationInProgressSince` unless `preserveGenerationInProgress` is true.
  - `recordAssistantActivity(chatId, characterId?)`: if state exists, updates `lastAssistantMessageAt = now`, increments `autonomousMessages.get(characterId)` (`count + 1, lastSentAt: now`) when `characterId` given, clears `generationInProgressSince`.
  - `markGenerationInProgress(chatId): number`: sets `generationInProgressSince = now` (creating state if absent) and returns `now`.
  - `clearGenerationInProgress(chatId, startedAt?)`: clears `generationInProgressSince` (only if `startedAt == null || state.generationInProgressSince === startedAt`).
  - `recordAutonomousClientPresence(chatId, status = "active")`: records `{ status, updatedAt: now }` on `state.clientPresence` (creating state if absent).

### 3. `src/engine/modes/chat/core/summaries/transcript-sanitize.ts`

- Export `stripConversationPromptTimestamps(content: string): string`:
  - Strips `<date>` / `<date="...">` / `</date>` tags (case-insensitive).
  - Strips leading timestamp tokens (`[HH:MM]`, `[H.MM]`, `[HH:MM am/pm]`, `[DD.MM.YY]`, `[DD.MM.YYYY]`, optionally preceded by list marker `- ` / `* `) at start of lines and immediately after `SpeakerName: ` (speaker label up to 80 chars without `:` or `\n`).
  - Strips trailing spaces/tabs before `\n`, collapses 3+ consecutive newlines to `\n\n`, and `.trim()`.

### 4. `src/engine/modes/chat/commands/impersonate-prompt.ts`

- Export `buildImpersonateInstruction({ customPrompt?, direction?, personaName?, personaDescription? }): string`:
  - Imports `DEFAULT_IMPERSONATE_PROMPT` from `../../../contracts/constants/impersonate`.
  - Trims `direction` and unwraps legacy bracket wrapper `^\[Impersonation instruction (?:\u2014|-) write \{\{user\}\}'s next response, steering it toward the following:\s*([\s\S]+?)\]$`.
  - `personaLabel = normalizeText(personaName) || "{{user}}"`.
  - Template rendering splits lines on `\r?\n`, drops lines containing `{{persona_description}}` when description is empty and lines containing `{{impersonate_direction}}` when direction is empty, then replaces all `{{user}}`, `{{persona_description}}`, `{{impersonate_direction}}`, joins with `\n`, trims.
  - When `customPrompt` is non-empty: renders `customPrompt`; if `customPrompt` did NOT contain `{{impersonate_direction}}` and `direction` is non-empty, appends `" " + punctuateDirection(direction)` (adds trailing `.` unless last char is one of `.!?)]}"'`).
  - Otherwise renders `DEFAULT_IMPERSONATE_PROMPT`.

### 5. `src/engine/modes/chat/commands/character-commands.ts`

- Exported types: `DirectMessageCommand`, `CreatePersonaCommand`, `CreateCharacterCommand`, `UpdateCharacterCommand`, `UpdatePersonaCommand`, `CreateLorebookCommand`, `UpdateLorebookCommand`, `CreatePresetCommand`, `CharacterCommand`.
- Export `parseReactionEmoji(value: string): string | null`: trims; returns trimmed emoji when it matches exactly one emoji (pictograph, 2-regional-indicator flag, or keycap `[0-9#*]\uFE0F?\u20E3`, with optional `\uFE0F`, skin-tone `\p{Emoji_Modifier}`, or ZWJ-joined pictographs), else `null`.
- Export `parseCharacterCommands(content: string, options?: { allowAngleMemoryCommands?: boolean }): { cleanContent: string; commands: CharacterCommand[] }`:
  - Parses all hidden commands (safe `QUOTED_PARAM_BLOCK` allowing `]` inside double-quoted values with `\"`/`\\`/`\n`/`\r`/`\t` escapes and no catastrophic backtracking):
    - `[schedule_update: ...]` (`status` in `online|idle|dnd|offline`, `activity`, `duration`)
    - `[cross_post: target="..."]`
    - `[selfie]`, `[selfie: context="..."]`, `[selfie: "..."]`, `[selfie: ...]`
    - `[memory: target="...", summary="..."]`, optional `<memory: target="...", summary="...">` (only when `allowAngleMemoryCommands` is true), and bare `[memory: Target, "summary"]` (when not starting with `target=`, supports straight & curly quotes)
    - `<influence>...</influence>` and `<note>...</note>` (content sanitized with `stripConversationPromptTimestamps`; ignored if empty)
    - `[react: emoji="..."]` / `[react: "..."]` / `[react: ...]` (validated via `parseReactionEmoji`)
    - `[scene: ...]` (supports straight and curly double quotes, keyed `scenario|description|prompt`, `background`, `plan` quoted or unquoted up to next key, or bare unkeyed scenario; ignored if no scenario)
    - `[spotify: ...]` (supports straight and curly double quotes; extracts `title` and `artist`, defaulting missing ones to `""`)
    - Assistant commands: `[create_persona: ...]`, `[create_character: ...]` (empty strings ignored), `[update_character: ...]` (empty strings allowed; parses all card fields, `tags`/`alternate_greetings` split on `||` or `,`, `talkativeness` clamped `[0,1]`, `fav` boolean, `depth_prompt_depth` non-negative floor, `depth_prompt_role` in `system|user|assistant`), `[update_persona: ...]` (empty strings allowed), `<create_lorebook>JSON</create_lorebook>`, `<update_lorebook>JSON</update_lorebook>`, `<create_preset>JSON</create_preset>`, `[create_lorebook: ...]` (inline `entries="name | keys | content | desc || ..."`), `[create_chat: ...]`, `[navigate: ...]`, `[fetch: ...]` (`fetchType` defaults `"character"`, accepts `character|persona|lorebook|chat|preset`).
  - If `commands.length === 0`, returns `{ cleanContent: content, commands }` untouched.
  - Otherwise strips all matched command patterns (stripping `<memory: ...>` only when `allowAngleMemoryCommands`), collapses `\n{3,}` to `\n\n`, and trims.
- Export `parseDirectMessageCommands(content: string): { cleanContent: string; commands: DirectMessageCommand[]; invalidCommands: number; invalidCommandRaws: string[] }`:
  - Matches `[dm: ...]`, reads `character` and `message` via `parseQuotedParam`, sanitizes `message` with `stripConversationPromptTimestamps`. Valid commands include `raw: match[0]`; missing/empty fields increment `invalidCommands` and push `match[0]` into `invalidCommandRaws`. Strips all `[dm: ...]` blocks from `cleanContent`, collapses `\n{3,}` to `\n\n`, and trims.

### 6. `src/engine/modes/chat/core/summaries/auto-summary.service.ts`

- Exported types: `ConversationSummaryBackfillResult`.
- Export `backfillConversationSummaries(capabilities: { storage: StorageGateway; llm: LlmGateway }, input: { chatId: string; maxMissingDays?: number; connectionId?: string | null; timeZone?: string | null; signal?: AbortSignal }): Promise<ConversationSummaryBackfillResult>`:
  - Respects `input.signal` throughout (throwing `Error("The operation was aborted.")` with `name = "AbortError"` when aborted; rethrows AbortError instead of recording as failed day/week).
  - Loads chat (throws `"Chat not found"` if missing); if `chat.mode !== "conversation"`, returns empty result with zero counts.
  - Clamps `maxMissingDays` to `[1, 60]` (default `14`), `rolloverHour` (`metadata.dayRolloverHour`) to `[0, 11]` (default `4`), resolves timezone via `normalizeUserTimeZone(metadata.promptTimeZone) ?? normalizeUserTimeZone(input.timeZone)`.
  - Resolves connection via `resolveHelperRoute(storage, "summaries", { job: "daily summary", chatId })` falling back to `resolveGenerationConnection(storage, chat, { connectionId: input.connectionId })`; records `noteHelperRun(storage, { task: "summaries", rule, connectionId, connection, job: "daily summary", chatId })`.
  - Loads chat messages and scopes from the last message with `extra.isConversationStart === true` (if any).
  - **Lazy loading / zero unnecessary reads:** Determine missing past days (and missing weeks) BEFORE calling `storage.get("characters", ...)` (or resolving character names / helper connections). If there are no missing past days or weeks to summarize, return early without querying `storage.get("characters", ...)`.
  - Groups messages with valid `createdAt` and non-empty `stripConversationPromptTimestamps(content)` into logical `DD.MM.YYYY` day buckets (subtracting `rolloverHour * 3_600_000` before formatting in `timeZone`), sorted chronologically.
  - Excludes today's logical date key and days already in `metadata.daySummaries`; processes up to `maxMissingDays` missing past days.
  - For each day: chunks transcript lines (`"${author}: ${content}"`) at `32_000` chars (up to 12 chunks); single chunk gets one `llm.complete` (`temperature: 0.3, maxTokens: 4096`), multi-chunk summarizes each part (`maxTokens: 2048`) then combines parts (`maxTokens: 4096`); strips thinking blocks (`extractLeadingThinkingBlocks`), parses JSON `{ summary, keyDetails }` (falling back to `{ summary: trimmed, keyDetails: [] }`), applies 300s timeout (`"Summary timeout"`), persists immediately via `storage.patchChatSummaries(chatId, { daySummaries: { [date]: entry } })`.
  - Weekly consolidation: groups `daySummaries` by Monday key (`DD.MM.YYYY`). For each week not yet in `weekSummaries` whose next Monday is `<= todayDateKey` and where EVERY past message day in that week now has a day summary, calls `llm.complete` with chronological `[DD.MM.YYYY]` blocks and range label `"${weekKey} – ${sundayKey}"`, then persists all newly consolidated weeks in one `storage.patchChatSummaries(chatId, { weekSummaries })` call.
  - Returns `{ generatedDays, consolidatedWeeks, generatedDaySummaries, consolidatedWeekSummaries, failedDays, failedWeeks, missingDayCount, processedDayCount, remainingMissingDayCount }`.

## Integration Alignment (`autonomous.service.ts`)

- `getConversationStatus(storage, chatId)`: MUST bulk-load characters via `storage.list("characters", { whereIn: { field: "id", values: characterIds } })` (NEVER `storage.get("characters", ...)` per character), and MUST populate `statuses[characterId].name` as `dataName || rowName || null` (trimmed `data.name` or `row.name`) so downstream callers (`start-generation.ts`) reuse the bulk-loaded names without re-fetching via `storage.get`.
- `checkConversationAutonomous(storage, input)` / `checkConversationCharacterExchange`: for scheduleless characters (those without a routine or schedule), MUST load each character via `storage.get("characters", characterId)` (NOT `storage.list("characters")`), matching callers/tests whose storage mock serves characters via `storage.get`, so `extensions.talkativeness` is read accurately (talkativeness 100 while idle -> 10 min inactivity threshold).
