# Engine Contracts: Zod Schemas — Behavior Specification

Status: active (2026-12-29). Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580, batch TA-2).

This spec covers the 12 legacy schema modules under `src/engine/contracts/schemas/`.

## Rules for the builder

Build strictly from this spec and team-owned neighbors (`src/engine/contracts/schemas/patch-schema.ts`, `src/engine/contracts/customization-limits.ts`, `src/engine/contracts/text-bytes.ts`, `src/engine/contracts/constants/agent-activation.ts`, `src/engine/contracts/constants/chat-modes.ts`). Do **not** open, search, or inspect the git history of the deleted legacy files:

- `src/engine/contracts/schemas/agent.schema.ts`
- `src/engine/contracts/schemas/app-settings.schema.ts`
- `src/engine/contracts/schemas/character.schema.ts`
- `src/engine/contracts/schemas/chat-preset.schema.ts`
- `src/engine/contracts/schemas/chat.schema.ts`
- `src/engine/contracts/schemas/connection.schema.ts`
- `src/engine/contracts/schemas/custom-tool.schema.ts`
- `src/engine/contracts/schemas/extension.schema.ts`
- `src/engine/contracts/schemas/lorebook.schema.ts`
- `src/engine/contracts/schemas/prompt.schema.ts`
- `src/engine/contracts/schemas/regex.schema.ts`
- `src/engine/contracts/schemas/theme.schema.ts`

Note on Zod v4: use `.prefault(...)` (not `.default(...)`) on array/object/nested-object fields where input may omit the field and still parse/apply inner defaults.

---

## 1. `app-settings.schema.ts`

Exports:

- `appSettingsUpdateSchema`: `z.object({ value: z.unknown().optional() })`
- `appSettingsResponseSchema`: `z.object({ value: z.unknown().nullable().default(null) }).passthrough()`
- Types: `AppSettingsUpdateInput = z.infer<typeof appSettingsUpdateSchema>`, `AppSettingsResponse = z.infer<typeof appSettingsResponseSchema>`.

## 2. `theme.schema.ts`

Re-exports `MAX_THEME_CSS_BYTES` from `../customization-limits`; uses `utf8ByteLength` from `../text-bytes`.

- `themeCssSchema`: `z.string().refine(css => utf8ByteLength(css) <= MAX_THEME_CSS_BYTES, { message: "Theme CSS must be 256 KiB or smaller" })`.
- `createThemeSchema`: `{ name: string(1..200), css: themeCssSchema default "", installedAt?: datetime }`.
- `updateThemeSchema`: `{ name?: string(1..200), css?: themeCssSchema, isActive?: boolean, active?: boolean }` refined with `Object.keys(value).length > 0` (`"Must update at least one field"`).
- `setActiveThemeSchema`: `{ id: string | null }`.
- Types: `CreateThemeInput`, `UpdateThemeInput`, `SetActiveThemeInput` (all `z.infer`).

## 3. `custom-tool.schema.ts`

Uses `patchSchema` from `./patch-schema`.

- `createCustomToolSchema`:
  - `name`: string(1..100) matching `/^[a-z][a-z0-9_]*$/` (`"Tool name must be lowercase snake_case"`)
  - `description`: string(1..500)
  - `parametersSchema`: `z.record(z.string(), z.unknown()).prefault({})`
  - `executionType`: enum `["webhook", "static"]` default `"static"`
  - `webhookUrl`: `z.string().url().nullable().default(null)`
  - `staticResult`: `z.string().nullable().default(null)`
  - `enabled`: boolean default `true`
- `updateCustomToolSchema = patchSchema(createCustomToolSchema)`.
- Types: `CreateCustomToolInput`, `UpdateCustomToolInput` (`z.infer`).

## 4. `regex.schema.ts`

Uses `patchSchema` from `./patch-schema`.

- `createRegexScriptSchema`:
  - `characterId`: nullable string default `null`
  - `targetCharacterIds`: string[] prefault `[]`
  - `name`: string(1..200)
  - `enabled`: boolean default `true`
  - `findRegex`: string min 1
  - `replaceString`: string default `""`
  - `trimStrings`: string[] prefault `[]`
  - `placement`: array of `"ai_output" | "user_input"` min 1
  - `flags`: string default `"gi"`
  - `promptOnly`: boolean default `false`
  - `applyMode`: optional enum `["prompt", "display", "both"]`
  - `order`: int default `0`
  - `minDepth`: nullable int default `null`
  - `maxDepth`: nullable int default `null`
