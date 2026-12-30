# Clean-Room Specification — Engine Contracts & Capabilities (TB-5d)

> Clean-room behavioral specification for `#1580` (`TB-5d`).
> Builders MUST implement these files from this spec + existing non-deleted neighbors/specs in `D:\dev\worktrees\De-Koi\provenance-engine-contracts-capabilities` ONLY.

## Files Covered (39 files)

### Group A — Capabilities, Constants & Schemas (23 files)

- Capabilities (5): `src/engine/capabilities/events.ts`, `integrations.ts`, `llm.ts`, `storage.ts`, `visual-assets.ts`
- Constants (6): `src/engine/contracts/constants/agent-prompts.ts`, `chat-modes.ts`, `defaults.ts`, `image-generation-defaults.ts`, `model-lists.ts`, `providers.ts`
- Schemas (12): `src/engine/contracts/schemas/agent.schema.ts`, `app-settings.schema.ts`, `character.schema.ts`, `chat-preset.schema.ts`, `chat.schema.ts`, `connection.schema.ts`, `custom-tool.schema.ts`, `extension.schema.ts`, `lorebook.schema.ts`, `prompt.schema.ts`, `regex.schema.ts`, `theme.schema.ts`

### Group B — Contract Types (16 files)

- Types (16): `src/engine/contracts/types/agent.ts`, `character.ts`, `chat-preset.ts`, `chat.ts`, `connection.ts`, `export.ts`, `extension.ts`, `image-generation-defaults.ts`, `lorebook.ts`, `persona.ts`, `prompt.ts`, `regex.ts`, `sidecar.ts`, `theme.ts`, `tracker-state.ts`, `tts.ts`

## Global Constraints

- Strict `knip` hygiene: export ONLY the symbols documented below and consumed by the codebase (do not leave unused exports).
- Must pass `pnpm vitest run src/engine/capabilities src/engine/contracts`, `DISCOVERY_CHECK_ALLOW_MISSING=1 pnpm check:deterministic` (including `tsc -b`), `pnpm check:unused`, `pnpm format:check`, and `pnpm build`.
- Inspect all existing test files in `src/engine/capabilities/` and `src/engine/contracts/` (18 spec files, 252 tests) plus callers across `src/` to verify exact property names, enum values, and Zod defaults.

---

## Group A Contracts

### 1. Capabilities (`src/engine/capabilities/`)

- **`events.ts`**:
  - `export type EngineEventHandler<T = unknown> = (payload: T) => void;`
  - `export interface EventGateway { emit<T = unknown>(event: string, payload: T): Promise<void>; listen<T = unknown>(event: string, handler: EngineEventHandler<T>): Promise<() => void>; }`
- **`visual-assets.ts`**:
  - `export interface SpriteAssetInfo { expression?: string | null; [key: string]: unknown; }`
  - `export type SpriteOwnerType = "character" | "persona";`
  - Non-exported helper interfaces: `BackgroundAssetInfo`, `VisualReferenceImageSource`, `NpcAvatarUploadResult`.
  - `export interface VisualAssetGateway`: `listSprites(ownerId, ownerType?)`, `listBackgrounds()`, optional `resolveReferenceImage?(source)`, `uploadNpcAvatar?(chatId, name, avatar)`, `uploadBackground?({ filename, dataUrl, mimeType })`, `deleteBackground?(filename)`.
- **`integrations.ts`**:
  - Imports `GeneratedImageResult` from `../contracts/generated-image`.
  - Exports `MusicGateway` (`isEnabled?`, `status`, `searchCandidates`, `play`, `pause`, `stop`, `setVolume`, `freshPick`, `spotify?: SpotifyMusicGateway`), `SpotifyMusicGateway` (`isReady`, `findTrack`, `playOnRepeat`), `CustomToolsGateway` (`execute`), `ImageGenerationGateway` (`generate`), `DiscordGateway` (`mirrorMessage`), `WebResearchGateway` (`search`, `readPage`), `LorebookCommandsGateway` (`vectorizeEntries`), `VoiceNoteFile` (`url`, `filename`, `contentType`), `VoiceNoteGateway` (`available`, `create`), `IntegrationGateway` (`music?`, `customTools`, `image`, `discord?`, `webResearch?`, `lorebooks?`, `voiceNotes?`).
