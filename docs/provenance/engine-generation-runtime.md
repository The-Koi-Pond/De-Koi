# Engine Generation Runtime Clean-Room Specification (`#1580`)

This specification defines the exact behavioral, parameter-mapping, tool-execution, maker, connected-command, and agent-runner contracts for the 6 larger non-Tier-C runtime modules under `src/engine/generation/` (Tier B batch `TB-5c`). Tier C files (`prompt-assembly.ts`, `start-generation.ts`) are strictly out of scope and untouched.

## Scope (6 files)

### Group A — Route Utils, Makers, Tools Runtime & Provider Visible Parameters (4 files)

1. `src/engine/generation/generate-route-utils.ts`
2. `src/engine/generation/makers.ts`
3. `src/engine/generation/tools-runtime.ts`
4. `src/engine/generation/provider-visible-parameters.ts`

### Group B — Connected Commands & Agent Runner (2 files)

5. `src/engine/generation/connected-commands.ts`
6. `src/engine/generation/agent-runner.ts`

## Global Constraints

- Strict `knip` hygiene: export ONLY the exact symbols documented below.
- Must pass ALL existing tests under `src/engine/generation/` (126+ test files, 1,497+ tests) plus `src/engine/generation/provenance-tb5c.golden.spec.ts`, `tests/unit/prompt-snapshots/prompt-snapshots.spec.ts`, `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic`, `pnpm check:unused`, `pnpm format:check`, and `pnpm build`.

---

## Detailed File Specifications

### 1. `src/engine/generation/generate-route-utils.ts`

- Re-export `type PromptAttachment` and `getAttachmentFilename` from `../shared/attachments/image-attachments`.
- Export `type StoredGenerationParameters = Partial<GenerationParameters>`, `type SimplePromptMessage = { role: "system" | "user" | "assistant"; content: string; images?: string[] }`, `RAW_PARAMETER_ALIASES`.
- Tracker anchor helpers:
  - `shouldPreferLatestVisibleTrackerState({ attachments, impersonate, regenerateMessageId, userMessage })`: true if `impersonate === true`, `!!regenerateMessageId`, or neither trimmed `userMessage` nor non-empty `attachments`.
  - `resolveVisibleTrackerStateAnchor(messages)`: last assistant message with non-empty string `id`, non-negative integer `activeSwipeIndex` (default 0).
  - `resolveRegenerationTrackerStateAnchor(messages, regenerateMessageId)`: slices before `regenerateMessageId` when found, else whole list, then calls `resolveVisibleTrackerStateAnchor`.
  - `resolveRegenerationTrackerStateFallbackMessageIds(messages, regenerateMessageId)`: returns `null` if `!regenerateMessageId`, else deduplicated list starting with `{ messageId: "", swipeIndex: 0 }` plus every assistant message before `regenerateMessageId` (using `activeSwipeIndex ?? swipeIndex`, default 0).
- Attachments & user-regeneration helpers:
  - `promptAttachmentsFromExtra(extra)`: returns plain-record entries of `parseRecord(extra).attachments` or `undefined`.
  - `extractImageAttachmentDataUrls(attachments)`: `type.startsWith("image/")`, non-empty `data`, estimated byte size `<= 6 * 1024 * 1024`.
  - `appendReadableAttachmentsToContent(content, attachments)`: decodes `text/*`, JSON/XML/YAML, or extensions `{ csv, json, jsonl, log, markdown, md, txt, xml, yaml, yml }` data URLs (base64 or URI-encoded), redacts inline `data:image/...;base64,...` to `[redacted inline image data URL; <N> bytes]`, truncates at `60_000` chars (`\n\n[Attachment truncated after 60000 characters.]`), wraps in `<attached_file name="..." type="...">...</attached_file>` (XML-escaped attrs).
  - `buildUserMessageRegenerationInstruction(message)`, `buildUserMessageRegenerationPromptFromSource(source)`, `buildUserMessageRegenerationSourceMessage(message, images?)`.
