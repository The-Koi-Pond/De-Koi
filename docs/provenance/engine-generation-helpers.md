# Engine Generation Helpers Clean-Room Specification (`#1580`)

This specification defines the exact behavioral, normalization, budget, validation, and preview contracts for 16 non-Tier-C helper files under `src/engine/generation/` (Tier B batch `TB-5b`). Tier C files (`prompt-assembly.ts`, `start-generation.ts`) are strictly out of scope and untouched.

## Scope (16 files)

### Group A — Records, Context, Replay, Input, Context Window & Validation Helpers (11 files)

1. `src/engine/generation/runtime-records.ts`
2. `src/engine/generation/active-characters.ts`
3. `src/engine/generation/agent-memory-runtime.ts`
4. `src/engine/generation/built-in-agent-fallback.ts`
5. `src/engine/generation/illustrator-settings.ts`
6. `src/engine/generation/regex-runtime.ts`
7. `src/engine/generation/context.ts`
8. `src/engine/generation/generation-replay.ts`
9. `src/engine/generation/start-generation-input.ts`
10. `src/engine/generation/context-window.ts`
11. `src/engine/generation/world-state-agent-result.ts`

### Group B — Lorebook Scanner, Sprites, Prompt Preview & Prompt Reviewer (5 files)

12. `src/engine/generation/sprite-expression-validation.ts`
13. `src/engine/generation/active-lorebook-scanner.ts`
14. `src/engine/generation/active-lorebooks.ts`
15. `src/engine/generation/prompt-preview.ts`
16. `src/engine/generation/prompt-reviewer.ts`

## Global Constraints

- Strict `knip` hygiene: export ONLY the exact symbols documented below.
- Must pass all existing specs under `src/engine/generation/` plus `src/engine/generation/provenance-tb5b.golden.spec.ts`, `tests/unit/prompt-snapshots/prompt-snapshots.spec.ts`, `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic`, `pnpm check:unused`, `pnpm format:check`, and `pnpm build`.

---

## Detailed File Specifications

### 1. `runtime-records.ts`

- Re-export `isRecord`, `readString` from `../shared/value-readers`; export `type JsonRecord = Record<string, unknown>`.
- `parseRecord(value)`: returns object if record, parses JSON object string, else `{}`.
- `parseArray(value)`: returns array if array, parses JSON array string, falls back to comma-split trimmed non-empty strings, else `[]`.
- `stringArray(value)`: `parseArray(value)` filtered to non-empty trimmed strings.
- `readNumber(value, fallback = 0)`: parses finite number or trimmed numeric string, else `fallback`.
- `readNonNegativeInteger(value, fallback)`: returns `parsed` if `Number.isInteger(parsed) && parsed >= 0`, else `fallback`.
- `boolish(value, fallback = false)`: handles boolean, number (`!== 0`), string (`false|0|no|off` -> false; `true|1|yes|on` -> true; else `fallback`).
- `bySortOrder(a, b)`: compares `readNumber(sortOrder ?? order ?? injectionOrder, 0)`, tie-breaking by `readString(createdAt).localeCompare(...)`.
- `oldestFirst<T>(rows)`: copies rows, flips if `length > 1 && first.createdAt > last.createdAt`, then stably sorts ascending by `createdAt`.
- `hiddenFromAi(message)`: `boolish(extra.hiddenFromAI ?? extra.hiddenFromAi, false)`.
- `newId(prefix)` -> `createId(prefix)`; `nowIso()` -> `systemClock.nowIso()`.

### 2. `active-characters.ts`

- `activeCharacterIds(chat)`: filters `stringArray(chat.characterIds)` excluding `parseRecord(chat.metadata).inactiveCharacterIds`.
- `assertRequestedCharacterIsActive(chat, characterId)`: if `requestedId` is in `chat.characterIds` AND in `inactiveCharacterIds`, throws `"This character is inactive in this group chat. Mark them active before generating a reply."`.
- `assertChatHasActiveCharacters(chat)`: if `chat.characterIds` non-empty and `activeCharacterIds(chat)` empty, throws `"At least one character must be active before generating a reply."`.