- **`llm.ts`**:
  - Exports `LlmMessage` (role `"system"|"user"|"assistant"|"tool"`, `content`, optional `name`, `images`, `tool_call_id`, `tool_calls`, `providerMetadata`, `contextKind`, `contextPriority`, `displayName`, `contextSegments`), `LlmToolDefinition` (`name`, `description?`, `parameters?`), `LlmRequest` (`connectionId?`, `provider?`, `model?`, `messages`, `parameters?`, `tools?`, `reportRestarts?`, `parametersResolved?`), `LlmCompletion` (`content`, `toolCalls?`, `finishReason?`, `usage?`, `providerMetadata?`), `LlmEmbeddingRequest` (`texts`, `connectionId?`, `model?`), `LlmChunk` (`type`: `"start"|"token"|"thinking"|"thinking_progress"|"tool_call"|"usage"|"provider_metadata"|"text_reset"|"done"|"error"`, optional `text`, `data`, `finishReason`, `providerMetadata`), `LlmCompleteOptions` (`cancelOnAbort?`), `LlmGateway` (`complete`, `completeRich?`, `stream`, `listModels`, `embed?`).
- **`storage.ts`**:
  - Re-exports `export type { StorageEntity } from "./storage-collections";`
  - Exports `StorageListBaseOptions`, `StorageListOptions` (mutually exclusive `filters` / `whereIn`), `StorageReadOptions`, `ChatMessageListOptions`, `ChatMessageReadOptions`, `ChatMemoryListOrder` (`"stored"|"recent"`), `ListChatMemoriesOptions`, `RefreshChatMemoriesOptions`, `ChatMemoryCapturePreview`, `CommitChatMemoryCaptureInput`, `CommitChatMemoryCaptureResult`, `AddChatMessageSwipeOptions`, `SiblingConversationContextQuery`, `SiblingConversationContextRecord`, `StorageImageAttachmentReference`, `StorageDeleteOptions`, `MemoryCleanupResult`, `StorageDeleteResult`, `GenericStorageGateway`, `ChatTranscriptPort`, `ChatMetadataPort`, `ChatSummaryMapsPatch`, `TrackerSnapshotTargetQuery`, `TrackerSnapshotSelectionQuery`, `StorageGateway` (extends `GenericStorageGateway`, `ChatTranscriptPort`, `ChatMetadataPort` + optional `updateAppSettingsIfUnchanged`, `backgroundJobs?: BackgroundJobsGateway`, memory capture worker/job/memory/message-extra methods, canonical memory & knowledge edge & lexical index methods, story consolidation worker/job/commit methods, required `listChatMemories`, optional `refreshChatMemories`/`previewChatMemoryCapture`/`commitChatMemoryCapture`, required `getWorldState`, optional `getTrackerSnapshot`/`selectTrackerSnapshot`, required `saveTrackerSnapshot`, `listLorebookEntries`, optional `listLorebookEntriesByLorebookIds`, required `createLorebookEntries`, optional `knowledgeSourceText`, required `promptFull`).

### 2. Constants (`src/engine/contracts/constants/`)

- **`chat-modes.ts`**:
  - `ChatModeDefinition`, `defaultBackgroundAgentIdsForNewChat(mode: ChatMode): string[]` (returns `[]`), `CHAT_MODES: Record<ChatMode, ChatModeDefinition>` for `"conversation"` (`💬`, defaults `["schedule-planner","response-orchestrator","autonomous-messenger"]`), `"roleplay"` (`🎭`, defaults `["world-state","continuity","expression"]`), `"fanfic"` (`📖`, `[]`), `"trance"` (`🌀`, name `"Scripts"`, `[]`).
- **`defaults.ts`**:
  - `APP_VERSION = "1.15.0"` (must match `package.json` version!), `DEFAULT_CONNECTION_ID = "__default_openrouter__"`.
  - `DEFAULT_GENERATION_PARAMS: GenerationParameters`: `temperature: 1`, `topP: 1`, `topK: 0`, `minP: 0`, `maxTokens: 4096`, `maxContext: 128000`, `frequencyPenalty: 0`, `presencePenalty: 0`, `reasoningEffort: null`, `verbosity: null`, `serviceTier: null`, `assistantPrefill: ""`, `customThinkingTags: []`, `customParameters: {}`, `squashSystemMessages: true`, `showThoughts: true`, `useMaxContext: false`, `stopSequences: []`, `strictRoleFormatting: true`, `singleUserMessage: false`.
  - `MAX_FILE_SIZES`: `AVATAR: 10 MiB`, `BACKGROUND: 20 MiB`, `IMAGE_UPLOAD: 20 MiB`, `SPRITE: 10 MiB`, `CHARACTER_JSON: 5 MiB`, `CHARACTER_IMPORT: 75 MiB`, `LOREBOOK_JSON: 10 MiB`, `PRESET_JSON: 2 MiB`, `CHAT_JSONL: 50 MiB`, `KNOWLEDGE_SOURCE: 50 MiB`, `FONT_UPLOAD: 10 MiB`.
  - `LIMITS`: `AGENT_CONTEXT_MESSAGES: 20`, `MAX_LOREBOOK_ENTRIES: 100`, `LOREBOOK_DEFAULT_SCAN_DEPTH: 10`, `DEFAULT_LOREBOOK_TOKEN_BUDGET: 8192`, `SUMMARY_INTERVAL: 50`, `VECTOR_TOP_K: 10`, `ECHO_CHAMBER_MESSAGES: 5`.
