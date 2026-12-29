# Engine Contracts: Types & Domain Metadata — Behavior Specification

Status: active (2026-12-29). Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580, batch TA-2).

This spec covers the 16 legacy type modules under `src/engine/contracts/types/`.

## Rules for the builder

Build strictly from this spec and team-owned neighbors (`src/engine/contracts/types/{memory,fanfic,trance,roleplay-campaign,roleplay-continuity-director,roleplay-world-tick}.ts`, `src/engine/shared/text/generation-guide.ts`, `src/engine/shared/regex/regex-apply-mode.ts`). Do **not** open, search, or inspect the git history of the deleted legacy files:

- `src/engine/contracts/types/agent.ts`
- `src/engine/contracts/types/character.ts`
- `src/engine/contracts/types/chat-preset.ts`
- `src/engine/contracts/types/chat.ts`
- `src/engine/contracts/types/connection.ts`
- `src/engine/contracts/types/export.ts`
- `src/engine/contracts/types/extension.ts`
- `src/engine/contracts/types/generation.ts`
- `src/engine/contracts/types/image-generation-defaults.ts`
- `src/engine/contracts/types/lorebook.ts`
- `src/engine/contracts/types/persona.ts`
- `src/engine/contracts/types/prompt.ts`
- `src/engine/contracts/types/regex.ts`
- `src/engine/contracts/types/theme.ts`
- `src/engine/contracts/types/tracker-state.ts`
- `src/engine/contracts/types/tts.ts`

---

## 1. `theme.ts`

- `interface Theme`: `{ id: string; name: string; css: string; installedAt: string; createdAt: string; updatedAt: string; isActive: boolean; active?: boolean }`.

## 2. `regex.ts`

- Re-exports `type { RegexApplyMode }` from `../../shared/regex/regex-apply-mode`.
- `type RegexPlacement = "ai_output" | "user_input"`.
- `interface RegexScript`: `{ id: string; characterId: string | null; targetCharacterIds: string[]; name: string; enabled: boolean; findRegex: string; replaceString: string; trimStrings: string[]; placement: RegexPlacement[]; flags: string; promptOnly: boolean; applyMode?: RegexApplyMode; order: number; minDepth: number | null; maxDepth: number | null; createdAt: string; updatedAt: string }`.

## 3. `image-generation-defaults.ts`

- `type ImageDefaultsService = "automatic1111" | "comfyui" | "novelai"`.
- `type ImagePromptWording = "tags" | "descriptive"`.
- `interface Automatic1111Defaults`: `{ promptPrefix: string; negativePromptPrefix: string; sampler: string; scheduler: string; steps: number; cfgScale: number; clipSkip: number | null; restoreFaces: boolean; denoisingStrength: number }`.
- `interface ComfyUiDefaults`: `{ promptPrefix: string; negativePromptPrefix: string; sampler: string; scheduler: string; steps: number; cfgScale: number; denoisingStrength: number; clipSkip: number | null; uploadPlaceholderOnMissingReference: boolean }`.
- `interface NovelAiDefaults`: `{ promptPrefix: string; negativePromptPrefix: string; sampler: string; noiseSchedule: string; steps: number; promptGuidance: number; promptGuidanceRescale: number; undesiredContentPreset: number; referenceStrength: number; referenceFidelity: number }`.
- `interface ImageGenerationDefaultsProfile`: `{ version: 1; service: ImageDefaultsService; seed: number; styleProfileId: string | null; promptWording?: ImagePromptWording; automatic1111?: Automatic1111Defaults; comfyui?: ComfyUiDefaults; novelai?: NovelAiDefaults }`.

## 4. `extension.ts`

- `type ExtensionPackagePermission`: `"ui:styles" | "ui:settings" | "ui:overlay" | "ui:messages" | "storage:plugin-memory" | "runtime:dom" | "prompt:read" | "generation:request"`.
- `type ExtensionPackageUiSlot`: `"settings" | "overlay" | "messages" | "theme"`.
- `interface InstalledExtension`: `{ id: string; storageNamespaceId?: string | null; name: string; description: string; css?: string | null; js?: string | null; enabled: boolean; installedAt: string; packageId?: string | null; packageVersion?: string | null; manifestVersion?: number | null; compatibility?: { deKoi?: string } | null; permissions?: ExtensionPackagePermission[] | null; uiContributions?: { slots?: ExtensionPackageUiSlot[] } | null; source?: "file" | "package" | "profile" | null; createdAt: string; updatedAt: string }`.
- `interface ExtensionDataRetention`: `{ id: string; storageNamespaceId: string; originalExtensionId: string; packageId?: string | null; packageVersion?: string | null; name?: string | null; rowCount: number; retainedAt: string; updatedAt: string }`.

## 5. `export.ts`

- Imports `ChatMemoryKind`, `ChatMemoryScopeType`, `ChatMode` from `./chat.js`.
- `type ExportType`: `"marinara_character" | "marinara_persona" | "marinara_lorebook" | "marinara_preset" | "marinara_chat_preset" | "marinara_memory_recall" | "marinara_profile"` (compatibility identifiers; do not rename).
- `interface ExportEnvelope<T = unknown>`: `{ type: ExportType; version: 1; exportedAt: string; data: T }`.
- `interface ChatMemoryRecallExportChunk`: `{ content: string; embedding: number[] | null; messageCount: number; firstMessageAt: string; lastMessageAt: string; createdAt: string; canonicalMemoryVersion?: number; memoryKind?: ChatMemoryKind; scopeType?: ChatMemoryScopeType; scopeId?: string | null; legacySourceLane?: string | null; legacySourceId?: string | null; creationReason?: string | null; source?: string | null; target?: string | null; targetCharacterId?: string | null; targetCharacterName?: string | null; commandMemoryKey?: string | null; correctionOfMemoryId?: string | null }`.
- `interface ChatMemoryRecallExportPayload`: `{ sourceChat: { id: string; name: string; mode: ChatMode; memoryCount: number }; chunks: ChatMemoryRecallExportChunk[] }`.
- `interface ChatMemoryRecallImportResult`: `{ imported: number; skipped: number; replaced: boolean }`.

## 6. `connection.ts`

- `type APIProvider`: `"openai" | "openai_chatgpt" | "anthropic" | "claude_subscription" | "google" | "google_ai_plan" | "google_vertex" | "mistral" | "cohere" | "openrouter" | "nanogpt" | "xai" | "custom" | "image_generation"`.
- `interface APIConnection`: `{ id: string; name: string; provider: APIProvider; baseUrl: string; model: string; maxContext: number; isDefault: boolean; imagePath: string | null; imageFilePath?: string | null; imageFilename?: string | null; imageUpdatedAt?: string | null; useForRandom: boolean; defaultForAgents: boolean; enableCaching: boolean; cachingAtDepth: number; claudeFastMode: boolean; embeddingModel: string | null; embeddingBaseUrl: string | null; embeddingConnectionId: string | null; openrouterProvider: string | null; imageGenerationSource: string | null; comfyuiWorkflow: string | null; imageService: string | null; imageEndpointId: string | null; defaultParameters: Record<string, unknown> | null; useOwnSamplingSettings?: boolean; promptPresetId: string | null; maxTokensOverride: number | null; maxParallelJobs: number; folderId: string | null; sortOrder: number; createdAt: string; updatedAt: string }`.
- `interface ConnectionFolder`: `{ id: string; name: string; color: string; sortOrder: number; collapsed: boolean; createdAt: string; updatedAt: string }`.
- `interface ModelCapabilities`: `{ streaming: boolean; toolUse: boolean; vision: boolean; reasoning: boolean }`.
- `interface ModelInfo`: `{ id: string; name: string; maxContext: number; provider: APIProvider; capabilities: ModelCapabilities }`.
- `interface ConnectionTestResult`: `{ success: boolean; warning?: boolean; message: string; latencyMs: number; modelName: string | null; code?: string; details?: unknown }`.

## 7. `generation.ts`

