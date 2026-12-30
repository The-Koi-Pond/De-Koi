# Clean-Room Spec: Presets, Chat-Presets & Personas Core (`TA-6a`)

Issue: `#1580` (Batch TA-6a)

## Scope

Rebuild the following 21 files from this specification alone without copying legacy source text:

### Group 1 — Presets & Chat-Presets (9 files)

1. `src/features/catalog/presets/query-keys.ts`
2. `src/features/catalog/presets/shell.ts`
3. `src/features/catalog/presets/hooks/use-presets.ts`
4. `src/features/catalog/presets/components/CreatePresetModal.tsx`
5. `src/features/catalog/presets/components/ImportPresetModal.tsx`
6. `src/features/catalog/presets/components/ChoiceSelectionModal.tsx`
7. `src/features/catalog/presets/components/PresetsPanel.tsx`
8. `src/features/catalog/chat-presets/query-keys.ts`
9. `src/features/catalog/chat-presets/hooks/use-chat-presets.ts`

### Group 2 — Personas Core, Libs & Modals (7 files)

10. `src/features/catalog/personas/query-keys.ts`
11. `src/features/catalog/personas/hooks/use-personas.ts`
12. `src/features/catalog/personas/lib/persona-editor-model.ts`
13. `src/features/catalog/personas/lib/persona-sprites-model.ts`
14. `src/features/catalog/personas/components/PersonaAvatarImage.tsx`
15. `src/features/catalog/personas/components/modals/CreatePersonaModal.tsx`
16. `src/features/catalog/personas/components/modals/ImportPersonaModal.tsx`
17. `src/features/catalog/personas/components/modals/PersonaMakerModal.tsx`

### Group 3 — Personas Panel (4 files)

18. `src/features/catalog/personas/components/panel/PersonasSelectionToolbar.tsx`
19. `src/features/catalog/personas/components/panel/PersonaListItem.tsx`
20. `src/features/catalog/personas/components/panel/PersonaGroupsSection.tsx`
21. `src/features/catalog/personas/components/panel/PersonasPanel.tsx`

(Total: 21 files.)

## Global Constraints

- Follow ESLint, Prettier, `tsc -b`, `knip`, architecture-boundary (`depcruise`), and text-size rules (never use arbitrary font sizes below `0.5625rem`).
- CRITICAL: Never import `useMutation` directly from `@tanstack/react-query`; always import `useMutation` from `src/shared/hooks/use-mutation`.
- Preserve every unit test contract in:
  - `ChoiceSelectionModal.spec.tsx`
  - `PresetsPanel.spec.tsx`
  - `use-chat-presets.spec.ts`
  - `use-chat-presets.continuity-director.spec.tsx`
  - `use-personas.spec.ts`
  - `persona-editor-model.spec.ts`
  - `personas-panel-model.spec.ts`
  - `PersonaEditor.spec.tsx`
- Portals / Z-Index / Mobile (`390x844`): All modals use shared `Modal` component; `ChoiceSelectionModal` keeps its Confirm footer sticky (`sticky -bottom-4 z-10`); all panel rows respect `CatalogRowActions` responsive touch/hover layout without horizontal overflow.

---

## Group 1: Presets & Chat-Presets

### 1. `src/features/catalog/presets/query-keys.ts`

Exports `presetKeys`:

- `all: ["presets"] as const`
- `list: () => [...presetKeys.all, "list"] as const`
- `presence: () => [...presetKeys.all, "presence"] as const`
- `full: (id: string) => [...presetKeys.all, "full", id] as const`
- `sections: (presetId: string) => [...presetKeys.all, "sections", presetId] as const`
- `groups: (presetId: string) => [...presetKeys.all, "groups", presetId] as const`
- `choiceBlocks: (presetId: string) => [...presetKeys.all, "choices", presetId] as const`
- `default: () => [...presetKeys.all, "default"] as const`
- `defaultSummary: () => [...presetKeys.default(), "summary"] as const`

### 2. `src/features/catalog/presets/shell.ts`

Re-exports `*` from `./components/CreatePresetModal`, `./components/ImportPresetModal`, `./components/PresetEditor`, `./components/PresetsPanel`.