- **`providers.ts`**:
  - `ProviderDefinition`, `PROVIDERS: Record<APIProvider, ProviderDefinition>` for all 14 providers (`openai`, `openai_chatgpt`, `anthropic` with `apiKeyHeader: "x-api-key"`, `claude_subscription`, `google` with `apiKeyHeader: "x-goog-api-key"`, `google_ai_plan`, `google_vertex`, `mistral`, `cohere`, `openrouter`, `nanogpt`, `xai`, `custom`, `image_generation` with `supportsStreaming: false`), and `isTauriRuntimeProvider(provider: APIProvider): boolean`.
- **`image-generation-defaults.ts`**:
  - `IMAGE_DEFAULTS_STORAGE_KEY = "imageGeneration"`, option arrays `SD_WEBUI_SAMPLER_OPTIONS`, `SD_WEBUI_SCHEDULER_OPTIONS`, `COMFYUI_SAMPLER_OPTIONS`, `COMFYUI_SCHEDULER_OPTIONS`, `NOVELAI_SAMPLER_OPTIONS`, `NOVELAI_NOISE_SCHEDULE_OPTIONS`.
  - `NormalizeImageGenerationProfileResult`, `imageSourceToDefaultsService` (`drawthings` -> `automatic1111`, plus `automatic1111`/`comfyui`/`novelai`), `createDefaultImageGenerationProfile`, `normalizeImageGenerationProfile` (clamps `seed` `[-1, 4_294_967_295]`, `steps` `[1, 150]`, `cfgScale`/`promptGuidance` `[0, 30]`, `clipSkip` nullable `[1, 12]`, `denoisingStrength`/`promptGuidanceRescale`/`referenceStrength`/`referenceFidelity` `[0, 1]`, `undesiredContentPreset` `[0, 4]`, optional `promptWording: "tags"|"descriptive"`), `sanitizeImageGenerationProfile`, `connectionImagePromptWording`.
- **`agent-prompts.ts`**:
  - Exports `ROLEPLAY_QUALITY_EDITOR_PROMPT`, `DEFAULT_AGENT_PROMPTS: Record<string, string>`, `getDefaultAgentPrompt(agentType: string): string`, `musicDjPromptForSpotify(template: string): string`.
  - Must pass every assertion in `src/engine/contracts/constants/agent-prompts.spec.ts` (read that spec in the worktree for all exact requirements on prompt wording, schema keys, and Spotify replacement phrases!).
  - Includes prompts for: `world-state`, `continuity`, `expression`, `echo-chamber`, `quest`, `illustrator`, `lorebook-keeper`, `card-evolution-auditor`, `prompt-reviewer`, `combat`, `background`, `character-tracker`, `persona-stats`, `custom-tracker`, `html`, `chat-summary`, `music-dj`, `editor`, `knowledge-retrieval`, `knowledge-router`, `cyoa`.
  - `musicDjPromptForSpotify` replaces: `"the YouTube-first Music Player"` -> `"the Music Player"`, `"free YouTube-searchable background music"` -> `"searchable background music"`, `"a YouTube video ID"` -> `"a track ID"`, `"real YouTube candidates"` -> `"real music candidates"`, `"a YouTube music search query"` -> `"a music search query"`.