- `interface GenerationMemoryEmbeddingUnavailableWarning`: `{ severity: "warning"; message: string; agentNames: string[]; code: "memory_embedding_unavailable"; connectionId: string | null; connectionName: string; reason: "missing_connection" | "missing_model" | "unsupported_provider" }`.
- Internal warning union `GenerationAgentConnectionWarning` also includes `default_agent_connection_active` (with `connectionId: string | null; connectionName: string; model: string; dismissalKey: string`), `local_sidecar_unavailable` (base fields + `code` only), and `image_attachment_delivery` (base fields + `code` only).
- `interface GenerationDiagnosticEventData`: `{ kind: "timing"; name: string; durationMs: number; chatId: string; chatMode: string; groupChatMode: string | null; characterCount: number; targetCharacterId: string | null; messageCount?: number; promptMessageCount?: number; savedUserMessage?: boolean }`.
- `type LegacyStreamProtocolEvent`: union of `{ type: "agent_update" | "game_state" | "error"; data: string; agentId?: string; messageId?: string }`.
- `type GenerationEvent`: discriminated union of:
  - string `data`: `"phase"`, `"thinking"`, `"token"`, `"delta"`, `"content_replace"`
  - typed `data`: `"tool_call"` (`{ id?: string; name: string; arguments: string }`), `"tool_result"` (`{ toolCallId?: string; name: string; result: string; success: boolean }`), `"typing"` (`{ characters: string[]; voiceNote?: boolean }`), `"delayed"` (`{ characters: string[]; status: string; delayMs: number }`), `"offline"` (`{ characters: string[] }`), `"group_turn"` (`{ characterId: string; characterName: string; index: number; total: number }`), `"diagnostic"` (`GenerationDiagnosticEventData`), `"agent_warning"` (`GenerationAgentConnectionWarning`), `"world_tick_offer"` (`{ chatId: string; offerId: string | null; error?: string }`)
  - unknown `data`: `"message"`, `"user_message"`, `"assistant_message"`, `"agent_injection_review"`, `"agent_result"`, `"cross_post"`, `"assistant_action"`, `"ooc_posted"`, `"selfie"`, `"selfie_error"`, `"voice_note"`, `"command_error"`, `"illustration"`, `"illustration_error"`, `"scene_created"`, `"message_reaction"`, `"music_now_playing"`
  - optional unknown `data`: `"done"`.

## 8. `tracker-state.ts`

- `interface TrackerState`: `{ id: string; chatId: string; messageId: string; swipeIndex: number; date: string | null; time: string | null; location: string | null; weather: string | null; temperature: string | null; presentCharacters: PresentCharacter[]; recentEvents: string[]; playerStats: PlayerStats | null; personaStats: CharacterStat[] | null; committed?: boolean; manualOverrides?: Record<string, string> | null; createdAt: string }`.
- `interface PresentCharacter`: `{ characterId: string; name: string; emoji: string; mood: string; appearance: string | null; outfit: string | null; avatarPath?: string | null; portraitFocusX?: number; portraitFocusY?: number; portraitZoom?: number; customFields: Record<string, string>; stats: CharacterStat[]; thoughts: string | null }`.
- `interface CharacterStat`: `{ statId: string; name: string; value: number; max: number; color: string }`.
- `interface CustomTrackerField`: `{ customFieldId: string; name: string; value: string }`.
- `interface PlayerStats`: `{ stats: CharacterStat[]; attributes: RPGAttributes | null; skills: Record<string, number>; inventory: InventoryItem[]; activeQuests: QuestProgress[]; status: string; customTrackerFields?: CustomTrackerField[] }`.
- `interface RPGAttributes`: `{ str: number; dex: number; con: number; int: number; wis: number; cha: number }`.
- `interface InventoryItem`: `{ inventoryItemId: string; name: string; description: string; quantity: number; location: string }`.
- `interface QuestObjective`: `{ objectiveId: string; text: string; completed: boolean }`.
- `interface QuestProgress`: `{ questEntryId: string; name: string; description?: string; currentStage: number; objectives: QuestObjective[]; rewards?: string[]; notes?: string; completed: boolean }`.

## 9. `persona.ts`

- `type TrackerCardColorMode = "default" | "chat" | "custom"`.
- `type TrackerCardPortraitStageBackground = "ambient" | "spotlight" | "soft" | "plain"`.
- `interface TrackerCardColorConfig`: all optional: `mode`, `displayEnabled`, `nameColor`, `nameColorOpacity`, `accentEnabled`, `dialogueColor`, `dialogueColorOpacity`, `surfaceEnabled`, `boxColor`, `boxColorOpacity`, `tintIntensity`, `materialBrightness`, `glowIntensity`, `contrastIntensity`, `portraitStageBackground`, `portraitFocusX`, `portraitFocusY`, `portraitZoom`.
- `interface PersonaAvatarCrop`: `{ srcX: number; srcY: number; srcWidth: number; srcHeight: number }`.
- `interface LegacyPersonaAvatarCrop`: `{ zoom: number; offsetX: number; offsetY: number; fullImage?: boolean }`.
- `type PersonaAvatarCropValue = PersonaAvatarCrop | LegacyPersonaAvatarCrop`.
- `interface AltDescription`: `{ id: string; label: string; content: string; active: boolean }`.
- `interface PersonaStatBar`: `{ name: string; value: number; max: number; color: string }`.
- `interface PersonaStatsConfig`: `{ enabled: boolean; bars: PersonaStatBar[] }`.
- `interface Persona`: `{ id: string; name: string; comment: string; description: string; personality: string; scenario: string; backstory: string; appearance: string; avatarPath: string | null; avatarCrop?: PersonaAvatarCropValue | null; isActive: boolean; nameColor: string; dialogueColor: string; boxColor: string; trackerCardColors?: TrackerCardColorConfig | string; personaStats?: PersonaStatsConfig; altDescriptions?: AltDescription[]; tags?: string[]; createdAt: string; updatedAt: string }`.

## 10. `character.ts`

- `interface CharacterCardV2`: `{ spec: "chara_card_v2"; spec_version: "2.0"; data: CharacterData }`.
- `interface CharacterData`: `{ name: string; description: string; personality: string; scenario: string; first_mes: string; mes_example: string; creator_notes: string; system_prompt: string; post_history_instructions: string; tags: string[]; creator: string; character_version: string; alternate_greetings: string[]; extensions: CharacterExtensions; character_book: CharacterBook | null }`.
- `interface CharacterExtensions`: `{ talkativeness: number; fav: boolean; world: string; depth_prompt: DepthPrompt; publicProfile?: CharacterPublicProfile; musicProfile?: CharacterMusicProfile; sceneBackgrounds?: CharacterSceneBackground[]; startsStaged?: boolean; backstory: string; appearance: string; nameColor?: string; dialogueColor?: string; speakerAliases?: string[]; boxColor?: string; rpgStats?: RPGStatsConfig; conversationStatus?: "online" | "idle" | "dnd" | "offline"; conversationAvatar?: ConversationAvatarOverride | null; [key: string]: unknown }`.
- `interface CharacterPublicProfile`: `{ displayName?: string; handle?: string; bio?: string; bannerImage?: string }`.
- `interface CharacterSceneBackground`: `{ background: string; name: string; keywords: string[] }`.
- `interface CharacterMusicFavoriteSong`: `{ title: string; artist?: string; url?: string }`.
- `interface CharacterMusicProfile`: `{ publicListeningEnabled?: boolean; favoriteGenres?: string[]; favoriteArtists?: string[]; favoriteSongs?: CharacterMusicFavoriteSong[]; vibeNotes?: string }`.
- `type ConversationAvatarMode = "default" | "hide" | "emoji" | "sprite" | "gallery"`.
- `interface ConversationAvatarOverride`: `{ mode: ConversationAvatarMode; value?: string | null }`.
- `interface RPGStatsConfig`: `{ enabled: boolean; attributes: Array<{ name: string; value: number }>; hp: { value: number; max: number } }`.
- `interface DepthPrompt`: `{ prompt: string; depth: number; role: "system" | "user" | "assistant" }`.
- `interface CharacterBook`: `{ name: string; description: string; scan_depth: number; token_budget: number; recursive_scanning: boolean; extensions: Record<string, unknown>; entries: CharacterBookEntry[] }`.
- `interface CharacterBookEntry`: `{ keys: string[]; content: string; extensions: Record<string, unknown>; enabled: boolean; insertion_order: number; case_sensitive: boolean; name: string; priority: number; id: number; comment: string; selective: boolean; secondary_keys: string[]; constant: boolean; position: "before_char" | "after_char" }`.
- `type CharacterMemoryPersistence = "character" | "chat"`.
- `type BehavioralEvidenceClass = "explicit" | "strongly_implied" | "tentative"`.
- `type BehavioralEvidenceField = "description" | "personality" | "scenario" | "backstory" | "first_mes" | "mes_example" | "system_prompt" | "post_history_instructions" | "character_book" | "user_override"`.
- `interface BehavioralClaimEvidence`: `{ field: BehavioralEvidenceField; quote: string }`.
- `interface CharacterBehavioralClaim`: `{ id: string; statement: string; evidenceClass: BehavioralEvidenceClass; evidence: BehavioralClaimEvidence[]; source: "generated" | "user_override" }`.
- `interface CharacterBehavioralInterpretation`: `{ version: number; sourceHash: string; status: "ready" | "pending" | "stale" | "failed"; enabled: boolean; claims: CharacterBehavioralClaim[]; regenerationRequested?: boolean; generatedAt?: string; generatorConnectionId?: string; lastError?: string }`.
- `interface Character`: `{ id: string; data: CharacterData; comment: string; avatarPath: string | null; spriteFolderPath: string | null; memoryPersistence?: CharacterMemoryPersistence; behavioralInterpretation?: CharacterBehavioralInterpretation; createdAt: string; updatedAt: string }`.
- `interface CharacterCardVersion`: `{ id: string; characterId: string; data: CharacterData; comment: string; avatarPath: string | null; avatarFilePath?: string | null; avatarFilename?: string | null; version: string; source: "manual" | "agent" | "command" | "restore" | string; reason: string; createdAt: string; pinned?: boolean }`.
- `interface CharacterGroup`: `{ id: string; name: string; description: string; avatarPath: string | null; characterIds: string[]; createdAt: string; updatedAt: string }`.
- `interface PersonaGroup`: `{ id: string; name: string; description: string; personaIds: string[]; createdAt: string; updatedAt: string }`.