### 3. `agent-memory-runtime.ts`

- `loadAgentMemory(storage, agentId, chatId)`: lists `"agent-memory"` filtered by `{ agentConfigId: agentId, chatId }`, verifies matching IDs, parses JSON strings via `JSON.parse` (fallback raw string), returns `Record<string, unknown>`.

### 4. `built-in-agent-fallback.ts`

- `BUILT_IN_AGENT_TYPES = new Set(BUILT_IN_AGENTS.map(a => a.id))`.
- `builtInAgentType(agent)`: trims `agent.type` else `agent.agentType` else `""`.
- `isBuiltInAgent(agent)`: `BUILT_IN_AGENT_TYPES.has(builtInAgentType(agent))`.
- `buildBuiltInAgentFallback(type, { allowDisabled = false } = {})`: finds metadata in `BUILT_IN_AGENTS`, returns `null` if missing or `!meta.enabledByDefault && !allowDisabled`, else `{ id: "builtin:" + type, type, name, description, enabled: true, phase, connectionId: null, promptTemplate: "", settings: { ...getDefaultBuiltInAgentSettings(type), enabledTools: DEFAULT_AGENT_TOOLS[type] ?? [] } }`.

### 5. `illustrator-settings.ts`

- `IllustratorAvatarReferenceMode = "inherit" | "enabled" | "disabled"`.
- `illustratorAvatarReferenceMode(settings)`: `"disabled"` if `useAvatarReferencesOverride === "disabled"`, `"enabled"` if `boolish(useAvatarReferences, false)`, `"disabled"` if `useAvatarReferences != null`, else `"inherit"`.
- `illustratorAvatarReferencesEnabled(settings, chatMeta = null)`: `"enabled"` -> `true`, `"disabled"` -> `false`, `"inherit"` -> `boolish(chatMeta?.illustrationUseAvatarReferences, false)`.
- `serializeIllustratorAvatarReferenceSettings(mode)`: `"enabled"` -> `{ useAvatarReferences: true }`, `"disabled"` -> `{ useAvatarReferences: false, useAvatarReferencesOverride: "disabled" }`, `"inherit"` -> `{}`.

### 6. `regex-runtime.ts`

- `loadRuntimeRegexScripts(storage)`: lists `"regex-scripts"` sorted with `bySortOrder`.
- `applyRuntimeRegexScriptSnapshot(scripts, placement, input, options?)`: skips empty `input`, disabled scripts, scripts where `regexScriptSurfaces(script, targetIds.length > 0).savedMessage` is false, out-of-scope character scripts, non-matching placements (`"user_input" | "ai_output"`), or empty/invalid regexes; sanitizes flags to unique `"dgimsuvy"` chars and applies `applyRegexScriptReplacement(output, re, replaceString, stringArray(trimStrings))`.
- `applyRuntimeRegexScripts(storage, placement, input, options?)`: loads scripts and calls `applyRuntimeRegexScriptSnapshot`.

### 7. `context.ts`

- `requireRecord(value, label)`: returns record or throws `"${label} was not found"`.
- `resolveGenerationConnection(storage, chat, input, { random } = {})`: checks `input.connectionId` (`"random"` -> random enabled `useForRandom` connection or throws `"No connections are marked for the random pool"`; else `loadConnectionRow` required as `"Connection"`), then `chat.connectionId` (`"random"` or `loadConnectionRow` required as `"Chat connection"`), else enabled default (`isDefault || default`) or first enabled connection required as `"API connection"`.
- `loadChatMessages(storage, chatId, options?)` & `loadChatMessage(storage, messageId)`: attaches standard `GENERATION_MESSAGE_FIELDS` and `GENERATION_MESSAGE_EXTRA_FIELDS` projection merged with caller options.
- `llmParameters(connection, input, chat?, promptPresetParameters?)`: builds `generationParameterSources`, calls `mergeStoredGenerationParameters(...) ?? {}`, and applies `withFanficCommentReplyBudget(merged, chat)` when `!input.generationProfileMode`.