### 3. `src/features/catalog/presets/hooks/use-presets.ts`

Re-exports `presetKeys`.
Exports types `PromptPresetSummary` and `PresetFullData` (`{ preset: PromptPreset; sections: PromptSection[]; groups: PromptGroup[]; choiceBlocks: ChoiceBlock[] }`).

- `PRESET_SUMMARY_OPTIONS = { fields: ["id", "name", "description", "wrapFormat", "isDefault", "default", "author", "folderId", "sectionOrder"] }`.
- Serializes per-preset order-array updates (`presetOrderQueues`) when creating nested entities (`prompt-groups` -> `groupOrder`, `prompt-sections` -> `sectionOrder`, `prompt-variables` -> `variableOrder`), appending the created ID via `storageApi.update("prompts", presetId, updatePromptPresetSchema.parse({ [orderField]: [...currentOrder, newId] }))` if not already present.
- Validates create/update payloads with `createPromptGroupSchema`, `createPromptSectionSchema`, `createChoiceBlockSchema`, `updatePromptGroupSchema`, `updatePromptSectionSchema`, `updateChoiceBlockSchema`, `updatePromptPresetSchema`.
- Hooks:
  - `usePresets()`: `queryKey: presetKeys.list()`, `staleTime: 5 * 60_000`, `refetchOnWindowFocus: false`.
  - `usePresetSummaries()`: `queryKey: [...presetKeys.list(), "summaries"]`, same options.
  - `usePresetFull(id: string | null)`: fetches preset + sections, groups, choiceBlocks in parallel; throws `"Preset not found"` if missing; `enabled: !!id`, `staleTime: 5 * 60_000`, `refetchOnMount: "always"`.
  - `useDefaultPresetSummary()`: lists summaries and finds first where `boolish(p.isDefault ?? p.default, false)` is true (or `null`).
  - `useUpdatePreset()`, `useDeletePreset()`, `useDuplicatePreset()` (`storageCommandsApi.duplicate("prompts", id)`), `useSetDefaultPreset()` (`promptPresetApi.setDefault(id)`).
  - `useCreateGroup()`, `useUpdateGroup()`, `useDeleteGroup()`.
  - `useCreateSection()`, `useUpdateSection()`, `useDeleteSection()`, `useReorderSections()` (calls `promptNestedApi.reorder({ presetId, kind: "sections", ids: sectionIds })`, with optimistic `preset.sectionOrder` update + rollback on error + invalidate on settled).
  - `useCreateVariable()`, `useUpdateVariable()`, `useDeleteVariable()`, `useReorderVariables()` (calls `promptNestedApi.reorder({ presetId, kind: "variables", ids: variableIds })`, with optimistic `choiceBlocks` sort update + rollback + invalidate).

### 4. `src/features/catalog/presets/components/CreatePresetModal.tsx`

Exports `CreatePresetModal({ open, onClose })`.

- Uses `useMutation` from `../../../../shared/hooks/use-mutation` calling `storageApi.create("prompts", createPromptPresetSchema.parse(data))`, invalidating `["presets"]`.
- Default parameters: `{ temperature: 0.9, maxTokens: 8192, topP: 0.95, frequencyPenalty: 0, presencePenalty: 0, assistantPrefill: "", customParameters: {} }`.
- Renders `<Modal open={open} onClose={onClose} title="Create Preset" width="max-w-sm">` with Name `*` (`autoFocus`, Enter submits), Description (Enter submits), Cancel and Create buttons.
- On success: closes modal, resets fields, and opens `openPresetDetail(presetId)` if an `id` was returned. Shows error toast via `toUserMessage`.

### 5. `src/features/catalog/presets/components/ImportPresetModal.tsx`

Exports `ImportPresetModal({ open, onClose })`.

- Multi-file `.json` drag-and-drop & file picker inside `<Modal title="Import Preset">`.
- Detects Marinara v1 envelope (`json.version === 1 && typeof json.type === "string" && json.type.startsWith("marinara_")`) -> calls `importApi.marinara` with `timestampOverrides`; otherwise calls `importApi.stPreset` with `__filename` (sans `.json`) and `timestampOverrides`.
- Invalidates all queries (`qc.invalidateQueries()`) if any file succeeded; displays summary banner and scrollable per-file list; resets state on close.