## 11. `lorebook.ts`

- Exports `LorebookCategory`, `SelectiveLogic`, `LorebookRole`, `LorebookFilterMode`, `LorebookScopeMode`, `LorebookScope`, `LorebookMatchingSource`, `Lorebook`, `LorebookFolder`, `LorebookEntry`, `ActivationCondition`, `LorebookSchedule`, `LorebookEntryTimingState`, `LorebookActivationTraceStatus`, `LorebookActivationTraceReason`, `LorebookActivationTraceEntry`, `LorebookActivationTrace`, `QuestData`, `QuestStage`, `QuestObjective` matching all fields described in `engine-contracts-schemas.md` section 11 plus:
  - `LorebookEntryTimingState`: `{ lastActivatedAt: number | null; stickyCount: number; cooldownRemaining: number; delayRemaining: number }`
  - `LorebookActivationTraceStatus`: `"included" | "matched" | "skipped"`
  - `LorebookActivationTraceReason`: `"keyword_match" | "constant" | "sticky" | "semantic_match" | "primary_key_miss" | "secondary_key_miss" | "disabled" | "scope_filter" | "condition_miss" | "schedule_miss" | "timing_blocked" | "probability_failed" | "group_loser" | "budget_lorebook" | "budget_chat" | "budget_both" | "folder_disabled" | "empty_content" | "position_disabled" | "recursion_blocked" | "recursion_excluded" | "recursion_delayed" | "unscanned"`
  - `LorebookActivationTraceEntry`: `{ entryId: string; lorebookId: string; name: string; status: LorebookActivationTraceStatus; reason: LorebookActivationTraceReason; hint: string; matchedKeys: string[]; tokenEstimate: number; injection: { position: number; role: LorebookRole; depth: number; order: number }; timing?: LorebookEntryTimingState; probability?: { configured: number; roll: number | null; passed: boolean }; semanticScore?: number; recursive?: { depth: number; preventedByEntry: boolean } }`
  - `LorebookActivationTrace`: `{ entries: LorebookActivationTraceEntry[] }`
  - `QuestObjective`: `{ text: string; completed: boolean }`, `QuestStage`: `{ name: string; description: string; objectives: QuestObjective[]; completionTrigger: string }`, `QuestData`: `{ stages: QuestStage[]; currentStageIndex: number; completed: boolean; rewards: string[] }`.

## 12. `prompt.ts`

- Exports `PromptRole`, `InjectionPosition`, `WrapFormat`, `MarkerType`, `MarkerConfig`, `PromptPreset`, `PromptGroup`, `PromptSection`, `ChoiceVisibilityRule`, `ChoiceBlock`, `ChoiceOption`, `CustomThinkingTagPair`, `PromptVariableGroup`, `PromptVariableOption`, `GenerationParameters`, `BUILTIN_MARKERS`, `ChatMLMessage`.
- `PromptPreset`: `{ id: string; name: string; description: string; sectionOrder: string[]; groupOrder: string[]; variableGroups: PromptVariableGroup[]; variableValues: Record<string, string>; parameters: GenerationParameters; wrapFormat: WrapFormat; defaultChoices: Record<string, string | string[]>; isDefault: boolean; author: string; folderId: string | null; createdAt: string; updatedAt: string }`.
- `PromptGroup`: `{ id: string; presetId: string; name: string; parentGroupId: string | null; order: number; enabled: boolean; createdAt: string }`.
- `PromptSection`: `{ id: string; presetId: string; identifier: string; name: string; content: string; role: PromptRole; enabled: boolean; isMarker: boolean; groupId: string | null; markerConfig: MarkerConfig | null; injectionPosition: InjectionPosition; injectionDepth: number; injectionOrder: number; forbidOverrides: boolean }`.
- `ChoiceBlock`: `{ id: string; presetId: string; variableName: string; question: string; options: ChoiceOption[]; visibilityRule?: ChoiceVisibilityRule | null; multiSelect: boolean; separator: string; randomPick: boolean; createdAt: string }`.
- `GenerationParameters`: required `customThinkingTags: CustomThinkingTagPair[]` (not optional); `seed?: number` and `custom_params?: Record<string, unknown>` are the only optional fields.
- `BUILTIN_MARKERS` (`as const`): `MAIN: "main"`, `NSFW: "nsfw"`, `JAILBREAK: "jailbreak"`, `ENHANCE_DEFINITIONS: "enhanceDefinitions"`, `CHAR_DESCRIPTION: "charDescription"`, `CHAR_PERSONALITY: "charPersonality"`, `SCENARIO: "scenario"`, `PERSONA_DESCRIPTION: "personaDescription"`, `DIALOGUE_EXAMPLES: "dialogueExamples"`, `CHAT_HISTORY: "chatHistory"`, `WORLD_INFO_BEFORE: "worldInfoBefore"`, `WORLD_INFO_AFTER: "worldInfoAfter"`.
- `ChatMLMessage`: `{ role: PromptRole; content: string; contextKind?: "prompt" | "history" | "injection" | "summary" | "canonical_memory" | "story_projection" | "continuity_director" | "campaign" | "memory" | "memory_recall" | "lorebook" | "character" | "agent" | "directive" | "optional"; contextPriority?: number; contextSegments?: Array<{ role?: PromptRole; content: string; images?: string[]; contextKind?: ChatMLMessage["contextKind"]; contextPriority?: number; displayName?: string }>; displayName?: string; name?: string; characterId?: string; images?: string[]; providerMetadata?: Record<string, unknown> }`.

## 13. `tts.ts`

Uses `zod`.

