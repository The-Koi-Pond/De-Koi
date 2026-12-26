# Chat Settings Drawer: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the per-chat settings drawer (`ChatSettingsDrawer`) previously implemented in `src/features/modes/shared/chat-ui/components/ChatSettingsDrawer.tsx`. It is the only input the builder uses. It describes behavior, mode gates, contracts, neighbor reuse, state/save flows, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/shared/chat-ui/components/ChatSettingsDrawer.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/shared/chat-ui/components/chat-settings/` (for example: `index.ts`, `ChatSettingsDrawer.tsx`, `chat-settings-helpers.ts`, `CharactersSection.tsx`, `PersonaSection.tsx`, `GroupChatSection.tsx`, `AutonomousMessagingSection.tsx`, `CommandsSection.tsx`, `ConnectedChatsSection.tsx`, `LorebooksSection.tsx`, `AgentsSection.tsx`, `ExpressionSpritesCard.tsx`, `LorebookKeeperCard.tsx`, `AgentSettingsModal.tsx`, `MemoryRecallSection.tsx`, `AutomaticSummarizationSection.tsx`, `FunctionCallingSection.tsx`, `TranslationSection.tsx`, `ChatSafetyAndLimitsSections.tsx`, `FirstMessageConfirmDialog.tsx`).

Update the single importer `src/features/modes/shared/chat-ui/components/ChatCommonOverlays.tsx` to lazy-import `ChatSettingsDrawer` from `./chat-settings`.

Verify `node scripts/code-provenance.mjs --fast src/features/modes/shared/chat-ui/components/chat-settings` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `a4858f819c` (`--fast`):

| File                                                                  | Not owned | Of lines |
| --------------------------------------------------------------------- | --------: | -------: |
| `src/features/modes/shared/chat-ui/components/ChatSettingsDrawer.tsx` |     3,072 |    4,181 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling settings components under `src/features/modes/shared/chat-ui/components/settings/`:
  - `AdvancedParametersSection`
  - `ChatBasicSettingsSections`
  - `ChatPresetBar`
  - `ChatSettingsSections` (`AgentCategorySection`, `ChatSettingsSection`, `PickerDropdown`, `SpriteRangeSlider`)
  - `ChatSpotifySourceSection`
  - `ContinuityOverviewPanel`
  - `ConversationNotesSection`
  - `ConversationPromptSection`
  - `LinkedFicSection`
  - `MediaFrequencyControls`
  - `MemoryRecallMemoriesModal`
  - `ModePromptSettingsSections`
  - `ScheduleEditor` (`ScheduleEditor`, `SelfiePromptControls`)
  - `ScopedRegexControls` (`ScopedRegexCharacterGroups`, `ScopedRegexModeSelector`, `CardCssModeSelector`)
  - `SpriteDisplayControls` (`SpriteDisplayModeToggle`, `SpriteToggleButton`)
  - `StoryContinuityModal` (`StoryContinuityModal`, `storyContinuityQueryKey`)
- Sibling modal: `src/features/modes/shared/chat-ui/components/SummariesEditorModal.tsx` (`SummariesEditorModal`)
- Sibling chat-settings helpers under `src/features/modes/shared/chat-ui/lib/`:
  - `chat-settings-metadata.ts` (`metadataCharacterSchedules`, `metadataChoiceSelections`, `metadataNumber`, `metadataScopedRegexMode`, `metadataString`, `metadataStringArray`, `metadataTranslationProvider`)
  - `chat-settings-actions.ts` (`chatToolSelectionMode`, `chatToolStatusDescription`, `toggleChatAgent`)
  - `chat-settings-character-search.ts` (`characterSearchValues`, `mergeDrawerCharacters`, `searchValuesMatchTerms`, `splitSearchTerms`, type `DrawerCharacter`)
  - `continuity-overview.ts` (`buildContinuityOverviewViewModel`)
  - `memory-recall-copy.ts` (`MEMORY_RECALL_SECTION_HELP`, `MEMORY_RECALL_TOGGLE_DESCRIPTION`)
- Feature catalog & runtime imports:
  - `src/features/catalog/characters/index` (`buildCharacterMusicPlaybackCue`, `characterMusicOptionCount`, `CharacterPublicProfilePopover`, type `CharacterPublicProfilePopoverAnchor`, `readCharacterMusicProfile`, `resolveCharacterPublicProfile`, `useCharacterSummaries`, `useCharacterSummariesByIds`, `useCharacterGroups`)
  - `src/features/catalog/sprites/index` (`spriteKeys`, type `SpriteInfo`)
  - `src/features/catalog/personas/index` (`PersonaAvatarImage`, `usePersonaSummaries`)
  - `src/features/catalog/lorebooks/index` (`useLorebooks`)
  - `src/features/catalog/presets/index` (`ChoiceSelectionModal`, `usePresetFull`, `usePresetSummaries`)
  - `src/features/catalog/connections/index` (`useConnections`)
  - `src/features/catalog/chats/index` (`useUpdateChat`, `useUpdateChatMetadata`, `useCreateMessage`, `useChatSummaries`, `useConnectChat`, `useDisconnectChat`, `chatKeys`)
  - `src/features/catalog/chat-presets/index` (`useChatPresets`, `useCreateChatPreset`, `useSaveChatPresetSettings`, `useDuplicateChatPreset`, `useUpdateChatPreset`, `useDeleteChatPreset`, `useApplyChatPreset`, `useImportChatPreset`, `useSetActiveChatPreset`, `sanitizeChatPresetSettings`, `createChatPresetExportEnvelope`, `RoleplayWorkflowProfileDrawerControl`)
  - `src/features/catalog/agents/index` (`isCustomAgentConfig`, `useAgentConfigs`, `useCreateAgent`, `useUpdateAgent`, type `AgentConfigRow`, `isCustomToolSelectable`, `useCustomToolCapabilities`, `useCustomTools`, type `CustomToolRow`)
  - `src/features/catalog/regex-scripts/index` (`isRegexScriptScoped`, `useRegexScripts`, `useUpdateRegexScript`)
  - `src/features/runtime/generation/index` (`MEMORY_EMBEDDING_UNAVAILABLE_DESCRIPTION`, `MEMORY_EMBEDDING_UNAVAILABLE_TITLE`, `resolveMemoryEmbeddingGuidance`, `useGenerate`)
  - `src/features/runtime/visuals/sprite-placement` (`normalizeSpritePlacements`)
  - `src/features/runtime/visuals/sprite-owner-keys` (`getCharacterIdFromSpriteOwnerKey`, `getSpriteOwnerKeysForCharacterId`, `getSpriteOwnerKind`, `makeSpriteOwnerKey`)
  - `src/features/runtime/visuals/sprite-display-modes` (`DEFAULT_SPRITE_DISPLAY_MODES`, `normalizeSpriteDisplayModes`, type `SpriteDisplayMode`)
  - `src/features/shared/lib/export-feedback` (`toastExportError`, `triggerDownloadWithToast`)