### 6. `src/features/catalog/presets/components/ChoiceSelectionModal.tsx`

Exports `ChoiceSelectionModal({ open, onClose, presetId, chatId, existingChoices = {} })`.

- Loads `usePresetFull(presetId)`, `useUpdateChatMetadata()`, `useUpdatePreset()`.
- Normalizes choice blocks (supporting both camelCase and legacy snake_case `variable_name`, `multi_select`, `random_pick`, `visibility_rule`, `default_choices`, and JSON-stringified `options`).
- Computes `baseSelections` from `existingChoices` -> `defaultChoices` -> `[]` (multiSelect) or first option value (single-select), sanitizing invalid/stale values against current options (preserving `""` for single-option boolean toggle).
- Resets `overrides` whenever `open` transitions `false -> true`. Auto-closes when `open && presetId && !isLoading && (isError || variables.length === 0)`.
- Filters `visibleVariables` via `choiceVariableVisible(v.visibilityRule, selections)`.
- Renders `<Modal open={open} onClose={onClose} title="Story options" width="max-w-lg">`.
- Variable headings `<h4 title={`Preset variable {{${v.variableName}}}`}>{v.question}</h4>` — never displays raw `{{variableName}}` in visible text!
- Supports 3 modes: multi-select checkboxes (`Multi-select` / `Random pick` badge), single-option boolean toggle (`Boolean toggle` badge), and single-select radio buttons; option details rendered via `choiceOptionDisplayText(opt)`.
- Pinned sticky footer (`className="sticky -bottom-4 z-10 ..."`): `"Save as default"` switch (`role="switch"`), `"Skip"` button, and `"Confirm Choices"` button calling `updateMetadata.mutate({ id: chatId, presetChoices: selections }, { onSuccess: () => onClose() })` (and `updatePreset.mutate({ id: presetId, defaultChoices: selections })` when `saveAsDefault` is enabled).

### 7. `src/features/catalog/presets/components/PresetsPanel.tsx`

Exports `PresetsPanel()`.

- Uses `CatalogActionBar` (`tone="koi"`, Create/Import/Select), `CatalogSearchStrip` (`placeholder="Search presets"`), bulk selection toolbar (`Select visible`, `Clear`, `Move to folder…`, `Delete`, `Export ZIP` via `exportApi.promptsBulk`, `Done`), library folders (`useLibraryFolders("presets")`, create/inline-rename/delete/collapse, drag-and-drop with `application/x-de-koi-preset-id`, `data-preset-library-folder-id`, `data-preset-library-root`), loading shimmers, folder error retry + flat fallback.
- Preset switching (`selectPreset`):
  - Rejects conversation mode with toast.
  - Atomically updates `promptPresetId` via `await updateChat.mutateAsync({ id: activeChat.id, promptPresetId: newId })` THEN clears `presetChoices` via `await updateMetadata.mutateAsync({ id: activeChat.id, presetChoices: {} })`.
  - If `updateChat.mutateAsync` fails, does NOT call `updateMetadata`.
  - If `updateMetadata.mutateAsync` fails after `updateChat` succeeded, rolls back `await updateChat.mutateAsync({ id: activeChat.id, promptPresetId: previousId })` (and toasts rollback failure if rollback also throws).
  - If `newId` is non-null, checks `storageApi.list("prompt-variables", { filters: { presetId: newId } })` and opens `ChoiceSelectionModal` if non-empty.
- Each preset row (`div.group`) has `<CatalogRowActions>` with:
  - Conditional `"Assign to chat"` / `"Unassign from chat"` (`title={assignTitle}`) when `canAssignToActiveChat`.
  - `"Default preset"` / `"Set as default"` (`Star`), `"Copy"` (`Copy`), `"Delete"` (`Trash2`).
- Below presets list: renders `<RegexScriptsSection title="Regexes" className="mt-1" />`, collapsible `"Functions"` `PanelSection` listing `customToolRows` (create `+`, name/type/param count/script-disabled badge, toggle enabled via `setCustomToolEnabled.setEnabled`, edit, confirm-delete), and `<ChoiceSelectionModal>` when `activeChat` exists.