- Exports `TTSSource` (`"openai" | "elevenlabs" | "pockettts"`), `TTSVoiceMode` (`"single" | "per-character"`), `TTSAudioFormat` (`"mp3" | "wav"`), `TTSVoiceAssignment` (`{ characterId: string, characterName: string, voice: string, deliveryTag: string }` with defaults `""` and `deliveryTag` max 80).
- `ELEVENLABS_TTS_LANGUAGE_OPTIONS` (`as const`): 75 entries starting with `{ code: "", label: "Auto detect" }` followed by 74 ISO codes in alphabetical-by-label order (`af` Afrikaans, `ar` Arabic, `hy` Armenian, `as` Assamese, `az` Azerbaijani, `be` Belarusian, `bn` Bengali, `bs` Bosnian, `bg` Bulgarian, `ca` Catalan, `ceb` Cebuano, `ny` Chichewa, `hr` Croatian, `cs` Czech, `da` Danish, `nl` Dutch, `en` English, `et` Estonian, `fil` Filipino, `fi` Finnish, `fr` French, `gl` Galician, `ka` Georgian, `de` German, `el` Greek, `gu` Gujarati, `ha` Hausa, `he` Hebrew, `hi` Hindi, `hu` Hungarian, `is` Icelandic, `id` Indonesian, `ga` Irish, `it` Italian, `ja` Japanese, `jv` Javanese, `kn` Kannada, `kk` Kazakh, `ky` Kirghiz, `ko` Korean, `lv` Latvian, `ln` Lingala, `lt` Lithuanian, `lb` Luxembourgish, `mk` Macedonian, `ms` Malay, `ml` Malayalam, `zh` Mandarin Chinese, `mr` Marathi, `ne` Nepali, `no` Norwegian, `ps` Pashto, `fa` Persian, `pl` Polish, `pt` Portuguese, `pa` Punjabi, `ro` Romanian, `ru` Russian, `sr` Serbian, `sd` Sindhi, `sk` Slovak, `sl` Slovenian, `so` Somali, `es` Spanish, `sw` Swahili, `sv` Swedish, `ta` Tamil, `te` Telugu, `th` Thai, `tr` Turkish, `uk` Ukrainian, `ur` Urdu, `vi` Vietnamese, `cy` Welsh).
- `ttsConfigSchema` (and `type TTSConfig = z.infer<typeof ttsConfigSchema>`):
  - `enabled: false`, `source: "openai"`, `baseUrl: "https://api.openai.com/v1"`, `voicesPath: ""`, `speechInputProvider: false`, `voiceCallThinkingSounds: true`, `sttModel: ""`, `apiKey: ""`, `voice: "alloy"`, `narratorVoiceEnabled: false`, `narratorVoice: ""`, `model: "tts-1"`, `audioFormat: "mp3"`, `requestTimeoutMs`: int `1000..1_800_000` default `60_000`, `speed`: `0.25..4.0` default `1.0`, `elevenLabsStability`: `0..1` default `0.5`, `elevenLabsLanguageCode`: string max 8 default `""`, `voiceMode: "single"`, `voiceAssignments`: array prefault `[]`, `npcDefaultVoicesEnabled: false`, `npcDefaultMaleVoices`: string[] prefault `[]`, `npcDefaultFemaleVoices`: string[] prefault `[]`, `autoplayRP/autoplayConvo/autoplayGame/autoplayStreaming/dialogueOnly/fanficSoundEffects: false`, `dialogueScope: enum ["all", "character"] default "all"`, `dialogueCharacterName: ""`.
- `TTS_API_KEY_MASK = "••••••"`.
- `interface TTSVoicesResponse`: `{ voices: string[]; voiceOptions?: Array<{ id: string; name: string; description?: string | null; previewUrl?: string | null; category?: string | null; labels?: Record<string, string | number | boolean | null> | null }>; fromProvider: boolean; fallback?: boolean; providerError?: string; providerErrorCode?: string; source: TTSSource }`.

## 14. `chat-preset.ts`

- Imports `ChatMode`, `ChatMetadata` from `./chat.js`.
- `interface ChatPresetSettings`: `{ connectionId?: string | null; promptPresetId?: string | null; metadata?: Partial<ChatMetadata> }`.
- `interface ChatPreset`: `{ id: string; name: string; mode: ChatMode; isDefault: boolean; default?: boolean; isActive: boolean; active?: boolean; settings: ChatPresetSettings; createdAt: string; updatedAt: string }`.
- `CHAT_PRESET_EXCLUDED_METADATA_KEYS: readonly string[]`: exact 30 keys (`roleplayWorkflowApplication`, `roleplayContinuityDirector`, `summary`, `summaryEntries`, `summaryPromptTemplates`, `activeSummaryPromptTemplateId`, `conversationSummary`, `daySummaries`, `weekSummaries`, `lastRoleplaySceneSummary`, `chatSummaryFingerprint`, `tags`, `spriteCharacterIds`, `spritePlacements`, `entryStateOverrides`, `groupScenarioOverride`, `groupScenarioText`, `sceneOriginChatId`, `sceneInitiatorCharId`, `sceneDescription`, `sceneScenario`, `sceneSystemPrompt`, `sceneRating`, `sceneStatus`, `sceneConversationContext`, `sceneRelationshipHistory`, `sceneBackground`, `activeSceneChatId`, `sceneBusyCharIds`, `scenePreviousConnectedChatId`, `activeLorebookIds` — 31 keys total).
- `CHAT_PRESET_INCLUDED_CHAT_KEYS: readonly string[] = ["connectionId", "promptPresetId"] as const`.

## 15. `chat.ts`

- Imports `GenerationGuideSource` from `../../shared/text/generation-guide.js`, `GenerationEvent`/`LegacyStreamProtocolEvent` from `./generation.js`, `LorebookActivationTrace` from `./lorebook.js`, `MemoryKind`/`MemoryStatus` from `./memory.js`, `RoleplayCampaignState` from `./roleplay-campaign.js`, `RoleplayContinuityDirectorState` from `./roleplay-continuity-director.js`, `RoleplayWorldTickState` from `./roleplay-world-tick.js`.
- Exports all chat/message/memory/snapshot types: `ChatMode`, `LegacyChatMode`, `GroupChatMode`, `GroupResponseOrder`, `MessageRole`, `SpriteSide`, `SpritePlacement`, `Chat`, `ChatFolder`, `DaySummaryEntry`, `WeekSummaryEntry`, `ChatSummaryPromptTemplate`, `ChatSummaryEntryKind`, `ChatSummaryEntryOrigin`, `ChatSummaryEntrySource`, `ChatSummaryEntry`, `RoleplayWorkflowApplicationFieldValue`, `RoleplayWorkflowApplicationChange`, `RoleplayWorkflowApplicationReceipt`, `ChatMemoryKind`, `ChatMemoryScopeType`, `ChatMemoryStatus`, `ChatMemoryChunk`, `ChatMetadata`, `Message`, `MessageAttachmentExtraValue`, `MessageAttachment`, `MessageMemoryCaptureStatus`, `MemoryCaptureSkipReason`, `MemoryCaptureSkip`, `MemoryCaptureNotCheckedReason`, `MemoryCaptureReport`, `MessageMemoryCaptureExtra`, `RoleplayQualityCorrectionExtra`, `MessageExtra`, `CharacterWebResearchGrant`, `CharacterWebResearchRequest`, `GenerationInfo`, `NormalizedTokenUsage`, `GenerationTurnUsage`, `GenerationPromptSnapshotMessage`, `GenerationPromptSnapshotInfo`, `GenerationContextAttributionSource`, `GenerationContextAttributionKind`, `GenerationContextAttributionStatus`, `GenerationContextAttributionItem`, `GenerationContextAttribution`, `GenerationPromptSnapshot`, `MessageSwipeExtra`, `MessageSwipe`, `GenerateRequest`, `StreamEvent`, `OocInfluence`, `ConversationNote`.
- `getEffectiveMemoryRecallEnabled(chatMode, metadata): boolean`:
  - Returns `false` for `"fanfic"` and `"trance"` unconditionally.
  - If `typeof metadata?.enableMemoryRecall === "boolean"`, returns that value.
  - Returns `true` for `"conversation"`, `"roleplay"`, `"visual_novel"`.
  - Otherwise returns `metadata?.sceneStatus === "active"`.
- Must retain every optional/required property on `ChatMetadata`, `Message`, `MessageExtra`, `ChatMemoryChunk`, `GenerationPromptSnapshot`, `MemoryCaptureSkipReason` (18 literals), `MemoryCaptureNotCheckedReason` (13 literals), `RoleplayWorkflowApplicationChange["field"]` (9 literals), and `GenerationContextAttributionKind` (11 literals) so all callers compile without casts.

## 16. `agent.ts`