- Parameter parsing & layering:
  - `mergeStoredGenerationParameters(...sources)`: parses each object/JSON-string with `patchSchema(generationParametersSchema).safeParse(...)` (salvaging valid scalar fields, enums, `assistantPrefill`, `normalizeCustomThinkingTags(customThinkingTags)`, `customParameters`, `custom_params`, booleans, `stopSequences` on partial schema failure), deeply merges `customParameters` and `custom_params`, returns `null` if empty.
  - `recommendedGenerationProfileForRequest(connection, input, chat?)`: resolves mode (`structured | agent` else chat mode in `conversation | roleplay | visual_novel`, fallback `conversation`), calls `resolveRecommendedGenerationProfile(...)`.
  - `inheritedGenerationParameters(connection, input, chat?, promptPresetParameters?)`: merges `inheritedGenerationParameterLayers(...)`, then deletes any `profile.suppressedParameters` from top-level AND from `customParameters`/`custom_params` using `RAW_PARAMETER_ALIASES`.
  - `generationParameterSources(connection, input, chat?, promptPresetParameters?)`: `[inheritedGenerationParameters(...), parseRecord(chat?.metadata).chatParameters, input?.parameters]`.
- `preserveTrackerCharacterUiFields(nextCharacters, previousCharacters)`: matches by `characterId` (case-insensitive) or unique `name` fallback for `manual-*` / name-equal IDs; preserves `avatarPath`, finite `portraitFocusX`, `portraitFocusY`, `portraitZoom` when missing on next character.

### 2. `src/engine/generation/makers.ts`

- Export types: `MakerEvent`, `MakerCapabilities`, `CharacterOrPersonaMakerInput`, `LorebookMakerInput`.
- Export async generators: `generateCharacterMaker`, `generatePersonaMaker`, `generateLorebookMaker`:
  - `assertReady`: checks `signal?.aborted` (`AbortError`), non-empty prompt (`userFacingError("Describe what to make first.")`), non-empty connectionId (`userFacingError("Pick a connection to generate with first.")`).
  - Uses `temperature: 1`, `responseFormat: "json_object"`, `maxTokens: 8192` (character), `4096` (persona), `16384` (lorebook).
  - Supports both non-streaming (`llm.complete`) and streaming (`llm.stream` filtered through `createInlineThinkingStreamParser`, preserving provider error `code` on thrown `Error`).
  - Character maker supports `referenceTags`, `nameHint`, `preserveNameSpelling`, `declensionHint`.
  - Lorebook maker clamps `entryCount` `[1, 200]` (default 10), batches in sizes of `15` emitting `batch_start`/`batch_done`/`batch_warning`, retries once per batch if parsed entries empty (buffering first-attempt tokens and flushing only if valid), optionally saves entries via `storage.createLorebookEntries(lorebookId, ...)` emitting `saved`, and finishes with `done` containing JSON `{ lorebook_name, lorebook_description, category, entries }`.

### 3. `src/engine/generation/tools-runtime.ts`

- Export constants: `LOREBOOK_WRITE_TOOL_NAME = "save_lorebook_entry"`, `CHARACTER_WEB_RESEARCH_REQUEST_TOOL_NAME = "request_character_web_research"`, `CHARACTER_WEB_SEARCH_TOOL_NAME = "search_character_web"`, `CHARACTER_WEB_READ_TOOL_NAME = "read_character_web_page"`, `BUILT_IN_TOOL_MAP`, `AGENT_ONLY_TOOL_NAMES`.
- Export types: `ToolRuntimeInput`, `CustomToolRecord`, `CharacterWebResearchGrant`, `BuildMainToolDefinitionsArgs`, `MainToolDefinitions`, `ExecuteMainToolCallArgs`.
- Export functions:
  - `normalizeToolCall(value)`, `loadCustomTools(storage)`, `customToolDefinition(tool)`, `builtInToolDefinition(name)`, `stringifyToolResult(value)`.
  - `executeBuiltInTool(deps, input, agent, call)`: implements `roll_dice` (`1..100` dice, `2..1000` sides, optional `+/-mod`), `update_game_state` (serialized per-chat queue, caps `agentGameStateUpdates` at 100, updates `gameState.location`/`time`), `set_expression`, `trigger_event` (caps `agentEvents` at 100), `search_lorebook` (scores activated + scoped stored entries, returns top 8), `save_lorebook_entry` (checks `lorebookWriteEnabled` + `writableLorebookId`/`targetLorebookId`/`writableLorebookIds`, byte caps 64KB content / 4KB description / 160 name / 24 keys, modes `create | replace | append` with paragraph deduplication), `read_chat_summary`, `append_chat_summary` (uses `appendChatSummaryEntryToMetadata`, optionally hides last 60 visible messages via `patchChatMessageExtra`), `read_chat_variable`, `write_chat_variable`.
  - `customToolExecutor(integrations, call, tool?)`.
  - `buildMainToolDefinitions(args)`: mode-neutral gating via `metadata.enableTools`, `toolSelectionMode`, `activeToolIds`, excludes `AGENT_ONLY_TOOL_NAMES`, built-ins win over colliding custom tool names; appends character web research tools (`search` + `read` when valid non-expired grant exists, else `request`) when `metadata.characterWebAccessEnabled === true`, returning `null` if no tools survive.
  - `executeMainToolCall(args)`: strictly enforces `allowedToolNames` allowlist (returning `character_web_grant_expired` / `character_web_consent_required` for disallowed web actions), dispatches built-ins, `request_character_web_research`, `search_character_web` (clamps `maxResults` `[1, 8]` default 5), `read_character_web_page`, and custom tools.