### 8. `generation-replay.ts`

- Export `GenerationReplay`, `GenerationReplayInput`.
- `applyCachedContextInjectionsToRegenerateInput(input, contextInjections)`: no-op if `input.agentInjectionOverrides` non-empty; extracts non-empty `{ agentType, agentName?, text }` objects excluding `"narrative-craft"`, `"prose-guardian"`, `"director"`, `"secret-plot-driver"`, assigns `input.agentInjectionOverrides`, returns boolean.
- `buildGenerationReplay(input)` & `normalizeGenerationReplay(value)`: preserves valid `generationGuide` + `generationGuideSource` (in `GENERATION_GUIDE_SOURCES`), and when `impersonate === true` preserves `impersonate: true`, `userMessage`, `impersonatePresetId`, `impersonateConnectionId`, `impersonateBlockAgents`, `impersonatePromptTemplate`; returns `null` if empty.
- `applyGenerationReplayToRegenerateInput(input, replay)`: restores impersonate flags/fields (converting explicit `generationGuide` into stripped `userMessage` and clearing `generationGuide`/`generationGuideSource` when impersonating) or restores `generationGuide` + `generationGuideSource` (default `"guide"`) when not impersonating; returns whether anything changed.

### 9. `start-generation-input.ts`

- Export `AgentInjectionOverride`, `StartGenerationInput`, `normalizeStartGenerationInput(input)`: Zod `.passthrough()` schema validating `chatId: string`, nullable/prefaulted optional fields (`parameters: {}`, `mentionedCharacterNames: []`, `attachments: []`, `agentInjectionOverrides: []`, `userStatus: "active"`, `userActivity: ""`, `streaming: true`, `trimIncompleteModelOutput: false`, `debugMode: false`, `hideAutomatedSummarySourceMessages: false`, `impersonate: false`, `impersonateBlockAgents: false`, `generationGuideSource: null`), throwing `"Invalid generation request: <path>: <message>; ..."` on failure.

### 10. `context-window.ts`

- Export `ContextFitOptions`, `ContextFitDecision`, `ContextWindowFit`, `ContextWindowOverflowError` (`"Generation context exceeds the selected model window; reduce required prompt sections or choose a larger-context model."`), `effectiveMaxContext(connection, parameters)`, `estimateLlmMessageTokens(message)`, `fitLlmRequestToContextWindow(messages, parameters, connection?, options?)`.
- `effectiveMaxContext`: minimum positive limit across `connection.maxContext`, `MODEL_LISTS` lookup by `(provider, model)`, and (`parameters.useMaxContext` ? knownModelContext : `parameters.maxContext`).
- `estimateLlmMessageTokens`: `max(1, ceil(content.length / 4) + (images.length * 512) + toolCallTokens + 8)`.
- `fitLlmRequestToContextWindow`:
  - Returns `{ messages, parameters, decision: null }` if `maxContext <= 0` or total + `requestedMaxTokens` (default 4096) + `256` safety + tool def tokens <= `maxContext`.
  - Expands `contextSegments` into individual messages with `PackingOrigin`, groups tool call+tool result roundtrips and user+assistant history pairs atomically.
  - Required groups: non-optional kinds (`summary|canonical_memory|story_projection|memory|memory_recall|lorebook|history|injection|optional` are optional), the newest 2 non-tool history groups, and the last tool roundtrip if no later non-tool history follows. Throws `ContextWindowOverflowError` if required groups exceed `inputBudgetTokens = maxContext - 256 - toolTokens - outputFloor(maxContext, requestedMaxTokens)` (`min(requested, max(256, floor(maxContext * 0.08)))`).
  - Packs remaining optional groups sorted by descending priority (`summary/canonical_memory: 700, memory/memory_recall: 650, lorebook: 600, history: 500, story_projection: 450, injection/optional: 300, default: 1000`), tie-broken by descending original index, within `packingBudgetTokens = min(inputBudgetTokens, max(usedTokens, max(0, maxContext - 256 - toolTokens - requestedMaxTokens)))`.
  - Single-message truncatable optional groups (all optional kinds except `"history"`) may truncate on paragraph boundaries (`\n\s*\n`, at least 2 paragraphs, retained >= `128` chars and shorter than original).
  - Rebuilds `contextSegments` containers (recomputing `content` and `images`), shrinks `parameters.maxTokens` if needed while verifying `availableOutputTokens >= minimumOutputTokens`.