- Exports `AgentPhase`, `AgentResultType` (20 literals), `AgentConfig`, `AgentResult`, `AgentDebugEntry`, `AgentContext`, `BUILT_IN_AGENT_IDS` (24 built-in IDs; MUST NOT include retired `NARRATIVE_CRAFT`, `PROSE_GUARDIAN`, `DIRECTOR`, `SECRET_PLOT_DRIVER`), `AgentCategory` (`"writer" | "tracker" | "misc"`), `AgentChatMode` (`"conversation" | "roleplay" | "visual_novel"`), `BuiltInAgentMeta`, `BUILT_IN_AGENTS` (all 24 built-in agents with `credit: "Marinara Dev Team"` for compatibility with recorded AgentEditor fixtures, `defaultInjectAsSection: true` on `world-state`, `quest`, `character-tracker`, `persona-stats`, `custom-tracker`; `modeAllowlist: ["conversation"]` on `schedule-planner`, `response-orchestrator`, `autonomous-messenger`; `modeAllowlist: ["roleplay", "visual_novel"]` on `cyoa`; `music-dj` named `"Music Player"`).
- Mode & active-agent helpers:
  - Retired narrative IDs (`"narrative-craft"`, `"prose-guardian"`, `"director"`, `"secret-plot-driver"`) are always stripped/unavailable across all modes (both bare and `builtin:`-prefixed).
  - Agent-free modes: `"fanfic"` and `"trance"` always return `false` / `[]` / empty `Set`.
  - `chatAgentsEnabled(metadata)`: returns `false` if `metadata.enableAgents` is `false` or string `"false"|"0"|"no"|"off"` (case-insensitive trimmed), accepting either an object or JSON string; otherwise `true`.
  - `isBuiltInAgentAvailableInChatMode(mode, agentId)`: canonicalizes `builtin:` prefix (without remapping `"spotify"` → `"music-dj"`, so unknown IDs like `"spotify"` return `true` as non-built-in in roleplay while retired IDs return `false`), checks agent-free mode, checks `modeAllowlist` (treating `"visual_novel"` as `"roleplay"`), and in `"conversation"` allows only `{ "schedule-planner", "response-orchestrator", "autonomous-messenger", "illustrator", "music-dj" }` among built-ins.
  - `isBuiltInAgentHiddenFromChatSettingsPicker(mode, agentId)`: hidden if unavailable, or in `"roleplay"` if in `{ "prompt-reviewer", "schedule-planner", "response-orchestrator", "autonomous-messenger" }`.
  - `enabledChatAgentIds(metadata, mode)` / `enabledChatAgentIdSet(metadata, mode)`: returns deduplicated canonical active IDs from `metadata.activeAgentIds`, remapping legacy `"spotify"` / `"builtin:spotify"` → `"music-dj"` and filtering by `isBuiltInAgentAvailableInChatMode`. Returns `[]` if `!chatAgentsEnabled(metadata)` or agent-free mode.
  - `filterAgentIdsForChatMode(agentIds, mode)`: canonicalizes and filters an iterable into a `Set<string>` (empty for agent-free modes).
- Defaults & tools:
  - `BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS`: `{ illustrator: 5, "lorebook-keeper": 8, "card-evolution-auditor": 8, "chat-summary": 5 }`.
  - `DEFAULT_AGENT_CONTEXT_SIZE = 5`, `DEFAULT_AGENT_MAX_TOKENS = 4096`, `MIN_AGENT_MAX_TOKENS = 128`, `MAX_AGENT_MAX_TOKENS = 32768`.
  - `getDefaultBuiltInAgentSettings(agentType)`: starts with `{ maxTokens: 4096 }`; adds `injectAsSection: true` if built-in has `defaultInjectAsSection`; adds `runInterval` from `BUILT_IN_AGENT_RUN_INTERVAL_DEFAULTS`; adds `useChatActiveLorebooks: true` for `"knowledge-retrieval"` and `"knowledge-router"`.
  - `DEFAULT_AGENT_TOOLS`: maps all 24 built-in IDs (`world-state`, `quest`, `character-tracker`, `persona-stats`, `custom-tracker` → `["update_game_state"]`; `continuity`, `lorebook-keeper`, `knowledge-retrieval` → `["search_lorebook"]`; `expression` → `["set_expression"]`; `combat` → `["roll_dice", "update_game_state"]`; `music-dj` → `["music_get_current_playback", "music_resolve_candidates", "music_play", "music_set_volume", "music_feedback"]`; all others → `[]`).
  - `EDITABLE_CHARACTER_CARD_FIELDS` (10 fields), `EditableCharacterCardField`, `CharacterCardFieldUpdate`, `CharacterCardUpdateResult`, `LorebookUpdateResult`, `ToolParameterSchema`, `ToolParameterProperty`, `ToolDefinition`, `ToolCall`, `ToolResult`, `CustomTool`, `AgentToolConfig`.
  - `BUILT_IN_TOOLS: ToolDefinition[]`: all 15 built-in tool definitions (`roll_dice`, `update_game_state`, `set_expression`, `trigger_event`, `search_lorebook`, `save_lorebook_entry`, `read_chat_summary`, `append_chat_summary`, `read_chat_variable`, `write_chat_variable`, `music_get_current_playback`, `music_resolve_candidates`, `music_play`, `music_set_volume`, `music_feedback`) with their exact parameter names, types, enums, and required lists.

---

## Appendix A: Exact Public Contract Field Tables (`chat.ts`, `agent.ts`)

### `chat.ts` Required Fields