### 8. `src/features/catalog/chat-presets/query-keys.ts`

Exports `chatPresetKeys`: `all: ["chat-presets"] as const`, `list: (mode?: ChatMode | null) => [...chatPresetKeys.all, "list", mode ?? "all"] as const`, `detail: (id: string) => [...chatPresetKeys.all, "detail", id] as const`, `active: (mode: ChatMode) => [...chatPresetKeys.all, "active", mode] as const`.

### 9. `src/features/catalog/chat-presets/hooks/use-chat-presets.ts`

Exports:

- `sanitizeChatPresetSettings(settings, mode?)`: preserves `connectionId`, preserves `promptPresetId` unless `mode === "conversation"`, filters `settings.metadata` to strip `CHAT_PRESET_EXCLUDED_METADATA_KEYS` and any key starting with `"scene"`, validates with `chatPresetSettingsSchema.parse`.
- `createChatPresetExportEnvelope(preset)` -> `{ type: "marinara_chat_preset", version: 1, exportedAt, data: { name, mode, settings: sanitizeChatPresetSettings(...) } }`.
- `parseChatPresetImportEnvelope(envelope)`: validates envelope object, `type === "marinara_chat_preset"`, trimmed name (max 120, non-empty), `chatModeSchema.parse(data.mode)`, sanitized settings, returns `createChatPresetSchema.parse(...)`.
- `buildChatPresetApplicationPatch(preset, chat)`: merges `CHAT_PRESET_METADATA_DEFAULTS` (`agentOverrides: {}`, `agentConnectionOverrides: {}`, `agentRunIntervalOverrides: {}`, `activeAgentIds: []`, `activeToolIds: []`) with sanitized preset metadata + `appliedChatPresetId: preset.id`, defaults `enableAgents` from `activeAgentIds.length > 0` when not explicitly present, sets `connectionId` and `promptPresetId` (`null` for `"conversation"` mode). Never leaks excluded keys (like `roleplayContinuityDirector`).
- Per-chat serialized application queue (`chatPresetApplicationQueues` Map): ensures concurrent `applyChatPresetToChat` calls for the SAME `chatId` execute sequentially even across hook unmounts and release on rejection, while different chats run in parallel.
- React Query hooks: `useChatPresets`, `useUpdateChatPreset`, `useCreateChatPreset`, `useSaveChatPresetSettings`, `useDuplicateChatPreset`, `useSetActiveChatPreset`, `useDeleteChatPreset`, `useImportChatPreset`, `useApplyChatPreset`.
- `applyUserStarredChatPreset(queryClient, { mode, chatId })`: fetches chat presets list, finds active non-default preset for `mode`, applies and invalidates chat detail + list.
- Roleplay workflow profile application & revert (`ApplyRoleplayWorkflowProfileInput`, `ApplyRoleplayWorkflowProfileResult`, `RevertRoleplayWorkflowProfileInput`, `RevertRoleplayWorkflowProfileResult`, `applyRoleplayWorkflowProfile`, `revertRoleplayWorkflowProfile`, `useApplyRoleplayWorkflowProfile`, `useCreateInitialContinuityPlan`, `useRevertRoleplayWorkflowProfile`):
  - Exact behavior verified by `use-chat-presets.spec.ts` and `use-chat-presets.continuity-director.spec.tsx`:
    - Rejects non-Roleplay chat before calling `resolveCapabilities` or writing.
    - Compares previews ignoring `baseline.continuityDirector.connectionId` and `hasSourceSnapshot`; returns `{ outcome: "stale", ... }` without writing if mismatched.
    - For `"local-assist"`, requires `isLocalSidecarAssignmentReady` when local assist agents are selected; rechecks each agent, omits unavailable ones (`omittedLocalAgentIds` vs `skippedLocalRoutingAgentIds`).
    - Re-reads `latestChat` before building patch (`buildRoleplayWorkflowProfilePatch`) with `latestChat.metadata.roleplayContinuityDirector`, checks staleness again, computes `shouldCreateContinuityPlan = selected.has("continuity-director") && !latestResolution.baseline.continuityDirector.enabled && !latestResolution.baseline.continuityDirector.hasPlan`, writes atomically via `storage.updateChatIfUnchanged` using `expectedValuesForWorkflowPatch` (including `enableAgents` expectation when `activeAgentIds` is patched without `enableAgents`), returning `"stale"` if `!conditional.updated`.
    - `revertRoleplayWorkflowProfile` retries up to 3 conditional writes while receipt still matches `requestedReceipt`; returns `"not_applied"`, `"stale"`, or `"reverted"`, throwing after 3 conflicts.
    - All 3 workflow hooks invalidate `chatKeys.detail(chatId)`, `chatKeys.list()`, and `roleplayContinuityDirectorKeys.state(chatId)` in `onSettled`.