- `updateRegexScriptSchema = patchSchema(createRegexScriptSchema).extend({ sortOrder: z.number().int().optional() })`.
- `reorderRegexScriptsSchema`: `{ scriptIds: z.array(z.string().min(1)) }`.
- Types: `CreateRegexScriptInput`, `UpdateRegexScriptInput`, `ReorderRegexScriptsInput` (`z.infer`).

## 5. `chat.schema.ts`

Uses `defaultBackgroundAgentIdsForNewChat` from `../constants/chat-modes`.

- `chatModeSchema`: preprocesses `"visual_novel"` → `"roleplay"`, validates enum `["conversation", "roleplay", "fanfic", "trance"]`.
- `createChatSchema`: `{ name: string(1..200), mode: chatModeSchema, characterIds: string[] prefault [], groupId: nullable string default null, personaId: nullable string default null, promptPresetId: nullable string default null, connectionId: nullable string default null }`, transformed so if `defaultBackgroundAgentIdsForNewChat(chat.mode)` is non-empty it attaches `metadata: { activeAgentIds, enableAgents: true }`, otherwise returns `chat` untouched (no `metadata` key).
- `createMessageSchema`: `{ chatId: string, role: enum ["user", "assistant", "system", "narrator"], characterId: nullable string default null, content: string, extra?: record<string, unknown>, activeSwipeIndex?: non-negative int, swipes?: array of z.object({ content: z.string() }).passthrough() }`. Super-refine: `effectiveSwipeCount = swipes?.length ? swipes.length : 1`; if `activeSwipeIndex !== undefined && activeSwipeIndex >= effectiveSwipeCount`, add custom issue at `["activeSwipeIndex"]` (`"activeSwipeIndex must resolve to an existing swipe"`).
- `summariesPatchSchema`: `{ daySummaries?: record<string, { summary: string, keyDetails: string[] }>, weekSummaries?: record<string, { summary: string, keyDetails: string[] }> }`.
- `markAutonomousUnreadSchema`: `{ characterId: string(min 1).nullable().optional().default(null), count: positive int max 100 optional default 1 }`.
- Types: `CreateChatInput` (`z.infer`), `CreateMessageInput` (`z.input`), `SummariesPatchInput` (`z.infer`), `MarkAutonomousUnreadInput` (`z.infer`).

## 6. `chat-preset.schema.ts`

Imports `chatModeSchema` from `./chat.schema.js`.

- `chatPresetSettingsSchema`: strict object `{ connectionId?: nullable string, promptPresetId?: nullable string, metadata?: record<string, unknown> }`.
- `createChatPresetSchema`: `{ name: string(1..120), mode: chatModeSchema, settings: chatPresetSettingsSchema.prefault({}) }`.
- `updateChatPresetSchema`: strict object `{ name?: string(1..120), settings?: chatPresetSettingsSchema }`.
- Types: `CreateChatPresetInput`, `UpdateChatPresetInput`, `ChatPresetSettingsInput` (`z.infer`).

## 7. `agent.schema.ts`

Uses `patchSchema` from `./patch-schema` and activation helpers from `../constants/agent-activation`.

- `agentPhaseSchema`: `"pre_generation" | "parallel" | "post_processing"`.
- `agentResultTypeSchema`: all 20 result types (`game_state_update`, `text_rewrite`, `sprite_change`, `echo_message`, `quest_update`, `image_prompt`, `context_injection`, `continuity_check`, `director_event`, `lorebook_update`, `character_card_update`, `prompt_review`, `background_change`, `character_tracker_update`, `persona_stats_update`, `custom_tracker_update`, `chat_summary`, `music_control`, `cyoa_choices`, `secret_plot`).
- `settings` schema: object with optional `activationKeywords` (preprocessed via `normalizeCustomAgentActivationKeywords`, array of trimmed min-1 strings max 100) and optional `activationScanDepth` (preprocessed via `normalizeCustomAgentActivationScanDepth`, int `1..MAX_CUSTOM_AGENT_ACTIVATION_SCAN_DEPTH`), `.catchall(z.unknown())`.
- `createAgentConfigSchema`: `{ type: string(min 1), name: string(1..200), description: string default "", credit: string default "", imagePath: nullable string default null, phase: agentPhaseSchema, enabled: boolean default true, connectionId: nullable string default null, resultType?: agentResultTypeSchema, promptTemplate: string default "", settings: settingsSchema.prefault({}) }`.
- `updateAgentConfigSchema = patchSchema(createAgentConfigSchema)`.
- Types: `CreateAgentConfigInput`, `UpdateAgentConfigInput` (`z.infer`).