- Primitive types: `ChatMode = "conversation" | "roleplay" | "fanfic" | "trance"`, `LegacyChatMode = "visual_novel"`, `GroupChatMode = "merged" | "individual"`, `GroupResponseOrder = "sequential" | "smart" | "manual"`, `MessageRole = "user" | "assistant" | "system" | "narrator"`, `SpriteSide = "left" | "right"`, `SpritePlacement = { x: number; y: number }`.
- `Chat`: `id`, `name`, `mode: ChatMode`, `characterIds: string[]`, `groupId: string | null`, `personaId: string | null`, `promptPresetId: string | null`, `connectionId: string | null`, `connectedChatId: string | null`, `ownerChatId?: string | null`, `folderId: string | null`, `sortOrder: number`, `createdAt: string`, `updatedAt: string`, `metadata: ChatMetadata`, `memories?: ChatMemoryChunk[]`.
- `ChatFolder`: `id`, `name`, `mode: ChatMode`, `color`, `sortOrder: number`, `collapsed: boolean`, `createdAt`, `updatedAt`.
- `DaySummaryEntry` & `WeekSummaryEntry`: `{ summary: string; keyDetails: string[] }`.
- `ChatSummaryPromptTemplate`: `{ id: string; name: string; prompt: string }`.
- `ChatSummaryEntry`: `{ id: string; kind: "rolling"; origin: "manual" | "automated" | "legacy"; title: string; content: string; enabled: boolean; sourceMode: "all" | "last" | "range" | "agent"; messageCount?: number; rangeStartIndex?: number; rangeEndIndex?: number; messageIds?: string[]; promptTemplateId?: string | null; tokenEstimate: number; createdAt: string; updatedAt: string }`.
- `RoleplayWorkflowApplicationFieldValue`: `string | number | boolean | null | undefined | string[] | Record<string, string | null> | Record<string, number>`.
- `RoleplayWorkflowApplicationChange`: `{ itemIds: string[]; field: "promptPresetId" | "metadata.enableMemoryRecall" | "metadata.enableAgents" | "metadata.activeAgentIds" | "metadata.agentConnectionOverrides" | "metadata.agentRunIntervalOverrides" | "metadata.roleplayContinuityDirector.enabled" | "metadata.roleplayContinuityDirector.refreshMode" | "metadata.roleplayContinuityDirector.refreshEveryAssistantTurns"; before: RoleplayWorkflowApplicationFieldValue; after: RoleplayWorkflowApplicationFieldValue }`.
- `RoleplayWorkflowApplicationReceipt`: `{ profileId: string; profileVersion: number; appliedAt: string; selectedItemIds: string[]; changes: RoleplayWorkflowApplicationChange[] }`.
- `ChatMemoryKind`: `"episode" | "transcript" | "manual" | "imported" | "command" | "character" | "scene_event" | "scene_summary" | "summary" | "correction"`.
- `ChatMemoryScopeType`: `"chat" | "character" | "scene"`.
- `ChatMemoryStatus`: `"active" | "deleted" | "wrong" | "superseded"`.
- `ChatMemoryChunk`: required `id`, `chatId`, `content`, `messageCount: number`, `firstMessageAt: string`, `lastMessageAt: string`, `createdAt: string`, `hasEmbedding: boolean`; optional `canonicalMemoryVersion?: number`, `memoryKind?: ChatMemoryKind`, `scopeType?: ChatMemoryScopeType`, `scopeId?: string | null`, `legacySourceLane?: string | null`, `legacySourceId?: string | null`, `migratedAt?: string | null`, `sceneChatId?: string | null`, `status?: ChatMemoryStatus`, `pinned?: boolean`, `userEdited?: boolean`, `correctedByMemoryId?: string | null`, `correctionOfMemoryId?: string | null`, `deletedAt?: string | null`, `restoredAt?: string | null`, `correctedAt?: string | null`, `supersededAt?: string | null`, `supersededByMemoryId?: string | null`, `lastRecalledAt?: string | null`, `lastUsedAt?: string | null`, `recallCount?: number`, `confidence?: number | null`, `creationReason?: string | null`, `messageIds?: string[]`, `firstMessageId?: string | null`, `lastMessageId?: string | null`, `updatedAt?: string | null`, `cleanupBatchId?: string | null`, `cleanupSourceIds?: string[]`, `cleanupAppliedAt?: string | null`, `automaticLineage?: boolean`, `cleanupPreviousStatus?: ChatMemoryStatus | null`, `cleanupPreviousUpdatedAt?: string | null`, `cleanupSupersededByBatchId?: string | null`, `source?: string`, `sourceChatId?: string | null`, `commandMemoryKey?: string`, `target?: string`, `targetCharacterName?: string`, `targetCharacterId?: string | null`, `embedding?: number[] | null`, `embeddingStatus?: "vectorized" | "pending" | "missing" | "unavailable"`, `embeddingSource?: "provider" | "lexical" | string`, `embeddingConnectionId?: string | null`, `embeddingModel?: string | null`.
- `ChatMetadata` (includes `[key: string]: unknown`): required `summary: string | null`, `tags: string[]`, `agentOverrides: Record<string, boolean>`, `activeAgentIds: string[]`, `activeToolIds: string[]`, `presetChoices: Record<string, string | string[]>`; optional `characterWebAccessEnabled?: boolean`, `characterWebResearchPolicy?: "ask" | "always"`, `characterWebResearchPresentation?: "quiet" | "visible"`, `characterWebResearchGrant?: CharacterWebResearchGrant | null`, `visionConnectionId?: string | null`, `summaryEntries?: ChatSummaryEntry[]`, `summaryContextSize?: number`, `summaryPromptTemplates?: ChatSummaryPromptTemplate[]`, `activeSummaryPromptTemplateId?: string | null`, `generationProfileMode?: "recommended" | "custom"`, `pinned?: boolean`, `agentConnectionOverrides?: Record<string, string | null>`, `agentRunIntervalOverrides?: Record<string, number>`, `roleplayWorkflowApplication?: RoleplayWorkflowApplicationReceipt | null`, `enableAgents?: boolean`, `lorebookKeeperTargetLorebookId?: string | null`, `lorebookKeeperReadBehindMessages?: number`, `lorebookKeeperReviewRequired?: boolean`, `toolSelectionMode?: "explicit" | "all"`, `agentVariables?: Record<string, string>`, `groupChatMode?: GroupChatMode`, `groupSpeakerNamesInHistory?: boolean`, `groupResponseOrder?: GroupResponseOrder`, `inactiveCharacterIds?: string[]`, `groupTurnPromptEnabled?: boolean`, `spriteCharacterIds?: string[]`, `spriteDisplayModes?: Array<"expressions" | "full-body">`, `expressionAvatarsEnabled?: boolean`, `spritePosition?: SpriteSide`, `spriteScale?: number`, `spriteOpacity?: number`, `spritePlacements?: Record<string, SpritePlacement>`, `groupScenarioOverride?: boolean`, `groupScenarioText?: string`, `showInjectionsPanel?: boolean`, `manualTrackers?: boolean`, `enableMemoryRecall?: boolean`, `enableCanonicalMemoryRecall?: boolean`, `enableStoryConsolidation?: boolean`, `automaticRoleplayQualityCorrection?: boolean`, `roleplayContinuityDirector?: RoleplayContinuityDirectorState`, `roleplayCampaign?: RoleplayCampaignState`, `roleplayWorldTick?: RoleplayWorldTickState`, `canonicalMemoryRecallTokenBudget?: number | null`, `memoryRecallTokenBudget?: number | null`, `memoryRecallReadBehindMessages?: number`, `discordWebhookUrl?: string`, `entryStateOverrides?: Record<string, { ephemeral?: number | null; enabled?: boolean }>`, `entryTimingStates?: Record<string, import("./lorebook.js").LorebookEntryTimingState>`, `lorebookTokenBudget?: number | null`, `excludePastReasoning?: boolean`, `showInlineReasoning?: boolean`, `appliedChatPresetId?: string | null`, `impersonatePrompt?: string | null`, `showInputTranslateButton?: boolean`, `roleplayDmCommandsEnabled?: boolean`, `roleplayDmThread?: boolean`, `dmOriginChatId?: string | null`, `dmTargetCharacterId?: string | null`, `narratorStyleInstructions?: string | null`, `autonomousUnreadCount?: number`, `autonomousUnreadCharacterIds?: string[]`, `autonomousUnreadAt?: string | null`, `conversationSchedulesEnabled?: boolean`, `characterCommands?: boolean`, `characterSchedules?: Record<string, unknown>`, `scheduleWeekStart?: string`, `customSystemPrompt?: string | null`, `selfiePrompt?: string | null`, `selfiePositivePrompt?: string`, `selfieNegativePrompt?: string`, `selfieUseAvatarReferences?: boolean`, `unpromptedPhotoFrequency?: Record<string, "never" | "rare" | "sometimes">`, `voiceNoteFrequency?: Record<string, "never" | "rare" | "sometimes">`, `fanfic?: import("./fanfic.js").FanficState | null`, `fanficComment?: import("./fanfic.js").FanficCommentThread`, `trance?: import("./trance.js").TranceState | null`, `daySummaries?: Record<string, DaySummaryEntry>`, `weekSummaries?: Record<string, WeekSummaryEntry>`, `dayRolloverHour?: number`, `summaryTailMessages?: number`, `scopedRegexMode?: "disabled" | "exclusive" | "chat"`, `cardCssMode?: "disabled" | "exclusive" | "chat"`.
- `Message`: `{ id: string; chatId: string; role: MessageRole; characterId: string | null; content: string; activeSwipeIndex: number; swipeCount?: number; rowid?: number; createdAt: string; extra: MessageExtra }`.
- `MessageAttachmentExtraValue = string | number | boolean | null | undefined`; `MessageAttachment`: optional nullable `type`, `url`, `data`, `imageUrl`, `filePath`, `filename`, `name`, `prompt`, `galleryId`, plus `[key: string]: MessageAttachmentExtraValue`.
- `MessageMemoryCaptureStatus = "processing" | "retryable" | "failed" | "completed" | "skipped"`.
- `MemoryCaptureSkipReason`: `"malformed_response" | "malformed_candidate" | "over_limit" | "unknown_kind" | "empty_content" | "too_long" | "unknown_evidence" | "no_source_rows" | "unknown_source_row" | "unknown_reference_row" | "evidence_mismatch" | "not_in_cited_rows" | "unknown_supersedes" | "wording_uncorrected" | "verifier_rejected" | "verifier_unusable" | "low_value" | "duplicate"`.
- `MemoryCaptureSkip`: `{ reason: MemoryCaptureSkipReason; kind?: string; content?: string; afterCorrection?: boolean }`.
- `MemoryCaptureNotCheckedReason`: `"no_reply_text" | "enqueue_failed" | "missing_source_snapshot" | "source_message_deleted" | "source_chat_changed" | "source_role_changed" | "source_content_changed" | "source_character_changed" | "transcript_changed" | "configuration_error" | "out_of_credit" | "route_unavailable" | "provider_error"`.
- `MemoryCaptureReport`: `{ version: 1; proposed: number; saved: number; savedInactive: number; corrected: number; skippedTotal: number; skipped: MemoryCaptureSkip[]; transcript: "saved" | "low_value" | "none" }`.
- `MessageMemoryCaptureExtra`: `{ status: MessageMemoryCaptureStatus; jobId: string; sourceMessageIds: string[]; attempts?: number; nextAttemptAt?: string | null; failureCategory?: "capture_unavailable"; notCheckedReason?: MemoryCaptureNotCheckedReason | null; report?: MemoryCaptureReport | null; updatedAt?: string; completedAt?: string; capture?: { operation: "created" | "updated"; memory: { id: string; content: string } }; consequences?: { status?: "completed" | "skipped"; skipReason?: "llm_gateway_unavailable"; affected: Array<{ operation: "created" | "updated" | "superseded"; memory: { id: string; kind: MemoryKind; status: MemoryStatus; content: string } }> } }`.
- `RoleplayQualityCorrectionExtra`: `{ source: "focused_editor_audit" | "deterministic_craft_repair"; reasons: Array<"agency" | "continuity" | "repetition" | "pacing" | "malformed">; evidence: string[]; durationMs: number; originalContent?: string; correctedContent?: string; edits?: Array<{ before: string; after: string; reason: "agency" | "continuity" | "repetition" | "pacing" | "malformed" }> }`.
- `MessageExtra`: required `displayText: string | null`, `isGenerated: boolean`, `tokenCount: number | null`, `generationInfo: GenerationInfo | null`; optional `generationInterrupted?: { reason: "idle_timeout" | "incomplete_stream" | "length" | "transport"; message: string } | null`, `characterWebResearchRequest?: CharacterWebResearchRequest | null`, `characterWebResearchSources?: Array<{ title: string; url: string }> | null`, `isConversationStart?: boolean`, `thinking?: string | null`, `reasoning?: string | null`, `reasoning_content?: string | null`, `attachments?: MessageAttachment[] | null`, `memoryCapture?: MessageMemoryCaptureExtra | null`, `roleplayQualityCorrection?: RoleplayQualityCorrectionExtra | null`, `spriteExpressions?: Record<string, string> | null`, `cyoaChoices?: Array<{ label: string; text: string }> | null`, `personaSnapshot?: { personaId: string; name: string; avatarUrl?: string | null; avatarFilePath?: string | null; avatarFilename?: string | null; avatarCrop?: string | null; nameColor?: string | null; dialogueColor?: string | null; boxColor?: string | null } | null`, `hiddenFromUser?: boolean`, `hiddenFromAI?: boolean`, `contextInjections?: Array<{ agentType: string; agentName?: string; text: string }> | null`, `chatSummaryFingerprint?: string | null`, `generationReplay?: { impersonate?: true; userMessage?: string | null; generationGuide?: string | null; generationGuideSource?: GenerationGuideSource | null; impersonatePresetId?: string | null; impersonateConnectionId?: string | null; impersonateBlockAgents?: boolean; impersonatePromptTemplate?: string | null } | null`, `generationPromptSnapshot?: GenerationPromptSnapshot | null`, `generationPromptSnapshotsBySwipe?: Record<string, GenerationPromptSnapshot>`.
- `CharacterWebResearchGrant`: `{ id: string; query: string; allowedDomains: string[]; requestMessageId: string; grantedAt: string; expiresAt: string }`.
- `CharacterWebResearchRequest`: `{ query: string; reason: string; allowedDomains: string[]; status?: "pending" | "approved" | "researching" | "completed" | "failed" | "declined"; failureMessage?: string | null }`.
- `GenerationInfo`: `{ model: string; provider: string; temperature: number | null; tokensPrompt: number | null; tokensCompletion: number | null; tokensCachedPrompt?: number | null; tokensCacheWritePrompt?: number | null; durationMs: number | null; finishReason: string | null; turnUsage?: GenerationTurnUsage | null }`.
- `NormalizedTokenUsage`: `{ promptTokens: number | null; completionTokens: number | null; cachedPromptTokens: number | null; cacheWritePromptTokens: number | null; totalTokens: number | null }`.
- `GenerationTurnUsage`: `{ main: NormalizedTokenUsage; agents: { totalTokens: number; resultCount: number }; totalTokens: number | null }`.
- `GenerationPromptSnapshotMessage`: `{ role: "system" | "user" | "assistant" | "tool"; content: string; name?: string; images?: string[]; tool_call_id?: string; tool_calls?: unknown; [key: string]: unknown }`.
- `GenerationPromptSnapshotInfo`: `model?: string`, `provider?: string` (not nullable), plus optional nullable `temperature`, `maxTokens`, `topP`, `topK`, `frequencyPenalty`, `presencePenalty`, `showThoughts`, `reasoningEffort`, `verbosity`, `serviceTier`, `assistantPrefill`, `tokensPrompt`, `tokensCompletion`, `tokensCachedPrompt`, `tokensCacheWritePrompt`, `durationMs`, `finishReason`.
- `GenerationContextAttributionSource`: `"saved_snapshot" | "best_effort_reconstruction"`.
- `GenerationContextAttributionKind`: `"chat_history" | "chat_summary" | "memory_recall" | "story_projection" | "continuity_director" | "campaign" | "behavioral_example" | "lorebook" | "knowledge_retrieval" | "knowledge_router" | "agent_injection"`.
- `GenerationContextAttributionStatus`: `"considered" | "injected" | "redacted" | "skipped"`.
- `GenerationContextAttributionItem`: `{ kind: GenerationContextAttributionKind; label: string; status: GenerationContextAttributionStatus; sourceId?: string | null; sourceCollection?: string | null; parentSourceId?: string | null; snippet?: string | null; metadata?: Record<string, unknown> | null }`.
- `GenerationContextAttribution`: `{ source: GenerationContextAttributionSource; items: GenerationContextAttributionItem[] }`.
- `GenerationPromptSnapshot`: `{ messages: GenerationPromptSnapshotMessage[]; previewMessages?: GenerationPromptSnapshotMessage[]; previewMessageRefs?: Array<{ messageIndex: number } | { message: GenerationPromptSnapshotMessage }>; parameters: Record<string, unknown>; generationProfile?: { profileId: string; profileVersion: number; source: "recommended" | "provider-neutral-fallback"; rationale: string; effectiveValues: Record<string, unknown> } | null; tools?: unknown[] | null; generationInfo?: GenerationPromptSnapshotInfo | null; promptPresetId?: string | null; lorebookActivationTrace?: LorebookActivationTrace; contextAttribution?: GenerationContextAttribution | null; contextFitDecision?: { removedMessages: Array<{ contextKind: string; displayName?: string; estimatedTokens: number }>; truncatedMessages: Array<{ contextKind: string; removedEstimatedTokens: number }>; originalEstimatedTokens: number; fittedEstimatedTokens: number; inputBudgetTokens: number; softLimitTokens?: number; softLimitFallbackUsed?: boolean } | null; createdAt?: string }`.
- `MessageSwipeExtra = Partial<MessageExtra> & Record<string, unknown>`.
- `MessageSwipe`: `{ id: string; messageId: string; index: number; content: string; characterId?: string | null; createdAt: string; extra?: MessageSwipeExtra }`.
- `GenerateRequest`: `{ chatId: string; userMessage: string | null; regenerateMessageId: string | null; connectionId: string | null }`.
- `StreamEvent = GenerationEvent | LegacyStreamProtocolEvent`.
- `OocInfluence`: `{ id: string; sourceChatId: string; targetChatId: string; content: string; anchorMessageId: string; consumed: boolean; createdAt: string }`.
- `ConversationNote`: `{ id: string; sourceChatId: string; targetChatId: string; content: string; anchorMessageId: string; createdAt: string }`.