---

## Group 2: Personas Core, Libs & Modals

### 10. `src/features/catalog/personas/query-keys.ts`

Exports `personaKeys`: `list`, `summaries`, `presence`, `summaryDetail(id)`, `detail(id)`, `gallery(id)`, `activeSummary`, `groups`, `groupDetail(id)`.

### 11. `src/features/catalog/personas/hooks/use-personas.ts`

Re-exports `personaKeys`. Exports `PersonaSummary`, `PersonaGalleryImage`, `invalidatePersonaCollectionQueries`, and hooks:

- `usePersonas`, `usePersonaSummaries`, `usePersonaSummary`, `usePersona`, `useActivePersonaSummary`.
- Normalizes `avatarPath` via `personaAvatarUrl` on list/get responses.
- `invalidatePersonaCollectionQueries(qc)` invalidates `presence`, `list`, `summaries`, and `activeSummary` (each with `exact: true`).
- Mutations: `useCreatePersona`, `useUpdatePersona` (optimistically updates `detail(id)` and `list` cache before invalidating), `useDeletePersona` (removes `detail(id)` + `summaryDetail(id)` + invalidates), `useDuplicatePersona`, `useActivatePersona`, `useUploadPersonaAvatar`.
- Gallery hooks: `usePersonaGalleryImages` (resolves `url` via `resolveGalleryFileUrl`), `useUploadPersonaGalleryImage` (`runGalleryUploadBatch`), `useDeletePersonaGalleryImage`, `useTagPersonaGalleryImage`.
- Group hooks: `usePersonaGroups`, `useCreatePersonaGroup`, `useUpdatePersonaGroup`, `useDeletePersonaGroup`.

### 12. `src/features/catalog/personas/lib/persona-editor-model.ts`

Exports `AltDescriptionEntry`, `PersonaRPGStats`, `PersonaStatsData`, `PersonaFormData`, `PersonaSavePayload`, `PersonaRow`, `DEFAULT_RPG_STATS`, `DEFAULT_PERSONA_STATS`, `buildPersonaFormData`, `buildPersonaSavePayload`.

- Normalizes tags via `normalizePersonaTags`, parses `avatarCrop` via `parseAvatarCropJson`, parses `personaStats` (string or object, defaulting missing `bars`/`rpgStats`/`hp` from cloned defaults), formats text fields and `altDescriptions` via `formatTextQuotes(value, quoteFormat)` on save.

### 13. `src/features/catalog/personas/lib/persona-sprites-model.ts`

Exports `PersonaSpriteCategory = "expressions" | "full-body"`, `normalizeSpriteExpression`, `displaySpriteExpression`, `getPortraitExpressionNames`, `getVisibleSprites`, `getExistingSpriteExpressions`, `getSuggestedSpriteExpressions`.

- Uses `full_` prefix convention (`/^full_/i`) for `"full-body"` category; 12 default expressions (`neutral`, `happy`, `sad`, `angry`, `surprised`, `scared`, `disgusted`, `thinking`, `laughing`, `crying`, `blushing`, `smirk`).

### 14. `src/features/catalog/personas/components/PersonaAvatarImage.tsx`

Exports `PersonaAvatarImageSource` and `PersonaAvatarImage` delegating to shared `<AvatarImage>` with `src={persona.avatarPath}`, `avatarFilePath`, `avatarFilename`, `alt={alt ?? persona.name ?? ""}`, `crop={persona.avatarCrop}`, `className`, `draggable = false`, `imageStyle={style}`, `thumbnailSize`.