## 8. `connection.schema.ts`

Uses `patchSchema` from `./patch-schema`.

- `apiProviderSchema`: all 14 `APIProvider` literals (`openai`, `openai_chatgpt`, `anthropic`, `claude_subscription`, `google`, `google_ai_plan`, `google_vertex`, `mistral`, `cohere`, `openrouter`, `nanogpt`, `xai`, `custom`, `image_generation`).
- `createConnectionSchema`:
  - `name`: string(1..200), `provider`: `apiProviderSchema`
  - `baseUrl`: url or `""` default `""`, `apiKey`: string default `""`, `model`: string default `""`, `maxContext`: int min 1 default `128000`
  - booleans defaulting `false`: `isDefault`, `useForRandom`, `defaultForAgents`, `enableCaching`, `claudeFastMode`, `useOwnSamplingSettings`
  - `imagePath`: nullable string default `null`, `cachingAtDepth`: int min 0 default `5`
  - `embeddingModel`: string default `""`, `embeddingBaseUrl`: url or `""` default `""`, `embeddingConnectionId`: nullable string default `null`
  - nullable strings defaulting `null`: `openrouterProvider`, `imageGenerationSource`, `comfyuiWorkflow`, `imageService`, `imageEndpointId`, `promptPresetId`
  - `maxTokensOverride`: nullable int min 1 default `null`, `maxParallelJobs`: int `1..16` default `1`
- `updateConnectionSchema`: `patchSchema(createConnectionSchema.extend({ folderId?: nullable string, sortOrder?: int, enabled?: boolean, imageFilePath?: nullable string, imageFilename?: nullable string, imageUpdatedAt?: nullable string, defaultParameters?: nullable record, capabilities?: nullable record, providerMetadata?: nullable record }))`.
- Types: `CreateConnectionInput`, `UpdateConnectionInput` (`z.infer`).

## 9. `extension.schema.ts`

Re-exports `MAX_EXTENSION_CSS_BYTES` from `../customization-limits`; uses `utf8ByteLength` from `../text-bytes`. JS byte cap = `1024 * 1024` (1 MiB).

- Messages: `` `CSS must be at most ${MAX_EXTENSION_CSS_BYTES} bytes` `` and `` `JS must be at most ${1024 * 1024} bytes` ``.
- Manifest metadata fields (all optional):
  - `packageId`: regex `/^[a-z0-9][a-z0-9._-]{0,95}$/i`
  - `packageVersion`: string(1..80)
  - `manifestVersion`: literal `1`
  - `compatibility`: nullable strict `{ deKoi?: string(1..80) }`
  - `permissions`: array max 16 of `"ui:styles" | "ui:settings" | "ui:overlay" | "ui:messages" | "storage:plugin-memory" | "runtime:dom" | "prompt:read" | "generation:request"`
  - `uiContributions`: nullable strict `{ slots?: array max 12 of "settings" | "overlay" | "messages" | "theme" }`
  - `source`: `"file" | "package" | "profile"`
- `createExtensionSchema`: `{ name: string(1..200), description: string max 2000 default "", css?: nullable string with CSS byte limit, js?: nullable string with JS byte limit, enabled?: boolean, installedAt?: datetime, ...manifestMetadata }`.
- `updateExtensionSchema`: same fields all optional (without `installedAt`), refined with `Object.keys(value).length > 0` (`"Must update at least one field"`).
- Types: `CreateExtensionInput`, `UpdateExtensionInput` (`z.infer`).

## 10. `character.schema.ts`

Uses `deepPatchSchema`, `patchSchema` from `./patch-schema`.