### `agent.ts` Required Fields & Built-In Tool Parameters

- `BUILT_IN_AGENT_IDS` (exact 24 entries):
  - `WORLD_STATE: "world-state"`, `CONTINUITY: "continuity"`, `EXPRESSION: "expression"`, `ECHO_CHAMBER: "echo-chamber"`, `QUEST: "quest"`, `ILLUSTRATOR: "illustrator"`, `LOREBOOK_KEEPER: "lorebook-keeper"`, `CARD_EVOLUTION_AUDITOR: "card-evolution-auditor"`, `PROMPT_REVIEWER: "prompt-reviewer"`, `COMBAT: "combat"`, `BACKGROUND: "background"`, `CHARACTER_TRACKER: "character-tracker"`, `PERSONA_STATS: "persona-stats"`, `HTML: "html"`, `CHAT_SUMMARY: "chat-summary"`, `MUSIC_DJ: "music-dj"`, `EDITOR: "editor"`, `KNOWLEDGE_RETRIEVAL: "knowledge-retrieval"`, `KNOWLEDGE_ROUTER: "knowledge-router"`, `SCHEDULE_PLANNER: "schedule-planner"`, `RESPONSE_ORCHESTRATOR: "response-orchestrator"`, `AUTONOMOUS_MESSENGER: "autonomous-messenger"`, `CUSTOM_TRACKER: "custom-tracker"`, `CYOA: "cyoa"`.