### 11. `world-state-agent-result.ts`

- Export `WorldStateAgentPatch`, `WorldStateAgentPatchOptions`, `worldStatePatchFromAgentData(data, options = {})`.
- Extracts structured fields (`date, time, location, weather, temperature`) from top-level or nested `worldState | world_state | state` (coercing strings/numbers, empty -> `null`).
- When `allowFreeform !== false`: falls back to string / `{ text | summary | value | content | result }`, tries embedded JSON `{...}`, else parses freeform `-` / `–` / `—` parts (stripping markdown fences and `world-state:` / `game-state-update:` headers, classifying temperature, weather, time, date, and location).
- Stabilizes explicit fields (`date`, `time`, `temperature`) against `options.sourceText` (exact weekday/month/numeric/`Day N`, clock/hour/named time, unit/degree temperature) and preserves `options.previousWorldState` for unmentioned stable fields and blank/null fields.

### 12. `sprite-expression-validation.ts`

- Export `SpriteDisplayMode`, `AvailableSpriteCharacter`, `SpriteExpressionEntry`, `SpriteExpressionCompletionOptions`, `ExpressionValidationResult`, `normalizeSpriteDisplayModes`, `buildAvailableSpriteCharacter`, `completeRequiredSpriteExpressionEntries`.
- `normalizeSpriteDisplayModes`: normalizes `"fullBody"` / `"full_body"` -> `"full-body"`, preserves order of `"expressions"` and `"full-body"`, defaults `["expressions", "full-body"]`.
- `buildAvailableSpriteCharacter`: deduplicates expressions case-insensitively (`null` if empty) and computes `expressionChoices` collapsing multi-variant `prefix_*` groups into `prefix`.
- `completeRequiredSpriteExpressionEntries`: validates each entry (resolving character by exact ID -> case-insensitive ID -> normalized alias ignoring leading `il|la|le|the` -> containment `>= 3` chars; resolving expression by multi-prefix random pick -> exact -> normalized -> containment `>= 3` chars; recording exact warning messages), then fills any missing `requiredCharacterIds` by inferring expression from character-scoped / first-person-persona-scoped source text (blush/angry/sad/happy/surprised/scared/disgusted/thinking -> neutral/default/normal/calm/idle -> first expression) with `transition: "crossfade"` and warning message.

### 13. `active-lorebook-scanner.ts`