- `characterMemoryPersistenceSchema = z.enum(["character", "chat"])`.
- `depthPromptSchema`: `{ prompt: string default "", depth: int min 0 default 4, role: enum ["system", "user", "assistant"] default "system" }`.
- `publicProfileSchema`: `patchSchema({ displayName: string default "", handle: string default "", bio: string default "", bannerImage: string default "" }).passthrough()`.
- `musicFavoriteSongSchema`: `{ title: string default "", artist?: string, url?: string }.passthrough()`.
- `musicProfileSchema`: `patchSchema({ publicListeningEnabled: boolean default false, favoriteGenres: string[] prefault [], favoriteArtists: string[] prefault [], favoriteSongs: musicFavoriteSongSchema[] prefault [], vibeNotes: string default "" }).passthrough()`.
- `characterExtensionsSchema`: `{ talkativeness: number 0..1 default 0.5, fav: boolean default false, world: string default "", depth_prompt: depthPromptSchema.prefault({}), publicProfile?: publicProfileSchema, musicProfile?: musicProfileSchema, backstory: string default "", appearance: string default "" }.passthrough()`.
- `characterBookEntrySchema`: `{ keys: string[] prefault [], content: string default "", extensions: record prefault {}, enabled: boolean default true, insertion_order: number default 100, case_sensitive: boolean default false, name: string default "", priority: number default 100, id: number default 0, comment: string default "", selective: boolean default false, secondary_keys: string[] prefault [], constant: boolean default false, position: enum ["before_char", "after_char"].catch("before_char").default("before_char") }.passthrough()`.
- `characterBookSchema`: `{ name: string default "", description: string default "", scan_depth: number default 2, token_budget: number default 512, recursive_scanning: boolean default false, extensions: record prefault {}, entries: characterBookEntrySchema[] prefault [] }.passthrough()`.
- `characterDataSchema`: `{ name: string min 1, description/personality/scenario/first_mes/mes_example/creator_notes/system_prompt/post_history_instructions/creator/character_version: string default "", tags: string[] prefault [], alternate_greetings: string[] prefault [], extensions: characterExtensionsSchema.prefault({}), character_book: characterBookSchema.nullable().default(null) }.passthrough()`.
- `characterCardV2Schema`: `{ spec: literal "chara_card_v2", spec_version: literal "2.0", data: characterDataSchema }`.
- `createCharacterSchema`: `{ data: characterDataSchema, memoryPersistence?: characterMemoryPersistenceSchema }.passthrough()`.
- `updateCharacterSchema`: `{ data?: deepPatchSchema(characterDataSchema).extend({ character_book: patchSchema(characterBookSchema.omit({ entries: true })).extend({ entries: array(patchSchema(characterBookEntrySchema)).optional() }).nullable().optional() }), memoryPersistence?: characterMemoryPersistenceSchema }.passthrough()`.
- `createGroupSchema`: `{ name: string min 1, description: string default "", characterIds: string[] prefault [] }.passthrough()`; `updateGroupSchema = patchSchema(createGroupSchema)`.
- `createPersonaGroupSchema`: `{ name: string min 1, description: string default "", personaIds: string[] prefault [] }.passthrough()`; `updatePersonaGroupSchema = patchSchema(createPersonaGroupSchema)`.
- Exported types (`z.infer`): `CreateCharacterInput`, `UpdateCharacterInput`, `CharacterCardV2Input`, `CreateGroupInput`, `UpdateGroupInput`, `CreatePersonaGroupInput`, `UpdatePersonaGroupInput`.

## 11. `lorebook.schema.ts`

Exports:

- `lorebookCategorySchema`: `z.enum(["world", "character", "npc", "spellbook", "uncategorized"])`.
- `createLorebookFolderSchema`: `{ lorebookId: string, name: string(1..200), enabled: boolean default true, parentFolderId: nullable string default null, order: int default 0, sortOrder?: int }`.
- `updateLorebookFolderSchema`: `{ name?: string(1..200), enabled?: boolean, parentFolderId?: nullable string, order?: int, sortOrder?: int }`.
- `createLorebookSchema`: `{ name: string(1..200), description: string default "", category: lorebookCategorySchema default "uncategorized", imagePath: nullable string default null, scanDepth: int min 0 default 2, tokenBudget: int min 0 default 2048, recursiveScanning: boolean default false, maxRecursionDepth: int 1..10 default 3, characterId: nullable string default null, characterIds: string[] prefault [], personaId: nullable string default null, personaIds: string[] prefault [], chatId: nullable string default null, scope: { mode: enum ["all", "disabled", "specific"] default "all", chatIds: string[] prefault [] } prefault { mode: "all", chatIds: [] }, isGlobal: boolean default false, enabled: boolean default true, excludeFromVectorization: boolean default false, tags: string[] prefault [], folderId: nullable string default null, generatedBy: nullable enum ["user", "agent", "import", "lorebook-maker", "game-session"] default null, sourceAgentId: nullable string default null }`.
- `updateLorebookSchema`: all fields of `createLorebookSchema` optional, with `.superRefine`:
  - Rejects non-empty `characterId` + non-empty `characterIds` at `["characterIds"]` (`"Use either characterId or characterIds, not both."`).
  - Rejects non-empty `personaId` + non-empty `personaIds` at `["personaIds"]` (`"Use either personaId or personaIds, not both."`).
  - Rejects `isGlobal === true` when any of `characterId`/`characterIds`/`personaId`/`personaIds` is non-empty at `["isGlobal"]` (`"Global lorebooks cannot also target specific characters or personas."`).
- `createLorebookEntrySchema`:
  - `lorebookId`: string, `name`: string(1..200), `content`/`description`: string default `""`, `sourceChatId`/`sourceMessageId`: nullable string default `null`
  - `keys`/`secondaryKeys`: string[] prefault `[]`, `enabled`: boolean default `true`, `constant`/`selective`: boolean default `false`
  - `selectiveLogic`: enum `["and", "and_all", "or", "not", "not_all"]` default `"and"`
  - `probability`/`scanDepth`: nullable number default `null`, `matchWholeWords`/`caseSensitive`/`useRegex`: boolean default `false`
  - `characterFilterMode`/`characterTagFilterMode`/`generationTriggerFilterMode`: enum `["any", "include", "exclude"]` default `"any"`; corresponding arrays `characterFilterIds`/`characterTagFilters`/`generationTriggerFilters`: string[] prefault `[]`
  - `additionalMatchingSources`: array of `"character_name" | "character_description" | "character_personality" | "character_scenario" | "character_tags" | "persona_description" | "persona_tags"` prefault `[]`
  - `position`: int `0..2` default `0`, `depth`: int min 0 default `4`, `order`: int default `100`, `sortOrder?`: int, `role`: enum `["system", "user", "assistant"]` default `"system"`
  - `sticky`/`cooldown`/`delay`: nullable number default `null`, `ephemeral`: nullable int min 0 default `null`, `group`: string default `""`, `groupWeight`: nullable number default `null`, `folderId`: nullable string default `null`
  - booleans defaulting `false`: `preventRecursion`, `excludeRecursion`, `delayUntilRecursion`, `groupOverride`, `useGroupScoring`, `locked`, `excludeFromVectorization`
  - `tag`: string default `""`, `relationships`: record<string, string> prefault `{}`, `dynamicState`: record<string, unknown> prefault `{}`
  - `activationConditions`: array of `{ field: string, operator: enum ["equals", "not_equals", "contains", "not_contains", "gt", "lt"], value: string }` prefault `[]`
  - `schedule`: nullable `{ activeTimes: string[] prefault [], activeDates: string[] prefault [], activeLocations: string[] prefault [] }` default `null`
  - Optional nullable embedding fields: `embedding?: number[] | null`, `embeddingModel?: string | null`, `embeddingConnectionId?: string | null`, `embeddingUpdatedAt?: string | null`.
- `updateLorebookEntrySchema`: all fields of `createLorebookEntrySchema` optional (preserving same inner types/bounds).
- Exported types: `CreateLorebookInput` (`z.input`), `UpdateLorebookInput` (`z.infer`), `CreateLorebookEntryInput` (`z.input`), `UpdateLorebookEntryInput` (`z.infer`), `CreateLorebookFolderInput` (`z.input`), `UpdateLorebookFolderInput` (`z.infer`).

## 12. `prompt.schema.ts`

Uses `patchSchema` from `./patch-schema`.