- **`model-lists.ts`**:
  - Exports `KnownModel`, `ImageGenSource`, `normalizeOpenAIChatGPTModel(model: string): string` (maps `"chat-latest"` or `*-chat-latest` case-insensitively to `"gpt-5.4-mini"`), `IMAGE_GENERATION_SOURCES` (16 sources: `openai`, `codex_subscription`, `stability`, `togetherai`, `novelai`, `openrouter`, `google_image`, `xai`, `pollinations`, `horde`, `automatic1111`, `comfyui`, `runpod_comfyui`, `drawthings`, `nanogpt`, `blockentropy`), `inferImageSource(model: string, baseUrl: string): string`, and `MODEL_LISTS: Record<APIProvider, KnownModel[]>` covering all 14 providers (`openai`, `openai_chatgpt` including `gpt-5.5`/`gpt-5.4`/`gpt-5.4-mini`/`gpt-5.3-codex-spark`/`codex-auto-review`, `anthropic` including `claude-opus-5-5`/`claude-opus-4-8`/`claude-fable-5`/`claude-mythos-5`/`claude-opus-4-7`/`claude-opus-4-6`/`claude-sonnet-4-6`/`claude-haiku-4-5`/etc., `claude_subscription`, `google`, `google_ai_plan` including `gemini-4-hydrogen`/`gemini-4-neon`/`gemini-4-carbon`/`gemini-3.5-flash-lite`/`gemini-flash-lite-latest`, `google_vertex`, `mistral`, `cohere`, `openrouter: []`, `nanogpt: []`, `xai` including `grok-4.3`/`grok-build-0.1`/`grok-4-1-fast`/`grok-4.20-multi-agent`, `custom` = OpenAI models, `image_generation`).

### 3. Schemas (`src/engine/contracts/schemas/`)

All Zod v4 schemas using `patchSchema`/`deepPatchSchema` from `./patch-schema`:

- **`agent.schema.ts`**: `createAgentConfigSchema`, `updateAgentConfigSchema`, types `CreateAgentConfigInput`, `UpdateAgentConfigInput`. Preprocesses `activationKeywords` and `activationScanDepth` using `agent-activation.ts`.
- **`app-settings.schema.ts`**: `appSettingsUpdateSchema`, `appSettingsResponseSchema`, types `AppSettingsUpdateInput`, `AppSettingsResponse`.
- **`character.schema.ts`**: `characterMemoryPersistenceSchema`, `depthPromptSchema`, `publicProfileSchema`, `musicFavoriteSongSchema`, `musicProfileSchema`, `characterExtensionsSchema`, `characterBookEntrySchema`, `characterBookSchema`, `characterDataSchema`, `characterCardV2Schema`, `createCharacterSchema`, `updateCharacterSchema`, `createGroupSchema`, `updateGroupSchema`, `createPersonaGroupSchema`, `updatePersonaGroupSchema`, plus inferred input types.
- **`chat-preset.schema.ts`**: `chatPresetSettingsSchema` (`.strict()`), `createChatPresetSchema`, `updateChatPresetSchema` (`.strict()`), plus inferred types.
- **`chat.schema.ts`**: `chatModeSchema` (maps `"visual_novel"` -> `"roleplay"`), `createChatSchema` (adds `metadata: { activeAgentIds, enableAgents: true }` only when `defaultBackgroundAgentIdsForNewChat` non-empty), `createMessageSchema` (validates `activeSwipeIndex < effectiveSwipeCount`), `summariesPatchSchema`, `markAutonomousUnreadSchema`, plus inferred types (`CreateMessageInput = z.input<...>`).
- **`connection.schema.ts`**: `apiProviderSchema` (14 providers), `createConnectionSchema`, `updateConnectionSchema` (extended with `folderId`, `sortOrder`, `enabled`, `imageFilePath`, `imageFilename`, `imageUpdatedAt`, `defaultParameters`, `capabilities`, `providerMetadata`), plus inferred types.
- **`custom-tool.schema.ts`**: `createCustomToolSchema` (name `/^[a-z][a-z0-9_]*$/`, `executionType: "webhook"|"static"`), `updateCustomToolSchema`, plus inferred types.
- **`extension.schema.ts`**: re-exports `MAX_EXTENSION_CSS_BYTES`, enforces 1 MiB JS cap & `MAX_EXTENSION_CSS_BYTES` CSS cap via `utf8ByteLength`, `createExtensionSchema`, `updateExtensionSchema` (requires `>= 1` field), plus inferred types.
- **`lorebook.schema.ts`**: `lorebookCategorySchema`, `createLorebookFolderSchema`, `updateLorebookFolderSchema`, `createLorebookSchema`, `updateLorebookSchema` (`superRefine` rejecting both `characterId` & `characterIds`, both `personaId` & `personaIds`, or `isGlobal: true` with specific targets), `createLorebookEntrySchema`, `updateLorebookEntrySchema`, plus inferred input types (`z.input` on create schemas, `z.infer` on update schemas).
- **`prompt.schema.ts`**: `generationParametersSchema`, `createChoiceBlockSchema`, `updateChoiceBlockSchema`, `createPromptGroupSchema`, `updatePromptGroupSchema`, `createPromptPresetSchema` & `updatePromptPresetSchema` (validating `default` matches `isDefault` when both provided and normalizing `default` into `isDefault`), `createPromptSectionSchema`, `updatePromptSectionSchema`, plus inferred types.
- **`regex.schema.ts`**: `createRegexScriptSchema`, `updateRegexScriptSchema` (adds `sortOrder`), `reorderRegexScriptsSchema`, plus inferred types.
- **`theme.schema.ts`**: re-exports `MAX_THEME_CSS_BYTES`, `themeCssSchema` (`"Theme CSS must be 256 KiB or smaller"`), `createThemeSchema`, `updateThemeSchema` (requires `>= 1` field), `setActiveThemeSchema`, plus inferred types.