- `BUILT_IN_AGENTS` (exact 24 definitions, all `enabledByDefault: false`, `credit: "Marinara Dev Team"`):
  - `continuity` ("Continuity Checker", `post_processing`, `writer`)
  - `echo-chamber` ("Echo Chamber", `parallel`, `misc`)
  - `prompt-reviewer` ("Prompt Reviewer", `pre_generation`, `writer`)
  - `world-state` ("World State", `post_processing`, `tracker`, `defaultInjectAsSection: true`)
  - `expression` ("Expression Engine", `post_processing`, `tracker`)
  - `quest` ("Quest Tracker", `post_processing`, `tracker`, `defaultInjectAsSection: true`)
  - `background` ("Background", `post_processing`, `tracker`)
  - `character-tracker` ("Character Tracker", `post_processing`, `tracker`, `defaultInjectAsSection: true`)
  - `persona-stats` ("Persona Stats", `post_processing`, `tracker`, `defaultInjectAsSection: true`)
  - `custom-tracker` ("Custom Tracker", `post_processing`, `tracker`, `defaultInjectAsSection: true`)
  - `illustrator` ("Illustrator", `post_processing`, `misc`)
  - `lorebook-keeper` ("Lorebook Keeper", `post_processing`, `misc`)
  - `card-evolution-auditor` ("Card Evolution Auditor", `post_processing`, `tracker`)
  - `combat` ("Combat", `parallel`, `misc`)
  - `html` ("Immersive HTML", `pre_generation`, `misc`)
  - `chat-summary` ("Automated Chat Summary", `post_processing`, `misc`)
  - `music-dj` ("Music Player", `post_processing`, `misc`)
  - `editor` ("Consistency Editor", `post_processing`, `writer`)
  - `knowledge-retrieval` ("Knowledge Retrieval", `pre_generation`, `writer`)
  - `knowledge-router` ("Knowledge Router", `pre_generation`, `writer`)
  - `schedule-planner` ("Schedule Planner", `pre_generation`, `tracker`, `modeAllowlist: ["conversation"]`)
  - `response-orchestrator` ("Response Orchestrator", `pre_generation`, `misc`, `modeAllowlist: ["conversation"]`)
  - `autonomous-messenger` ("Autonomous Messenger", `parallel`, `misc`, `modeAllowlist: ["conversation"]`)
  - `cyoa` ("CYOA Choices", `post_processing`, `misc`, `modeAllowlist: ["roleplay", "visual_novel"]`)
- `EDITABLE_CHARACTER_CARD_FIELDS = ["description", "personality", "scenario", "first_mes", "mes_example", "creator_notes", "system_prompt", "post_history_instructions", "backstory", "appearance"] as const`.
- `EditableCharacterCardField = (typeof EDITABLE_CHARACTER_CARD_FIELDS)[number]`.
- `CharacterCardFieldUpdate`: `{ characterId: string; action: "update"; field: EditableCharacterCardField; oldText: string; newText: string; reason: string }`.
- `CharacterCardUpdateResult`: `{ updates: CharacterCardFieldUpdate[] }`.
- `LorebookUpdateResult`: `{ action: "create" | "update" | "delete"; lorebookId: string; entryId?: string; entry?: { name: string; content: string; keys: string[]; tag?: string } }`.
- `ToolParameterProperty`: `{ type: "string" | "number" | "boolean" | "array" | "object"; description?: string; enum?: string[]; items?: ToolParameterProperty; default?: unknown }`.
- `ToolParameterSchema`: `{ type: "object" | "string" | "number" | "boolean" | "array"; description?: string; properties?: Record<string, ToolParameterProperty>; required?: string[]; items?: ToolParameterProperty }`.
- `ToolDefinition`: `{ name: string; description: string; parameters: ToolParameterSchema }`.
- `ToolCall`: `{ id: string; name: string; arguments: Record<string, unknown> }`.
- `ToolResult`: `{ toolCallId: string; name: string; result: string; success: boolean }`.
- `CustomTool`: `{ id: string; name: string; description: string; parametersSchema: ToolParameterSchema; executionType: "webhook" | "static"; webhookUrl: string | null; staticResult: string | null; enabled: boolean; createdAt: string; updatedAt: string }`.
- `AgentToolConfig`: `{ tools: ToolDefinition[]; maxCallsPerTurn: number; parallelCalls: boolean }`.
- `AgentConfig`: `id`, `type`, `name`, `description`, `credit`, `phase: AgentPhase`, `enabled: boolean`, `connectionId: string | null`, `promptTemplate: string`, `settings: Record<string, unknown>`, `tools: ToolDefinition[]`, `toolConfig: AgentToolConfig | null`, `createdAt`, `updatedAt`.
- `AgentResult`: `agentId`, `agentType`, `type: AgentResultType`, `data: unknown`, `tokensUsed: number`, `durationMs: number`, `success: boolean`, `error: string | null`.
- `AgentDebugEntry`: `level?: "debug" | "info" | "warn" | "error"`, `phase: string`, `message?: string`, `args?: unknown[]`, `agents?: Array<{ type: string; name: string; model: string; maxTokens: number }>`, `results?: AgentResult[]`, `toolCall?: { name: string; arguments: string; allowed: boolean }`, `toolResult?: { name: string; result: string; success: boolean }`, `batchMaxTokens?: number`, `timestamp: number`.
- `AgentContext`: `chatId`, `chatMode`, `recentMessages: Array<{ role: string; content: string; characterId?: string; gameState?: import("./tracker-state.js").TrackerState | null }>`, `mainResponse: string | null`, `mainResponseCharacterId?: string | null`, `gameState: import("./tracker-state.js").TrackerState | null`, `characters: Array<{ id: string; name: string; description: string; avatarUrl?: string; avatarFilePath?: string; avatarFilename?: string; personality?: string; scenario?: string; creatorNotes?: string; systemPrompt?: string; backstory?: string; appearance?: string; mesExample?: string; firstMes?: string; postHistoryInstructions?: string }>`, `persona: { name: string; description: string; avatarUrl?: string; avatarFilePath?: string; avatarFilename?: string; personality?: string; backstory?: string; appearance?: string; scenario?: string; personaStats?: { enabled: boolean; bars: Array<{ name: string; value: number; max: number; color: string }> }; rpgStats?: { enabled: boolean; attributes: Array<{ name: string; value: number }>; hp: { value: number; max: number } } } | null`, `memory: Record<string, unknown>`, `debugSink?: (entry: Omit<AgentDebugEntry, "timestamp"> & { timestamp?: number }) => void`, `activatedLorebookEntries: Array<{ id: string; name: string; content: string; tag: string; matchedKeys?: string[]; keys?: string[]; secondaryKeys?: string[] }> | null`, `writableLorebookIds: string[] | null`, `chatSummary: string | null`, `preGenInjections?: Array<{ agentType: string; agentName?: string; text: string }>`, `parallelResults?: AgentResult[]`, `streaming?: boolean`, `debugMode?: boolean`, `signal?: AbortSignal`.
- `BUILT_IN_TOOLS` (15 tools, exact names + parameter keys + required):
  1. `roll_dice`: `notation` (string, req), `reason` (string)
  2. `update_game_state`: `type` (enum `stat_change|inventory_add|inventory_remove|quest_update|location_change|time_advance`, req), `target` (string, req), `key` (string, req), `value` (string, req), `description` (string)
  3. `set_expression`: `characterName` (string, req), `expression` (string, req)
  4. `trigger_event`: `eventType` (enum `npc_entrance|npc_exit|quest_start|quest_complete|scene_change|combat_start|combat_end|revelation|custom`, req), `description` (string, req), `involvedCharacters` (array of string)
  5. `search_lorebook`: `query` (string, req), `category` (string)
  6. `save_lorebook_entry`: `name` (string, req), `content` (string, req), `description` (string), `keys` (array of string), `tag` (string), `mode` (enum `create|replace|append`)
  7. `read_chat_summary`: `{}` (no required)
  8. `append_chat_summary`: `text` (string, req)
  9. `read_chat_variable`: `key` (string, req)
  10. `write_chat_variable`: `key` (string, req), `value` (string, req)
  11. `music_get_current_playback`: `{}` (no required)
  12. `music_resolve_candidates`: `mood` (string), `query` (string), `energy` (enum `low|medium|high`), `vocals` (enum `instrumental|vocals|either`)
  13. `music_play`: `videoId` (string, req), `title` (string), `channel` (string), `durationSeconds` (number), `thumbnailUrl` (string), `score` (number), `reason` (string)
  14. `music_set_volume`: `volume` (number, req), `reason` (string)
  15. `music_feedback`: `action` (enum `play|skip|like|dislike`, req), `videoId` (string, req)