### 4. `src/engine/generation/provider-visible-parameters.ts`

- Export `providerVisibleLlmParameters(connection, parameters, options = {})`, `reasoningEffortSentAs(connection, effort)`, `generationInfoFromVisibleParameters(connection, parameters)`.
- Mirrors Rust provider payload construction exactly across:
  - `anthropic`: `max_tokens` (capped by `maxTokensOverride`), adaptive thinking (`claude-fable-5`, `claude-mythos-5`, `claude-opus-4.6+`, `claude-sonnet-4.6+`; adaptive-only `opus 4.7+`, `fable-5`, `mythos-5`), manual thinking budgets (`low: 1024, medium: 8192, high/max: 24576`, added to `max_tokens`), sampling restrictions (no `temperature`/`top_k` when restricted or thinking; `top_p` in `[0.95, 1]` when thinking and not sampling-restricted), `service_tier` (`auto | standard_only`), `stop_sequences`, custom params.
  - `google | google_vertex | google_ai_plan`: `generationConfig` (`maxOutputTokens`, Gemini 3 omits `temperature/topP/topK/candidateCount`, Gemini 3 `thinkingConfig.thinkingLevel`, Gemini 2.5 `thinkingConfig.thinkingBudget` capped to leave visible reserve, custom params partitioned between `generationConfig` and top-level).
  - `cohere`: `max_tokens`, `p`, `k`, penalties, `seed`, `stop_sequences`, `response_format` & `safety_mode` (omitted when `hasTools`), `tool_choice` (`REQUIRED | NONE`) & `strict_tools` (only when `hasTools`), `priority` (`0..999`), `thinking` (`command-a-reasoning`/`command-a-plus`), custom param filters.
  - `openai | openai_chatgpt` Responses (`gpt-5*`, `o1*`, `o3*`, `o4*`, `computer-use`, `codex`, or `openai_chatgpt`): `max_output_tokens`, `reasoning: { effort, summary: "auto" }`, sampling stripped when `openai_chatgpt` or reasoning active, `service_tier`, `text: { format, verbosity }`, custom param filters.
  - OpenAI-compatible (`openai`, `openrouter`, `xai`, `mistral`, `nanogpt`, `custom`): provider-specific `top_k` rules, `seed` vs Mistral `random_seed`, `xai` Grok 4.3/4.20-multi-agent reasoning & penalty/stop/logprobs filtering, `openrouter` reasoning/provider/cache_control/service_tier/verbosity/parallel_tool_calls, `nanogpt` extended sampling & caching/logit_bias/token_bans/GLM `top_k` filter, `mistral` adjustable reasoning & safe_prompt/prompt_cache_key/prompt_mode/prediction, `custom` Gemini effort cap & JSON-mode `reasoning_effort: "none"`.
  - `claude_subscription`: allows only `reasoningEffort/reasoning_effort`, `showThoughts/show_thoughts`, `maxContext`, `useMaxContext`, upgrading `none|minimal` -> `"low"`.
- `reasoningEffortSentAs`: maps `"max"` -> `"maximum"`, returns `null` if no effort sent.
- `generationInfoFromVisibleParameters`: extracts normalized `GenerationPromptSnapshotInfo` from visible payload across top-level, `generationConfig`, `thinking`, `output_config`, `reasoning`, `text`, `thinkingConfig`.

### 5. `src/engine/generation/connected-commands.ts`