---

## Group B Contracts (`src/engine/contracts/types/`)

- **`agent.ts`**:
  - Types: `AgentPhase`, `AgentResultType` (20 values), `ToolParameterProperty`, `ToolParameterSchema`, `ToolDefinition`, `ToolCall`, `ToolResult`, `CustomTool`, `AgentToolConfig`, `AgentConfig`, `AgentResult`, `AgentDebugEntry`, `AgentContext`, `AgentCategory`, `AgentChatMode`, `BuiltInAgentMeta`, `EditableCharacterCardField`, `CharacterCardFieldUpdate`, `CharacterCardUpdateResult`, `LorebookUpdateResult`.
  - Constants: `BUILT_IN_AGENT_IDS` (24 IDs), `BUILT_IN_AGENTS` (24 metadata entries), `BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS` (`illustrator: 5`, `lorebook-keeper: 8`, `card-evolution-auditor: 8`, `chat-summary: 5`), `DEFAULT_AGENT_CONTEXT_SIZE = 5`, `DEFAULT_AGENT_MAX_TOKENS = 4096`, `MIN_AGENT_MAX_TOKENS = 128`, `MAX_AGENT_MAX_TOKENS = 32768`, `DEFAULT_AGENT_TOOLS`, `EDITABLE_CHARACTER_CARD_FIELDS` (10 fields — never `"name"`), `BUILT_IN_TOOLS` (15 tool definitions).
  - Helpers: `chatAgentsEnabled`, `isBuiltInAgentAvailableInChatMode` (blocks retired `narrative-craft`, `prose-guardian`, `director`, `secret-plot-driver`; blocks all in `fanfic`/`trance`; in `conversation` allows only `schedule-planner`, `response-orchestrator`, `autonomous-messenger`, `illustrator`, `music-dj`; respects `modeAllowlist`; normalizes `visual_novel` -> `roleplay`), `isBuiltInAgentHiddenFromChatSettingsPicker` (hides `prompt-reviewer`, `schedule-planner`, `response-orchestrator`, `autonomous-messenger` in `roleplay`), `filterAgentIdsForChatMode` (strips `builtin:` prefix, maps `spotify` -> `music-dj`), `enabledChatAgentIds`, `enabledChatAgentIdSet`, `getDefaultBuiltInAgentSettings`.
- **`chat.ts`**:
  - All chat, folder, summary, roleplay workflow receipt, memory chunk, `ChatMetadata`, `Message`, `MessageAttachment`, `MessageMemoryCaptureExtra`, `RoleplayQualityCorrectionExtra`, `MessageExtra`, `CharacterWebResearchGrant`, `CharacterWebResearchRequest`, `GenerationInfo`, `NormalizedTokenUsage`, `GenerationTurnUsage`, `GenerationPromptSnapshot*`, `GenerationContextAttribution*`, `MessageSwipe*`, `GenerateRequest`, `StreamEvent`, `OocInfluence`, `ConversationNote` types + `getEffectiveMemoryRecallEnabled(chatMode, metadata?)` (false for `fanfic`/`trance`; explicit boolean wins; true for `conversation`/`roleplay`/`visual_novel`; else `metadata?.sceneStatus === "active"`).