### 15. `src/features/catalog/personas/components/modals/CreatePersonaModal.tsx`

Exports `CreatePersonaModal({ open, onClose })`.

- `<Modal title="Create Persona" width="max-w-sm">`: Name `*` input (`autoFocus`, Enter submits), calls `useCreatePersona().mutateAsync({ name: name.trim(), description: "" })`, closes, resets, calls `openPersonaDetail(personaId)`, toasts on error.

### 16. `src/features/catalog/personas/components/modals/ImportPersonaModal.tsx`

Exports `ImportPersonaModal({ open, onClose })`.

- Multi-file `.json,.marinara` drop zone & picker inside `<Modal title="Import Persona">`.
- Detects ZIP magic bytes (`0x50 0x4b`) -> `importApi.marinaraFile` with JSON `timestampOverrides`.
- Detects Marinara v1 JSON envelope (`version === 1 && type.startsWith("marinara_")`) -> `importApi.marinara` with `timestampOverrides`.
- Otherwise creates directly via `storageApi.create("personas", ...)` normalizing string/JSON fields and `normalizePersonaTags(json.tags)`.
- Calls `invalidatePersonaCollectionQueries(qc)` when any import succeeds; displays summary and scrollable per-file list; resets on close.

### 17. `src/features/catalog/personas/components/modals/PersonaMakerModal.tsx`

Exports `PersonaMakerModal({ open, onClose })`.

- Filters language connections via `filterLanguageGenerationConnections`, auto-selects first connection, streams `generatePersonaMaker({ llm: llmApi }, { prompt, connectionId, streaming: enableStreaming }, abort.signal)`, shows `<DekiWorkingWindow visible={streaming || saving} />`, streaming preview (last 500 chars), error banner, and generated preview card with `"Save & Edit Persona"` button calling `useCreatePersona` and `openPersonaDetail(personaId)`. Aborts active stream on modal close.

---

## Group 3: Personas Panel

### 18. `src/features/catalog/personas/components/panel/PersonasSelectionToolbar.tsx`

Exports `PersonasSelectionToolbar` (`selectedCount`, `visibleCount`, `exportingSelected`, `onSelectVisible`, `onClearSelection`, `onOpenExportDialog`, `onDone`).

### 19. `src/features/catalog/personas/components/panel/PersonaListItem.tsx`

Exports `PersonaListItem`: emerald active ring + badge, selection checkbox, avatar upload button (`Change avatar for ...`), keyboard-accessible `role="button" data-row-action` content block (Enter/Space ignoring repeat), right-edge `<CatalogRowActions>` (`Set as active` when not active, `Duplicate`, `Delete`), drag support, and folder-assignment highlight state.

### 20. `src/features/catalog/personas/components/panel/PersonaGroupsSection.tsx`

Exports `PersonaGroupDropTarget` and `PersonaGroupsSection`: collapsible `"Folders (N)"` section with create-folder inline input, per-group expand/collapse/rename/delete (confirm via `showConfirmDialog`)/assign-members (`UserPlus`), drag-drop target highlighting (treating synthetic group as `{ kind: "root" }`), member list with `<PersonaAvatarImage thumbnailSize={64} />` and remove button (`UserMinus`), and active assignment banner.

### 21. `src/features/catalog/personas/components/panel/PersonasPanel.tsx`

Exports `PersonasPanel`: composes `CatalogActionBar` (`tone="jade"`), `PersonasFilterBar`, `PersonasSelectionToolbar`, `ExportFormatDialog` (`exportApi.personasBulk`), hidden avatar `<input type="file" accept="image/*" />`, `PersonaGroupsSection`, loading shimmers, empty state, and `data-persona-group-root` drop container mapping `PersonaListItem`. Uses `applyGroupMembershipChangesWithRollback` / `buildGroupMembershipMoveChanges` for folder membership moves and `application/x-de-koi-persona-id` drag MIME. Prunes stale tag filters once personas load and supports confirmed tag deletion across personas.