- Engine & shared utilities:
  - `src/engine/modes/chat/autonomous/unprompted-photos` (`unpromptedPhotoFrequency`)
  - `src/engine/modes/chat/voice-notes/voice-notes` (`voiceNoteFrequency`)
  - `src/engine/modes/chat/schedules/schedule.service` (`generateConversationSchedules`)
  - `src/engine/modes/chat/commands/activation` (`conversationCommandPromptEnabled`)
  - `src/engine/contracts/types/agent` (`BUILT_IN_AGENTS`, `BUILT_IN_TOOLS`, `DEFAULT_AGENT_CONTEXT_SIZE`, `DEFAULT_AGENT_TOOLS`, `DEFAULT_AGENT_MAX_TOKENS`, `MAX_AGENT_MAX_TOKENS`, `MIN_AGENT_MAX_TOKENS`, `enabledChatAgentIds`, `getDefaultBuiltInAgentSettings`, `isBuiltInAgentHiddenFromChatSettingsPicker`, type `AgentPhase`)
  - `src/engine/contracts/types/chat` (`getEffectiveMemoryRecallEnabled`, type `Chat`, type `ChatMetadata`, type `ChatMode`)
  - `src/engine/contracts/types/memory` (type `StoryProjectionPayload`)
  - `src/engine/contracts/types/chat-preset` (type `ChatPreset`, type `ChatPresetSettings`)
  - `src/engine/contracts/types/character` (type `CharacterGroup`)
  - `src/engine/contracts/types/lorebook` (type `Lorebook`)
  - `src/engine/contracts/constants/agent-prompts` (`DEFAULT_AGENT_PROMPTS`)
  - `src/engine/contracts/constants/core-modules` (`MUSIC_DJ_MINI_PLAYER_MODULE_ID`)
  - `src/engine/contracts/constants/defaults` (`LIMITS`)
  - `src/engine/generation/story-projections` (`getEffectiveStoryConsolidationEnabled`)
  - `src/engine/generation/runtime-records` (`boolish`)
  - `src/engine/generation-core/lorebooks/active-lorebook-scope` (`activeLorebookScopeReasonLabels`, `lorebookCanBeSelectedForContext`, `resolveActiveLorebookScopeReasons`, type `ActiveLorebookScopeReasonLabel`)
  - `src/engine/shared/scoring/agent-cost` (`estimateAgentLoadCost`, `AGENT_COST_HIGH_CALLS`, `AGENT_COST_HIGH_TOKENS`)
  - `src/shared/api/core-modules-api` (`coreModulesApi`)
  - `src/shared/api/llm-api` (`llmApi`)
  - `src/shared/api/storage-api` (`storageApi`)
  - `src/shared/api/story-continuity-api` (`storyContinuityApi`)
  - `src/shared/api/image-generation-api` (`spriteApi`)
  - `src/shared/hooks/use-tts` (`useTTSConfig`)
  - `src/shared/hooks/use-escape-overlay` (`useEscapeOverlay`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/stores/agent.store` (`useAgentStore`)
  - `src/shared/components/ui/AvatarImage` (`AvatarImage`)
  - `src/shared/components/ui/HelpTooltip` (`HelpTooltip`)
  - `src/shared/components/ui/ExpandedTextarea` (`ExpandedTextarea`)
  - `src/shared/components/ui/Modal` (`Modal`)
  - `src/shared/lib/error-message` (`toUserMessage`)
  - `src/shared/lib/utils` (`cn`, type `AvatarCrop`)
  - `src/shared/lib/creator-notes-css` (`extractCreatorNotesCss`)
  - `src/shared/lib/app-dialogs` (`showAlertDialog`, `showConfirmDialog`, `showPromptDialog`)
  - `src/shared/lib/music-playback-events` (`dispatchMusicPlaybackEvent`)
  - `src/shared/lib/connection-filters` (`filterLanguageGenerationConnections`)
  - `src/shared/lib/chat-display` (`getConnectedChatDisplayName`, `normalizeChatCharacterIds`)
  - `src/shared/lib/agent-cadence` (`getAgentRunIntervalMeta`, `getCadenceInputValue`, `parseCadenceInputValue`, `stepCadenceValue`)
  - `src/shared/lib/character-display` (`getCharacterTitle`, `parseCharacterDisplayData`)
  - `@tanstack/react-query` (`useQuery`, `useQueryClient`, `useQueries`), `sonner` (`toast`), `lucide-react` icons

## Public Contract

Export `ChatSettingsDrawer` (and `ChatSettingsDrawerProps` if needed) from `src/features/modes/shared/chat-ui/components/chat-settings/index.ts`:

- Props (`ChatSettingsDrawerProps`):
  - `chat: Chat`
  - `open: boolean`
  - `onClose: () => void`
  - `spriteArrangeMode?: boolean` (default `false`)
  - `onToggleSpriteArrange?: () => void`
  - `onResetSpritePlacements?: () => void`
  - `onSpriteSideChange?: (side: "left" | "right") => void`
  - `onOpenContinuityDirector?: () => void`
  - `settingsDestination?: string | null` (default `null`)

## Drawer Shell, Deferred Mounting & Escape Handling

1. **Escape handling:** Register `useEscapeOverlay` on the outer `ChatSettingsDrawer` wrapper while `open` is true (so Escape closes both the loading shell and the full drawer; inner modals stack above it). Before calling `onClose()`, if `document.activeElement` is an `HTMLElement`, call `.blur()` so blur-on-save fields flush their drafts. Return `true`.
2. **Closed state:** When `!open`, return `null`.
3. **Deferred content mounting:** When `open` is true, defer mounting the heavy inner drawer body keyed on `(open, chat.id)`:
   - Schedule a `requestAnimationFrame`, then `requestIdleCallback` with `{ timeout: 120 }` (falling back to `setTimeout(..., 32)` when `requestIdleCallback` is unavailable); cancel both on cleanup or when `open`/`chat.id` changes.
   - Until ready, render a lightweight loading shell:
     - Full-area backdrop (`onClick={onClose}`).
     - Right-anchored drawer container (`w-80 max-md:w-full`, full height, border-left, shadow, safe-area top padding on mobile).
     - Header with `"Chat Settings"` title and close button (`type="button"`, `aria-label="Close chat settings"`).
     - Centered `"Preparing settings..."` placeholder text.

## Mode Normalization & Gating Matrix

Normalize `chat.mode` for drawer section gating:

- `chatMode`: `"conversation"` if `chat.mode === "conversation"`, `"roleplay"` if `chat.mode === "roleplay"`, otherwise `"roleplay"` (covers `"fanfic"` and `"trance"` if ever rendered in this drawer).
- `isConversation = chatMode === "conversation"`.
- `isRoleplayMode = chatMode === "roleplay"`.
- Raw `chat.mode` is still passed to `getEffectiveMemoryRecallEnabled(chat.mode, metadata)`, `getEffectiveStoryConsolidationEnabled(chat.mode, metadata)`, and `AdvancedParametersSection` (`mode={chat.mode}`).
- `isSceneChat = metadata.sceneStatus === "active" || typeof metadata.sceneOriginChatId === "string"`.
- `isLiteBuild = import.meta.env.VITE_DE_KOI_LITE === "true" || import.meta.env.VITE_MARINARA_LITE === "true"`.

### Mode Intro Copy

Display a subtle bordered intro paragraph at the top of the scrollable body based on `chatMode`:

- `conversation`: `"Texting with your characters. Autonomous messages, voice notes and other extras can be turned on below."`
- `roleplay`: `"Story roleplay with a narrator. Sprites, world tracking and other helpers can be added as agents below."`
- `fanfic`: `"Your fic, written chapter by chapter from the request and outline."`
- `trance`: `"One hypnosis script in the character's voice, written from your request."`

### Visibility Summary by Mode / Condition

| Element / Section                              | Condition                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------- |
| `ChatPresetBar`                                | `!isSceneChat`                                                                  |
| `RoleplayWorkflowProfileDrawerControl`         | `isRoleplayMode` (directly beneath `ChatPresetBar`, before scrollable body)     |
| Mode intro                                     | Always (from `chatMode`)                                                        |
| `ChatBasicSettingsSections`                    | Always                                                                          |
| Characters                                     | Always                                                                          |
| Persona                                        | Always                                                                          |
| `ModePromptSettingsSections`                   | Always (internally gated by `isRoleplayMode`)                                   |
| Texting Quality / Roleplay Quality             | `isRoleplayMode \|\| isConversation`                                            |
| Continuity (`id="chat-settings-continuity"`)   | Always                                                                          |
| `ConversationPromptSection`                    | `isConversation`                                                                |
| Manual Replies                                 | `isConversation`                                                                |
| Group Chat                                     | `chatCharIds.length > 1 && !isConversation`                                     |
| Autonomous Messaging                           | `isConversation`                                                                |
| Commands (incl. Selfie Connection)             | `isConversation`                                                                |
| Voice Notes                                    | `isConversation`                                                                |
| Cross-Chat Awareness                           | `isConversation`                                                                |
| Connected Chat (link to roleplay)              | `isConversation`                                                                |
| Connected Conversation (OOC + DM commands)     | `isRoleplayMode`                                                                |
| `ConversationNotesSection`                     | `!isConversation && !!chat.connectedChatId`                                     |
| `LinkedFicSection`                             | `isRoleplayMode \|\| isConversation`                                            |
| Lorebooks (`id="chat-settings-lorebooks"`)     | Always                                                                          |
| Scoped Regex Scripts                           | Always                                                                          |
| Card Theming                                   | `cardCssCharacters.length > 0`                                                  |
| Agents                                         | `!isConversation`                                                               |
| Memory Recall (conversation slot)              | `isConversation && !isLiteBuild`                                                |
| Automatic Summarization                        | `isConversation`                                                                |
| `ChatSpotifySourceSection`                     | Always                                                                          |
| Discord Mirror                                 | Always                                                                          |
| Function Calling (`id="chat-settings-agents"`) | Always                                                                          |
| Memory Recall (roleplay slot)                  | `!isConversation && !isLiteBuild`                                               |
| Translation                                    | Always                                                                          |
| `AdvancedParametersSection`                    | Always                                                                          |
| Context Limit                                  | Always                                                                          |
| Character Web Research                         | `isConversation \|\| isRoleplayMode`                                            |
| Reasoning                                      | Always (inline reasoning toggle inside is `isConversation \|\| isRoleplayMode`) |

## Top Bar: Header, Preset Bar & Workflow Profile Control

1. **Header:** `"Chat Settings"` heading + close button (`type="button"`, `aria-label="Close chat settings"`).
2. **Chat Preset Bar (`!isSceneChat`):** Renders `<ChatPresetBar>` backed by `useChatPresets(chatMode)` and preset mutations:
   - `selectedChatPreset`: matches `metadata.appliedChatPresetId` in `presetList`, falling back to the preset with `boolish(isDefault ?? default, false)`.
   - Snapshot builder (`snapshotCurrentPresetSettings`): calls `sanitizeChatPresetSettings({ connectionId: chat.connectionId ?? null, promptPresetId: isConversation ? null : (chat.promptPresetId ?? null), metadata: { ...metadata } }, chatMode)`.
   - **Select preset:** if non-empty and different from `selectedChatPreset?.id`, calls `applyChatPreset.mutate({ presetId: id, chatId: chat.id })`.
   - **Toggle default/active preset:** if `selectedChatPreset` exists and is not already active (`boolish(isActive ?? active, false)`), calls `setActiveChatPreset.mutate(selectedChatPreset.id)`.
   - **Save into preset:** if `selectedChatPreset` exists and is not the built-in default (`boolish(isDefault ?? default, false)`), calls `saveChatPreset.mutate({ id, settings: snapshotCurrentPresetSettings() })`.
   - **Rename preset:** disabled for built-in default; inline edit commits trimmed non-empty changed name via `renameChatPreset.mutate({ id, name })`.
   - **Save as / Duplicate preset:** opens `showPromptDialog` (`title: "Duplicate Preset"`, `message: "Name for the new preset:"`, `defaultValue: selectedChatPreset ? "${selectedChatPreset.name} Copy" : "New Preset"`, `confirmLabel: "Create"`). Trims to max 120 chars.
     - If no `selectedChatPreset`, creates via `createChatPreset` with `snapshotCurrentPresetSettings()` and applies the created preset on success.
     - Otherwise duplicates via `duplicateChatPreset`, then saves `snapshotCurrentPresetSettings()` into the duplicate, then applies it to `chat.id`.
   - **Delete preset:** disabled for built-in default. Confirms via `showConfirmDialog` (`title: "Delete Preset"`, `message: 'Delete preset "${name}"? This cannot be undone.'`, `confirmLabel: "Delete"`, `tone: "destructive"`). On success, if the deleted preset was `appliedPresetId` and a default preset exists, applies the default preset to `chat.id`.
   - **Export preset:** builds envelope via `createChatPresetExportEnvelope(selectedChatPreset)` and downloads `${selectedChatPreset.name}.marinara-chat-preset.json` via `triggerDownloadWithToast` (`"Chat preset exported."`), catching errors with `toastExportError(..., "Failed to export chat preset.")`.
   - **Import preset:** hidden `<input type="file">`; resets `e.target.value = ""` on change; parses JSON, awaits `importChatPreset.mutateAsync(envelope)`, applies created preset to `chat.id`. On error, shows `showAlertDialog` (`title: "Import Failed"`, `tone: "destructive"`).
3. **Workflow Profile Control (`isRoleplayMode`):** Directly beneath `ChatPresetBar` and above the scrollable body, render `<RoleplayWorkflowProfileDrawerControl chat={chat} revealFromDiscovery={settingsDestination === "chat-settings-workflow-profile"} />`.

## Scrollable Body Sections (in exact order)

### 1. Basic Settings (`ChatBasicSettingsSections`)

- Passes `chat`, `isConversation`, `sceneSystemPrompt`, name-edit draft state (`editingName`, `nameVal`, `onEditName` seeds `nameVal` from `chat.name`, `onSaveName` trims and mutates `updateChat` if non-empty and changed), `textConnectionsList` (from `filterLanguageGenerationConnections`), `visionConnectionId`, `presets` (`usePresetSummaries`), `currentPromptPresetHasVariables` (`(currentPromptPresetFull?.choiceBlocks?.length ?? 0) > 0`), and `showLorebookMarkerWarning` (`!!chat.promptPresetId && activeLorebooks.length > 0 && !currentPromptPresetHasLorebookMarker`, where `currentPromptPresetHasLorebookMarker` checks enabled marker sections in `currentPromptPresetFull?.sections` whose parsed `markerConfig.type` is `"lorebook"`, `"world_info_before"`, or `"world_info_after"`).
- Changing connection calls `updateChat.mutate({ id: chat.id, connectionId })`.
- Changing vision connection calls `updateMeta.mutate({ id: chat.id, visionConnectionId })`.
- Changing prompt preset calls `updateChat.mutate({ id: chat.id, promptPresetId })`; on success, if `presetId` is non-null, lists `storageApi.list("prompt-variables", { filters: { presetId } })` and opens `ChoiceSelectionModal` (`choiceModalPresetId = presetId`) if any exist, else clears it.
- Clicking edit preset choices sets `choiceModalPresetId = chat.promptPresetId`.

### 2. Characters

- Section label `"Characters"`, count `chatCharIds.length`.
- Loads selected characters via `useCharacterSummariesByIds(chatCharIds, chatCharIds.length > 0)` and picker search results via `useCharacterSummaries(showCharPicker, debouncedCharSearch)` (180 ms debounce, immediate clear on `""`), merged with `mergeDrawerCharacters`.
- Empty state: `"No characters added to this chat."`.
- **Active character rows** (in `chatCharIds` order):
  - HTML5 drag-and-drop reordering (`draggable`, drag grip handle, midpoint insertion indicator line, updates `updateChat.mutate({ id: chat.id, characterIds: reordered })`).
  - Clicking avatar/name closes drawer and calls `useUIStore.getState().openCharacterDetail(c.id)`.
  - **Active / Inactive toggle** (`metadata.inactiveCharacterIds`): toggling off is disabled (`cursor-not-allowed opacity-50`) and shows `toast.info("At least one character must stay active.")` if `activeChatCharacterCount <= 1`.
  - **Public Profile button** (`Info` icon, `title="Preview public profile"`): toggles `<CharacterPublicProfilePopover>` anchored to the button's bounding rect, supporting music shuffle (`musicProfilePickIndexes`), music play (`dispatchMusicPlaybackEvent({ type: "cue", query, url })` + `toast.success("Music Player cued character music.", { duration: 1800 })`), and `"Open full profile"` (closes popover + drawer, opens character detail).
  - **Remove button** (`Trash2`, `title="Remove from chat"`): removes `charId` from `chat.characterIds`; also prunes `charId` from `metadata.inactiveCharacterIds` if present, and removes any matching sprite owner keys (`getSpriteOwnerKeysForCharacterId(charId)`) from `metadata.spriteCharacterIds` and `metadata.spritePlacements`.
- **Add Character picker:** `"Add Character"` dashed button opens `<PickerDropdown>` with `placeholder="Search characters…"` and `aria-label="Search characters"`.
  - Filters available (non-added) characters client-side using `splitSearchTerms`, `characterSearchValues`, and `searchValuesMatchTerms`.
  - Empty states: `"Characters could not be loaded."` (on error), `"Loading characters..."` (while pending), `"All characters already added."` (if none available), or `"No matches."`.
  - Selecting a character adds it to `chat.characterIds` and closes the picker. On success in non-conversation mode, fetches full character via `storageApi.get("characters", charId)`; if `data.first_mes` is truthy, opens the First Message confirmation dialog with `first_mes` and `alternate_greetings`.
- **Add from Group picker** (only when `characterGroups.length > 0`): `"Add from Group"` dashed button opens `<PickerDropdown>` listing each group with character count and how many are new (`"(· N new)"` or `"(all added)"`). Clicking appends only `newIds` to `chat.characterIds` and closes the picker.

### 3. Persona

- Section label `"Persona"`.
- Shows currently selected persona card (avatar via `<PersonaAvatarImage thumbnailSize={64}>` or emerald/teal gradient fallback, name, optional italic comment, `"Unknown persona"` if missing, and remove `X` button setting `personaId: null`), or `"No persona selected."`.
- Dashed `"Choose Persona"` / `"Change Persona"` button opens `<PickerDropdown>` (`placeholder="Search personas..."`) with a `"None"` option at the top plus personas filtered by name/comment, showing a checkmark on the active persona.

### 4. Mode Prompt Settings (`ModePromptSettingsSections`)

- Local drafts for `narratorStyleDraft` and `scenePromptDraft` synced from metadata whenever `chat.id` or stored values change, plus expanded modal booleans. Passes `onMetadataPatch={(patch) => updateMeta.mutate({ id: chat.id, ...patch })}`.

### 5. Texting Quality / Roleplay Quality (`isRoleplayMode || isConversation`)

- Section label: `isConversation ? "Texting Quality" : "Roleplay Quality"`.
- Help text:
  - Conversation: `"Keeps the character from falling into the same sign-offs, jokes and nags."`
  - Roleplay: `"Quiet protection against repeated habits and high-confidence prose and strict-agency problems."`
- Switch button (`type="button"`, `role="switch"`, `aria-checked={automaticRoleplayQualityCorrection}`), default-on (`metadata.automaticRoleplayQualityCorrection !== false`), toggles `automaticRoleplayQualityCorrection`.
- Label & description:
  - Conversation: `"Habit check"` — `"After each text, one small background model call looks for habits the character keeps repeating, so the next text drops them."`
  - Roleplay: `"Automatic high-confidence correction"` — `"After each reply, one small background model call looks for habits the replies keep repeating, so the next reply drops them. De-Koi corrects a reply only on strong local evidence and keeps the original whenever a correction is uncertain or fails."`

### 6. Continuity (`id="chat-settings-continuity"`)

- Queries `storyContinuityApi.getState(chat.id)` (`queryKey: storyContinuityQueryKey(chat.id)`, `enabled: isRoleplayMode`) to compute `storyCounts` (`episodes`, `arcs`, `stale`, `pending`).
- Builds `continuityOverviewModel` via `buildContinuityOverviewViewModel({ chatMode, metadata, activeLorebookCount: activeLorebooks.length, storyCounts })`.
- Section `id="chat-settings-continuity"`, label `"Continuity"`, count = number of sections with `status === "active"`.
- Renders `<ContinuityOverviewPanel>` wired to open Memories modal, Continuity Director (`onOpenContinuityDirector`), Summaries modal, and Story Continuity modal.

### 7. Conversation Prompt (`isConversation` only)

- Renders `<ConversationPromptSection chat={chat} metadata={metadata} updateMeta={updateMeta} />`.

### 8. Manual Replies (`isConversation` only)

- Section label `"Manual Replies"`.
- Toggle button `"Only Reply When Mentioned"` switching `metadata.groupResponseOrder` between `"manual"` and `"smart"`.

### 9. Group Chat (`chatCharIds.length > 1 && !isConversation`)

- Section label `"Group Chat"`.
- **Mode:** segmented control `"Merged (Narrator)"` (`"merged"`, default) vs `"Individual"` (`"individual"`), updating `groupChatMode`.
- **When `groupChatMode === "individual"`:**
  - **Response Order:** segmented control `"Sequential"` (`"sequential"`), `"Smart"` (`"smart"`, default), `"Manual"` (`"manual"`), updating `groupResponseOrder`, with mode-specific description below.
  - **Name History Speakers** toggle (`groupSpeakerNamesInHistory`, default `false`).
  - **Add Turn To Prompt** toggle (`groupTurnPromptEnabled`, default `true`, i.e. `metadata.groupTurnPromptEnabled !== false`).
- **Scenario Override:** textarea bound to `groupScenarioDraft` (synced on `chat.id` / `groupScenarioText` change), saves to `groupScenarioText` on blur if changed, with expand button opening `<ExpandedTextarea title="Group Scenario Override">` that also saves on close if changed.

### 10. Autonomous Messaging (`isConversation` only)

- Section label `"Autonomous Messaging"`.
- **Autonomous Messages** toggle (`autonomousMessages`, default `false`).
- When `autonomousMessagesEnabled`: `<MediaFrequencyControls>` for `"Photos when texting first"` (`unpromptedPhotoFrequency`), unavailable notice `"Needs a Selfie Connection (under Commands) before characters can send photos."` when `!metadata.imageGenConnectionId`.
- When `chatCharIds.length > 1`: **Character Exchanges** toggle (`characterExchanges`, default `false`).
- **Schedules** toggle (`conversationSchedulesEnabled`: true if `metadata.conversationSchedulesEnabled === true`, or if `metadata.conversationSchedulesEnabled == null && hasGeneratedConversationSchedules`). Toggling on when no schedules exist yet immediately triggers `generateConversationSchedules(false)`.
- **Status Blurbs** toggle (`conversationStatusMessagesEnabled`, default `false`).
- **Schedule status bar** with **Generate** / **Regenerate** button:
  - Disabled when `isRegeneratingSchedules || chatCharIds.length === 0`.
  - Uses a synchronous ref lock (`isRegeneratingSchedulesRef`) to prevent double-trigger races.
  - If schedules are currently off, enables `conversationSchedulesEnabled: true` first, then runs `generateConversationSchedules(true)` (calling `runGenerateConversationSchedules({ storage: storageApi, llm: llmApi }, { chatId: chat.id, characterIds: chatCharIds, forceRefresh, scheduleGenerationPreferences: useUIStore.getState().scheduleGenerationPreferences })`).
  - On success: `toast.success("Generated N conversation schedule(s).")` and invalidates `chatKeys.detail(chat.id)`. On error: `toast.error(toUserMessage(error, { fallback: "Couldn't generate the schedules. Try again." }))`.
- When `conversationSchedulesEnabled && hasGeneratedConversationSchedules`: renders `<ScheduleEditor>` saving updated `characterSchedules` via `updateMeta`.

### 11. Commands (`isConversation` only)

- Section label `"Commands"`.
- **Commands** toggle bound to `conversationCommandPromptEnabled(chat)`, mutating `characterCommands`.
- **Selfie Connection** `<select>` listing `imageConnectionsList` (`provider === "image_generation"`) with `"None (selfies disabled)"` empty option, mutating `imageGenConnectionId` (`e.target.value || null`).
- When `metadata.imageGenConnectionId` is set:
  - **Resolution** pill buttons: `512x512`, `512x768` (default), `768x768`, `768x1024`, `1024x1024` -> `selfieResolution`.
  - **Make selfies look like the character** switch (`type="button"`, `role="switch"`, `aria-checked={metadata.selfieUseAvatarReferences === true}`) -> `selfieUseAvatarReferences`.
  - `<SelfiePromptControls>` committing `selfiePrompt`, `selfiePositivePrompt`, `selfieNegativePrompt`.

### 12. Voice Notes (`isConversation` only)

- Section label `"Voice Notes"`.
- `<MediaFrequencyControls>` for `"Voice notes"` (`voiceNoteFrequency`), unavailable notice `"Turn on Text to Speech in Settings before characters can send voice notes."` when `!ttsConfig.data?.enabled`.

### 13. Cross-Chat Awareness (`isConversation` only)

- Section label `"Cross-Chat Awareness"`.
- Toggle default-on (`metadata.crossChatAwareness !== false`), mutating `crossChatAwareness`.

### 14. Connected Chat (`isConversation` only)

- Section label `"Connected Chat"`.
- When `chat.connectedChatId` is set: shows linked chat card (`getConnectedChatDisplayName`, mode subtitle or `"Deleted"` if not found) + Disconnect button calling `disconnectChat.mutate(chat.id)`.
- Otherwise: `"Link to Roleplay"` dashed button opening `<PickerDropdown>` (`placeholder="Search roleplay chats…"`) filtering `(allChats ?? [])` by `c.id !== chat.id && c.mode === "roleplay" && !c.connectedChatId` and search term. Selecting calls `connectChat.mutate({ chatId: chat.id, targetChatId: c.id })` and closes picker.

### 15. Connected Conversation (`isRoleplayMode` only)

- Section label `"Connected Conversation"`.
- When `chat.connectedChatId` is set: shows linked conversation card + Disconnect button calling `disconnectChat.mutate(chat.id)`.
- Otherwise: info note `"No OOC conversation is linked. Direct-message commands can still create new Conversation DMs."`.
- **Allow character DMs** toggle (`roleplayDmCommandsEnabled`, default `false`).

### 16. Conversation Notes (`!isConversation && !!chat.connectedChatId`)

- Renders `<ConversationNotesSection chatId={chat.id} />`.

### 17. Linked Fic (`isRoleplayMode || isConversation`)

- Renders `<LinkedFicSection chat={chat} />`.

### 18. Lorebooks (`id="chat-settings-lorebooks"`)

- Section `id="chat-settings-lorebooks"`, label `"Lorebooks"`, count `activeLorebooks.length`.
- Active lorebooks computed via `resolveActiveLorebookScopeReasons` + `activeLorebookScopeReasonLabels`, tracking `isPinned = activeLorebookIds.includes(lb.id)`. Selectable lorebooks filtered by `lorebookCanBeSelectedForContext`.
- **Lorebook Token Budget** number input (`min={0}`, default `LIMITS.DEFAULT_LOREBOOK_TOKEN_BUDGET`), updating `lorebookTokenBudget`.
- Active lorebook rows with reason pills:
  - If `lb.isPinned`: Trash button (`title="Remove from chat"`) removes from `activeLorebookIds`.
  - Else: Plus button (`title="Add to chat"`) pins to `activeLorebookIds`.
- `"Add Lorebook"` dashed button opening `<PickerDropdown>` (`placeholder="Search lorebooks…"`) listing `selectableLorebooks` not in `activeLorebookIdSet`, filtered by name.

### 19. Scoped Regex Scripts

- Section label `"Scoped Regex Scripts"`, count `scopedRegexCount` (`useRegexScripts(chatCharIds)` filtered by `isRegexScriptScoped`).
- Renders `<ScopedRegexModeSelector>` (`metadataScopedRegexMode(metadata.scopedRegexMode)`) and `<ScopedRegexCharacterGroups>` (`updateRegexScript.mutate({ id, enabled })`).

### 20. Card Theming (`cardCssCharacters.length > 0`)

- Derives `cardCssCharacters` by checking each `chatCharIds` character's `creator_notes` via `extractCreatorNotesCss(notes)`.
- `cardCssMode`: `"disabled"` | `"exclusive"` | `"chat"` (default `"chat"`).
- Section label `"Card Theming"`, count `cardCssMode !== "disabled" ? cardCssCharacters.length : 0`.
- Renders `<CardCssModeSelector>`, mode explanation text, and list of character names with CSS when `cardCssMode !== "disabled"`.

### 21. Agents (`!isConversation` only)

- Section label `"Agents"`, count `activeAgentIds.length` (from `enabledChatAgentIds(metadata, chatMode)`).
- Builds `availableAgents` from `BUILT_IN_AGENTS` (excluding `isBuiltInAgentHiddenFromChatSettingsPicker(chatMode, a.id)`, preferring DB `agentConfigsByType` name/description overrides) plus custom agents (`isCustomAgentConfig(c)`).
- Computes `agentLoadCost` via `estimateAgentLoadCost` and per-agent token estimate `Math.ceil(promptTemplate.length / 4)` using `cfg?.promptTemplate || DEFAULT_AGENT_PROMPTS[id] || ""`.
- **Conditional active-agent sub-cards:**
  1. **Lorebook Keeper** (`activeAgentIds.includes("lorebook-keeper")`):
     - `"Backfill Unprocessed"` button (disabled while `agentProcessing`) calling `retryAgents(chat.id, ["lorebook-keeper"], { lorebookKeeperBackfill: true })`.
     - **Target Lorebook** `<select>` (`""` = `"Use scoped active lorebook"`, plus all `lorebooks`), mutating `lorebookKeeperTargetLorebookId` (`value || null`).
     - **Read Behind** number input (`0..100`, default `0`), mutating `lorebookKeeperReadBehindMessages`.
     - **Review before saving** toggle (`lorebookKeeperReviewRequired !== false`, `aria-pressed`), mutating `lorebookKeeperReviewRequired`.
  2. **Expression Engine Sprites** (`activeAgentIds.includes("expression")`):
     - Stale persona sprite cleanup effect: whenever `activePersonaOwnerKey` changes, removes any `persona:` owner keys from `spriteCharacterIds` and `spritePlacements` that do not match `activePersonaOwnerKey`.
     - Fetches sprite lists for each subject (`chatCharacters` + optional `activePersona`) via `useQueries` (`spriteKeys.list(subject.id, subject.kind)`, `spriteApi.list`, `staleTime: 5 * 60_000`).
     - `<SpriteDisplayModeToggle>` (`spriteDisplayModes`, never empties — falls back to `DEFAULT_SPRITE_DISPLAY_MODES`).
     - **Expression Avatars** toggle (`expressionAvatarsEnabled`).
     - Subject list (only subjects with `sprites.length > 0`, max 3 enabled at a time): clicking avatar/name closes drawer and opens character or persona detail; `<SpriteToggleButton>` toggles `spriteCharacterIds` (and removes `spritePlacements` entries when disabling). Loading/empty messages for no subjects, loading owners, checking sprites, or none with sprites.
     - **Sprite Layout** panel (when `spriteCharacterIds.length > 0`):
       - **Arrange / Done** button calling `onToggleSpriteArrange?.()`.
       - **Reset** button (disabled when `!hasCustomSpritePlacements`) calling `onResetSpritePlacements` or mutating `spritePlacements: {}`.
       - **Default Side** Left/Right buttons calling `onSpriteSideChange` or mutating `spritePosition`.
       - **Size** (`50..175%`, step `5`, default `roleplaySpriteScale`) and **Opacity** (`15..100%`, step `5`, default `100%`) `<SpriteRangeSlider>` controls updating `spriteScale` / `spriteOpacity` (divided by 100).
  3. **Music Player** info card (`agentsEnabled && isRoleplayMode && activeAgentIds.includes("music-dj")`).
  4. **Manual Trackers** toggle (`agentsEnabled && isRoleplayMode`, `manualTrackers`).
- **Agent Load Cost Banner:** shows `~{instructionTokens} tokens of agent instructions · ~{extraCalls} extra call(s)/turn`, highlighted amber with `AlertTriangle` when `cost.level === "high"`, tooltip referencing `AGENT_COST_HIGH_CALLS` and `AGENT_COST_HIGH_TOKENS`.
- **Category Sub-Sections (`AgentCategorySection`):**
  - `writer` (**Writer Agents**): includes compact toggle pills `"Review outputs"` (`reviewWriterAgentOutputs`, `aria-pressed`) and `"Injections tab"` (`showInjectionsPanel`, `aria-pressed`).
  - `tracker` (**Tracker Agents**).
  - `misc` (**Misc Agents**).
  - `custom` (**Custom Agents**, only when at least one custom agent exists).
  - Each active agent row is clickable/keyboard-activatable (`Enter`/`Space`) to open the Agent Settings modal in `"edit"` mode, displays estimated token badge `~N`, and has a Trash button (`stopPropagation`) calling `toggleChatAgent` (showing `showAlertDialog` on failure).
  - Each inactive agent row is a button opening the Agent Settings modal in `"add"` mode.

### 22. Memory Recall (`!isLiteBuild`; placed here for `isConversation`, or after Function Calling for `!isConversation`)

- Section label `"Memory Recall"`, help `MEMORY_RECALL_SECTION_HELP`.
- Uses `effectiveValue = getEffectiveMemoryRecallEnabled(chat.mode, metadata)` and `storyEffective = getEffectiveStoryConsolidationEnabled(chat.mode, metadata)`.
- **Enable Memory Recall** toggle (`enableMemoryRecall: !effectiveValue`, description `MEMORY_RECALL_TOGGLE_DESCRIPTION`).
- **Build Story Continuity** toggle (`isRoleplayMode && effectiveValue`, `enableStoryConsolidation: !storyEffective`).
- **Embedding Unavailable Alert** (`role="alert"`, shown when `effectiveValue && memoryEmbeddingGuidanceIsDefinitive && !connectionsLoading && !memoryEmbeddingGuidance.available`, where `memoryEmbeddingGuidanceIsDefinitive = !!chat.connectionId && chat.connectionId !== "random"`): displays `MEMORY_EMBEDDING_UNAVAILABLE_TITLE`, `MEMORY_EMBEDDING_UNAVAILABLE_DESCRIPTION`, and `"Open Connections"` button that closes the drawer, opens right panel `"connections"`, and opens `memoryEmbeddingGuidance.connectionId` if present.
- **Read Behind** number input (`0..100`, default `1`, empty resets to `1`), updating `memoryRecallReadBehindMessages`.
- **"Access memories for this chat"** button opening `MemoryRecallMemoriesModal`.

### 23. Automatic Summarization (`isConversation` only)

- Section label `"Automatic Summarization"`.
- **"Edit Summaries"** button opening `SummariesEditorModal`.
- **Day Rollover Hour** `<select>` (`0` = `"12 AM (midnight)"` through `11` = `"11 AM"`, default `4`), updating `dayRolloverHour` and setting `rolloverTouchedThisSession = true` (resets on `chat.id` change). When `rolloverTouchedThisSession` is true and `metadata.daySummaries` or `metadata.weekSummaries` has at least one key, displays an amber transitional duplication warning.
- **Recent Message Tail** number input (`0..50`, default `10`, clamped integer), updating `summaryTailMessages`.

### 24. Spotify Source (`ChatSpotifySourceSection`)

- Renders `<ChatSpotifySourceSection metadata={metadata} onMetadataPatch={(patch) => updateMeta.mutate({ id: chat.id, ...patch })} />`.

### 25. Discord Mirror

- Section label `"Discord Mirror"`.
- URL `<input type="url" placeholder="https://discord.com/api/webhooks/...">` bound to `discordWebhookUrl`, updating `discordWebhookUrl: e.target.value.trim() || undefined`.
- When non-empty and not matching `/^https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/`, renders `"Invalid webhook URL format"` error text.

### 26. Function Calling (`id="chat-settings-agents"`)

- Section `id="chat-settings-agents"`, label `"Function Calling"`, count `activeToolIds.length`.
- Available tools: `BUILT_IN_TOOLS` excluding `"save_lorebook_entry"` + selectable `customTools` (`isCustomToolSelectable(ct, customToolCapabilities)`).
- **Enable Tool Use** toggle updating `{ enableTools: !toolsEnabled, toolSelectionMode }`.
- Status line via `chatToolStatusDescription(toolsEnabled, toolSelectionMode, activeToolIds.length)`.
- When `toolsEnabled`:
  - Lists active tools with remove button (`toggleTool` sets `toolSelectionMode: "explicit"`).
  - `"Add Functions"` button opens multi-select `<PickerDropdown>` (`placeholder="Search functions…"`) tracking `pendingToolIds` with checkboxes and a footer button `"Add N Function(s)"` that merges `pendingToolIds` into `activeToolIds` with `toolSelectionMode: "explicit"`.

### 27. Memory Recall (non-conversation slot: `!isConversation && !isLiteBuild`)

- Same controls as Section 22.

### 28. Translation

- Section label `"Translation"`.
- **Provider** `<select>`: `google` (`Google Translate`), `deepl` (`DeepL API`), `deeplx` (`DeepLX (self-hosted)`), `ai` (`AI (via connection)`).
- **Target Language** text input (`translationTargetLang`, default `"en"`, provider-specific tooltip and placeholder `"English"` vs `"en"`).
- Conditional provider fields:
  - `ai`: **Connection** `<select>` over `textConnectionsList` -> `translationConnectionId` (`value || undefined`).
  - `deepl`: **DeepL API Key** password input -> `translationDeeplApiKey`.
  - `deeplx`: **DeepLX URL** text input -> `translationDeeplxUrl`.
- Three toggles:
  - **Auto-Translate Responses** (`autoTranslate`)
  - **Translate My Messages** (`translateInput`)
  - **Show Draft Translate Button** (`showInputTranslateButton`)

### 29. Advanced Parameters (`AdvancedParametersSection`)

- Resolves `advancedPromptPresetId` in roleplay mode as `chatPromptPresetId ?? connectionPromptPresetId ?? defaultPromptPresetId`, loads `usePresetFull(advancedPromptPresetId)`, computes `inheritedGenerationParametersPending`, and passes all props to `<AdvancedParametersSection>`.

### 30. Context Limit

- Section label `"Context Limit"`.
- **Limit Context Messages** toggle: turns off by setting `contextMessageLimit: null`, turns on by setting `contextMessageLimit: 50`.
- When active (`contextMessageLimit > 0`): number input (`min={1}`, `max={9999}`) updating `contextMessageLimit` when `val > 0`, followed by `"messages"`.

### 31. Character Web Research (`isConversation || isRoleplayMode`)

- Section label `"Character Web Research"`.
- **Character Web Research** toggle: updates `{ characterWebAccessEnabled: metadata.characterWebAccessEnabled !== true, characterWebResearchPolicy: "ask", characterWebResearchGrant: null }`. Description reflects `"Always allowed for this chat. Turn this off to revoke access."` when policy is `"always"`, else `"Let characters ask permission before searching the public web for one turn."`.
- When `metadata.characterWebAccessEnabled === true`:
  - **Keep web research in the background** switch (`type="button"`, `role="switch"`, `aria-checked={quietCharacterWebResearch}` where `quietCharacterWebResearch = metadata.characterWebResearchPresentation !== "visible"`), toggling `characterWebResearchPresentation` between `"visible"` and `"quiet"`, with descriptions `"Show only the final answer. Permission prompts still appear when required."` (quiet) and `"Let characters narrate web research while it happens."` (visible).
  - When `metadata.characterWebResearchPolicy === "always"`: `"Ask before each search"` button resetting `{ characterWebResearchPolicy: "ask", characterWebResearchGrant: null }`.

### 32. Reasoning

- Section label `"Reasoning"`.
- When `isConversation || isRoleplayMode`: **Show Model Reasoning** toggle (`showInlineReasoning`).
- **Exclude Past Reasoning** toggle (default-on: `metadata.excludePastReasoning !== false`, updating `excludePastReasoning`).

## Modals Rendered by the Drawer

1. `<ChoiceSelectionModal>` (`open={!!choiceModalPresetId}`, `presetId={choiceModalPresetId}`, `chatId={chat.id}`, `existingChoices={presetChoices}`).
2. `<SummariesEditorModal>` (`chat={chat}`, `open={showSummariesModal}`).
3. `<MemoryRecallMemoriesModal>` (`chatId={chat.id}`, `open={showMemoriesModal}`, `memoryCaptureEnabled={getEffectiveMemoryRecallEnabled(chat.mode, metadata)}`).
4. `<StoryContinuityModal>` (`chatId={chat.id}`, `open={showStoryModal}`).
5. **Agent Add / Edit Settings `<Modal>`** (`width="max-w-lg"`, resets when drawer closes, blocks close while `savingAgentSettings`):
   - Title: `"Add {agent.name}"` in `"add"` mode, `"{agent.name} Settings"` in `"edit"` mode.
   - Displays agent name, category badge (`builtIn ? category : "custom"`), and description.
   - **Agent Budget:**
     - **Context Size** (`1..200`, default `DEFAULT_AGENT_CONTEXT_SIZE`) — replaced with info note for `agent.id === "chat-summary"` (`"Chat Summary context size is managed in the Chat Summary panel after you add the agent."`).
     - **Max Output Tokens** (`MIN_AGENT_MAX_TOKENS..MAX_AGENT_MAX_TOKENS`, default `DEFAULT_AGENT_MAX_TOKENS`; allows intermediate input down to `1`, clamps to `[MIN_AGENT_MAX_TOKENS, MAX_AGENT_MAX_TOKENS]` on blur and save).
   - **Trigger Cadence / Run Interval** (when `getAgentRunIntervalMeta(agent.id, agent.builtIn)` returns non-null):
     - Built-in agents: `<input type="number" min={1} max={meta.max}>`.
     - Custom agents: `<input type="text" inputMode="numeric">` displaying `getCadenceInputValue` when blurred and raw number when focused (selects on focus), supporting `ArrowUp`/`ArrowDown` and up/down stepper buttons (`aria-label="Increase trigger cadence"` / `"Decrease trigger cadence"`) via `stepCadenceValue` and `parseCadenceInputValue`.
   - **Confirm action:** merges `getDefaultBuiltInAgentSettings`, parsed existing settings, `contextSize`, normalized `maxTokens`, optional `runInterval`, and default `enabledTools` for built-ins if not an array. Updates existing `AgentConfigRow` or creates built-in config (`enabled: true`). In `"add"` mode, adds `agent.id` to `activeAgentIds`, and if `agent.id === "music-dj"`, checks `coreModulesApi.settings.get()` and shows an alert dialog (`"Turn On Music Player"`) if `MUSIC_DJ_MINI_PLAYER_MODULE_ID` is not enabled. On error, shows `showAlertDialog`.
6. **First Message Confirmation Dialog** (fixed overlay `z-[60]`):
   - Shows `"First Message"` header, `"Add {charName}'s first message to the chat?"`, preview truncated to 300 chars + ellipsis, **Skip** button, and **Add Message** button.
   - **Add Message** creates an assistant message via `createMessage.mutateAsync`, appends non-empty `alternateGreetings` as inactive swipes via `storageApi.addChatMessageSwipe`, invalidates `chatKeys.messages(chat.id)`, and closes the dialog.

## Intentional Improvements Over Old Code

- Split the 5,316-line monolith into focused, maintainable files under `src/features/modes/shared/chat-ui/components/chat-settings/`.
- Add explicit `type="button"` on all non-submit buttons so they never accidentally submit an enclosing form.
- Reuse a small shared toggle-row helper inside `chat-settings/` instead of repeating identical switch markup dozens of times.