- **`character.ts`**: `CharacterCardV2`, `CharacterData`, `CharacterExtensions`, `CharacterPublicProfile`, `CharacterSceneBackground`, `CharacterMusicFavoriteSong`, `CharacterMusicProfile`, `ConversationAvatarMode`, `ConversationAvatarOverride`, `RPGStatsConfig`, `DepthPrompt`, `CharacterBook`, `CharacterBookEntry`, `CharacterMemoryPersistence`, `BehavioralEvidenceClass`, `BehavioralEvidenceField`, `BehavioralClaimEvidence`, `CharacterBehavioralClaim`, `CharacterBehavioralInterpretation`, `Character`, `CharacterCardVersion`, `CharacterGroup`, `PersonaGroup`.
- **`chat-preset.ts`**: `ChatPresetSettings`, `ChatPreset`, `CHAT_PRESET_EXCLUDED_METADATA_KEYS` (31 keys), `CHAT_PRESET_INCLUDED_CHAT_KEYS` (`["connectionId", "promptPresetId"]`).
- **`connection.ts`**: `APIProvider` (14 values), `APIConnection`, `ConnectionFolder`, `ModelCapabilities`, `ModelInfo`, `ConnectionTestResult`.
- **`export.ts`**: `ExportType`, `ExportEnvelope`, `ChatMemoryRecallExportChunk`, `ChatMemoryRecallExportPayload`, `ChatMemoryRecallImportResult`.
- **`extension.ts`**: `ExtensionPackagePermission`, `ExtensionPackageUiSlot`, `InstalledExtension`, `ExtensionDataRetention`.
- **`image-generation-defaults.ts`**: `ImageDefaultsService`, `ImagePromptWording`, `Automatic1111Defaults`, `ComfyUiDefaults`, `NovelAiDefaults`, `ImageGenerationDefaultsProfile`.
- **`lorebook.ts`**: `LorebookCategory`, `SelectiveLogic`, `LorebookRole`, `LorebookFilterMode`, `LorebookScopeMode`, `LorebookScope`, `LorebookMatchingSource`, `Lorebook`, `LorebookFolder`, `ActivationCondition`, `LorebookSchedule`, `LorebookEntry`, `LorebookEntryTimingState`, `LorebookActivationTraceStatus`, `LorebookActivationTraceReason`, `LorebookActivationTraceEntry`, `LorebookActivationTrace`, `QuestObjective`, `QuestStage`, `QuestData`.
- **`persona.ts`**: `TrackerCardColorMode`, `TrackerCardPortraitStageBackground`, `TrackerCardColorConfig`, `PersonaAvatarCrop`, `LegacyPersonaAvatarCrop`, `PersonaAvatarCropValue`, `AltDescription`, `PersonaStatBar`, `PersonaStatsConfig`, `Persona`.
- **`prompt.ts`**: `PromptRole`, `InjectionPosition`, `WrapFormat`, `MarkerType`, `MarkerConfig`, `CustomThinkingTagPair`, `PromptVariableOption`, `PromptVariableGroup`, `GenerationParameters`, `ChoiceVisibilityRule`, `ChoiceOption`, `ChoiceBlock`, `PromptGroup`, `PromptSection`, `PromptPreset`, `BUILTIN_MARKERS`, `ChatMLMessage`.
- **`regex.ts`**: re-exports `RegexApplyMode`, exports `RegexPlacement`, `RegexScript`.
- **`sidecar.ts`**: `LOCAL_SIDECAR_CONNECTION_ID = "sidecar:local"`, `LOCAL_SIDECAR_MODEL = "local-sidecar"`, `LocalSidecarLogTail`, `LocalSidecarQuantization`, `LocalSidecarRuntimePreference`, `isLocalSidecarEmbeddingModel`, `LocalSidecarCustomModelEntry`, `LocalSidecarStatusResponse`, `LocalSidecarConfigPatch`, `LocalSidecarTestMessageResult`.
- **`theme.ts`**: `Theme`.
- **`tracker-state.ts`**: `TrackerState`, `PresentCharacter`, `CharacterStat`, `CustomTrackerField`, `PlayerStats`, `RPGAttributes`, `InventoryItem`, `QuestObjective`, `QuestProgress`.
- **`tts.ts`**: `TTSSource`, `TTSVoiceMode`, `TTSAudioFormat`, `TTSVoiceAssignment`, `ELEVENLABS_TTS_LANGUAGE_OPTIONS` (75 entries: `""` Auto detect + 74 languages), `ttsConfigSchema`, `TTSConfig`, `TTS_API_KEY_MASK = "••••••"`, `TTSVoicesResponse`.