- Export types: `LorebookActivationCharacterContext`, `LorebookActivationPersonaContext`, `BudgetSkippedLorebookEntry`, `LorebookSemanticScanStatus`, `ActiveLorebookIncludedPositions`, `ActiveLorebookScannerInput`, `ActiveLorebookScannerResult`.
- Export `lorebookAppliesToContext(lorebook, chat, characters, persona)` -> delegates to `lorebookAppliesToActiveScopeContext`.
- Export `loadLorebookEntriesForActivationBatch(storage, lorebooks)`: batch-loads via `storage.listLorebookEntriesByLorebookIds` (or per-book fallback), filters out disabled/empty entries and entries inside disabled folders (walking `parentFolderId` with cycle guard), inherits lorebook `scanDepth` and `excludeFromVectorization`.
- Export `lorebookActivatedEntryForEvent(entry)`: `{ id, lorebookId, name, content, tag: matchedKeys.join(", "), matchedKeys, order, constant }`.
- Export `scanActiveLorebooks(input)`:
  - Resolves scoped lorebooks (`resolveActiveLorebookScopeReason`), uses LRU WeakMap batch cache (cap 8 per `StorageGateway`) keyed by deterministic FNV-1a JSON hash of `(lorebooks, rows, folders)`.
  - Applies chat `metadata.entryStateOverrides` (ephemeral counts & enabled), `includedPositions` filtering (`position <= 0`: `worldInfoBefore`, `position === 1`: `worldInfoAfter`, else `depth !== false`), semantic embedding resolution (handling `not_applicable`, `missing_embedding_source`, `unavailable` on ambiguous connection/model or empty vector, `empty_query`, `ready`, `failed`).
  - Runs iterative recursive scan (`scanForActivatedEntriesWithTrace`, up to `maxRecursionDepth` capped `[1, 10]` default 3 when any book has `recursiveScanning`) with transactional `contentResolver` variable snapshot/rollback during budget selection (prioritizing constant -> `matchedLatestUserMessage` -> `injectionOrder`, checking both per-lorebook and chat token budgets + `LIMITS.MAX_LOREBOOK_ENTRIES`).
  - Calls `processActivatedEntries`, computes `nextTimingStates` (`updateTimingStatesForScan`) and `nextEntryStateOverrides` (decrementing non-sticky ephemeral entries), returning serialized maps only when changed (`null` otherwise).

### 14. `active-lorebooks.ts`

- Export `ActiveLorebookScanResult`, `scanActiveLorebookEntries(storage, chatId, options = {})`: loads chat, messages (slicing before last visible assistant/narrator message), characters (`loadCharacters`), persona (`loadPersona`), calls `scanActiveLorebooks` with triggers `[...(includeTestScanTrigger ? ["test_scan"] : []), mode || "roleplay", "chat"]` and `embeddingSource: null`, maps `processedLore.includedEntries` via `lorebookActivatedEntryForEvent`, computes `totalTokens = ceil(sum(content.length) / 4)`.

### 15. `prompt-preview.ts`

- Export `PromptPreviewInput`, `PromptPreviewResult`, `previewGenerationPrompt(storage, input, visuals?)`:
  - Loads chat, connection, messages (limit `clamp(historyLimit + 20, 40, 340)` where `historyLimit = clamp(contextMessageLimit || 300, 1, 9999)`), slices before `beforeMessageId` if found.
  - When `input.choices` provided, resolves `choicesPromptPresetId` across `buildGenerationPromptPresetCandidates` (+ default prompt for non-conversation) verifying existence via `promptFull`/`get`/`list`, and overlays `metadata.presetChoices`.
  - Calls `assembleGenerationPrompt`, `llmParameters`, `providerVisibleLlmParameters(..., { stream: true })`, `generationInfoFromVisibleParameters`, appends preview draft (`displayName: "Current Draft"`) and attachment summary (`displayName: "Attachments"`) messages, calls `buildPromptBudgetEstimate`, returns `source: "live_preview"`, `exact: false`, `agentNote: "No saved model request was available, so this is a live best-effort preview assembled without sending."`.

### 16. `prompt-reviewer.ts`

- Export `PromptReviewInput`, `PromptReviewEvent`, `reviewPromptPreset({ storage, llm }, input, signal?)`:
  - Checks `signal?.aborted` (throws `DOMException("The operation was aborted.", "AbortError")`), loads preset (throws `"Prompt preset not found."`), assembles enabled sections ordered by `preset.sectionOrder` then `sortOrder ?? order ?? injectionOrder` with optional `[Preset Variables]` block and group labels.
  - Calls `llm.stream` (stripping inline thinking with `createInlineThinkingStreamParser`, yielding `{ type: "token" }` and `{ type: "error" }`) or `llm.complete` (`temperature: 0.7, maxTokens: 8192, responseFormat: "json_object"`).
  - Normalizes output via `extractLeadingThinkingBlocks` + pretty-printed JSON if valid JSON object; yields `{ type: "error", data: "Prompt Reviewer returned an empty review. Try again or use a different model/provider." }` if empty, else yields `{ type: "token" }` (non-streaming) and `{ type: "done", data: output }`.