- Export `ConnectedCommandResult`, `pruneConnectedConversationNotes(notes, chatId, budgetChars = 4000)`, `consumePendingConnectedInfluences(storage, chat)`, `regenerateSelfieAttachment(args)`, `spotifyCommandAvailable(chat, integrations)`, `persistConnectedCommandTags(storage, chat, content, integrations?, llm?, llmConnectionId?, imagePromptSettings?, visuals?, options?)`.
- Parses hidden commands (`parseCharacterCommands` + roleplay-only `parseDirectMessageCommands` with placeholder isolation & unresolved-character fallback to visible text), handles implicit selfie recovery (`pendingSelfieIntent` + claim/handover regex unless declined) and `textsFirstPhoto` (`"send"` | `"withhold"`).
- Executes every command type (`react`, `spotify`, `scene` via `startRoleplayScene`, `note`/`influence` with `connectedNoteStorageChatId` & budget pruning, `memory` with chat + character extension dedupe, `create_persona`/`update_persona`/`create_character`/`update_character`/`create_lorebook`/`update_lorebook`/`create_preset`/`create_chat`, `cross_post`, `navigate`, `fetch` into `metadata.mariContext`, `dm` reusing/creating roleplay DM thread, `schedule_update` patching current block + sibling chats + character extensions, `selfie` with character-specific connection resolution, look/outfit/headwear/avoid tags, optional LLM prompt builder, `compileImagePrompt`, reference image selection, gallery storage & `regenerateSelfieAttachment`).
- Suppresses assistant message if a command requested suppression OR if stripping hidden commands left empty visible output and no attachments.

### 6. `src/engine/generation/agent-runner.ts`

- Export `GenerationAgentRuntimeInput`, `GenerationAgentRuntime`, `AgentConnectionWarning`, `AgentDeps`, `FocusedRoleplayQualityAuditInput`, `runFocusedRoleplayQualityAudit`, `createGenerationAgentRuntime`.
- Resolves enabled agents (filtering by chat mode, `activeAgentIds`, explicit `agentTypes`, ignoring legacy `spotify` agent, auto-enabling `music-dj` in roleplay when music enabled, suppressing `echo-chamber` on regeneration & tracker agents in `manualTrackers` mode, hydrating built-in defaults & fallbacks, checking lorebook-keeper target, custom-agent keyword activation, automatic run intervals, static HTML injection agents, connection overrides & `defaultForAgents` warnings + dangling connection skip results, per-connection `maxParallelJobs`, and agent tool contexts).
  - **Automatic run interval contract:** Bypassed when explicit `input.agentTypes` is non-empty. Applies only to:
    - Built-in assistant-cadence agents (`illustrator`, `card-evolution-auditor`): `messageRole = "assistant"`, `includePendingMessage = true`, max `100`, default from `BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS[type] ?? 5`, overridable via `settings.runInterval` and `chatMeta.agentRunIntervalOverrides`.
    - Built-in user-cadence agents (`chat-summary`): `messageRole = "user"`, `includePendingMessage = false`, max `200`, default from `BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS[type] ?? 5`, overridable via `settings.runInterval` and `chatMeta.agentRunIntervalOverrides`.
    - Non-built-in (custom) agents: `messageRole = "user"`, `includePendingMessage = false`, max `200`, default `1`, overridable via `settings.runInterval` and `chatMeta.agentRunIntervalOverrides`.
    - Other built-in agents (including `lorebook-keeper`) have no automatic interval gate.
    - When `runInterval > 1`, find the most recent successful run in `agent-runs` for `(chatId, agentType/agentId)` whose `messageId` appears in `cadenceMessages` (for `illustrator`, only runs with empty or `"image_prompt"` `resultType`, `!parseError`, `shouldGenerate === true`, and non-empty `prompt` count). **If no anchor run exists, or it has no `messageId`, or `regenerateMessageId === anchorMessageId`, or `anchorMessageId` is not found in `cadenceMessages`, allow the run (`true`)** — the first run always executes! Otherwise count visible (`!hiddenFromAi`) messages strictly after `anchorMessageId` with `role === messageRole` and allow iff `count + (includePendingMessage ? 1 : 0) >= runInterval`.
- Builds `AgentContext` (merging persisted `agent-memory`, `_personaId`, manual illustrator guidance, `_musicDjConstraints`, `_existingLorebookEntries`, `_availableSprites`, `_illustratorReferenceImages`, `_currentBackground`/`_backgroundGenerationEnabled`).
- Supports `postReplyRecovery` (skips pre-gen, knowledge agents, and `music-dj`/`echo-chamber`/`cyoa`; feeds stored `preGenInjections` to `postGenerate`), `agentInjectionOverrides` (skips pre-gen runs, emits cached results), and `runFocusedRoleplayQualityAudit` (runs `editor` with `ROLEPLAY_QUALITY_EDITOR_PROMPT` + escaped JSON policy, `temperature: 0, maxTokens: 1200, reasoningEffort: "low"`).