- `generationParametersSchema`:
  - `temperature`: `0..2` default `1`, `topP`: `>0..1` default `1`, `topK`: int `>=0` default `0`, `minP`: `0..1` default `0`, `maxTokens`: int `>=1` default `4096`, `maxContext`: int `>=1` default `128000`, `frequencyPenalty`: `-2..2` default `0`, `presencePenalty`: `-2..2` default `0`
  - `reasoningEffort`: nullable enum `["none", "minimal", "low", "medium", "high", "xhigh", "maximum"]` default `null`
  - `verbosity`: nullable enum `["low", "medium", "high"]` default `null`
  - `serviceTier`: nullable enum `["auto", "default", "flex", "scale", "priority", "standard_only"]` default `null`
  - `assistantPrefill`: string default `""`, `customThinkingTags`: array max 20 of `{ open: trimmed string(1..200), close: trimmed string(1..200) }` prefault `[]`, `seed?`: int `>=0`
  - `customParameters`: record prefault `{}`, `custom_params?`: record
  - `squashSystemMessages`: boolean default `true`, `showThoughts`: boolean default `true`, `useMaxContext`: boolean default `false`, `stopSequences`: string[] prefault `[]`, `strictRoleFormatting`: boolean default `true`, `singleUserMessage`: boolean default `false`.
- `createChoiceBlockSchema` / `updateChoiceBlockSchema`: `presetId: string` (create only), `variableName: string(1..100)` matching `/^\w+$/` (`"Variable name must be alphanumeric/underscores only"`), `question: string(1..500)`, `options: array min 1 of { id: string, label: string, description?: string, value: string }`, `visibilityRule?: nullable { variableName: string(min 1), values: string[](min 1) }`, `multiSelect: boolean default false`, `separator: string max 20 default ", "`, `randomPick: boolean default false`.
- `createPromptGroupSchema` / `updatePromptGroupSchema`: `presetId: string` (create only), `name: string(1..200)`, `parentGroupId: nullable string default null`, `order: int default 100`, `enabled: boolean default true`.
- `createPromptPresetSchema`: `{ name: string(1..200), description: string default "", variableGroups: array of { name: string, label: string, options: array of { label: string, value: string } } prefault [], variableValues: record<string, string> prefault {}, parameters: generationParametersSchema.prefault({}), wrapFormat: enum ["xml", "markdown", "none"] default "xml", isDefault?: boolean, default?: boolean, author: string default "", folderId: nullable string default null }`.
  - Super-refine: if both `isDefault` and `default` are defined and unequal, add custom issue at `["default"]` (`"default must match isDefault when both flags are provided."`).
  - Transform: drops `default`, sets `isDefault: value.isDefault ?? legacyDefault ?? false`.
- `updatePromptPresetSchema`: optional fields above plus `sectionOrder?: string[]`, `groupOrder?: string[]`, `variableOrder?: string[]`, `parameters?: patchSchema(generationParametersSchema)`, `defaultChoices?: record<string, string | string[]>`. Same super-refine; transform drops `default` and maps `default` → `isDefault` only if `isDefault` was omitted.
- `createPromptSectionSchema` / `updatePromptSectionSchema`: `presetId: string` + `identifier: string` + `isMarker: boolean default false` (create only), `name: string(1..200)`, `content: string default ""`, `role: enum ["system", "user", "assistant"] default "system"`, `enabled: boolean default true`, `groupId: nullable string default null`, `markerConfig: nullable { type: enum ["character", "lorebook", "persona", "chat_history", "chat_summary", "world_info_before", "world_info_after", "dialogue_examples", "agent_data"], characterFields?: string[], lorebookFormat?: enum ["full", "worldbook_only", "character_only"], chatHistoryOptions?: { maxMessages?: int >=1, includeSystemMessages?: boolean }, agentType?: string } default null`, `injectionPosition: enum ["ordered", "depth"] default "ordered"`, `injectionDepth: int >=0 default 0`, `injectionOrder: int default 100`, `forbidOverrides: boolean default false`.
- Exported types: `CreatePromptPresetInput` (`z.input`), `UpdatePromptPresetInput` (`z.infer`), `CreatePromptSectionInput` (`z.input`), `UpdatePromptSectionInput` (`z.infer`), `CreatePromptGroupInput` (`z.input`), `UpdatePromptGroupInput` (`z.infer`), `CreateChoiceBlockInput` (`z.infer`), `UpdateChoiceBlockInput` (`z.infer`), `GenerationParametersInput` (`z.infer`).
