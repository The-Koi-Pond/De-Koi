# Clean-Room Spec: Characters Core Hooks & Lib Models (`TA-5a`)

Issue: `#1580` (Batch TA-5a)

## Scope

Rebuild the following 23 files under `src/features/catalog/characters/` from this specification alone without copying legacy source text:

### Group 1 — Query Keys & Core Hooks (11 files)

1. `src/features/catalog/characters/query-keys.ts`
2. `src/features/catalog/characters/hooks/use-characters.ts`
3. `src/features/catalog/characters/hooks/use-character-import-flow.ts`
4. `src/features/catalog/characters/hooks/use-character-editor-import-persona.ts`
5. `src/features/catalog/characters/hooks/use-character-editor-avatar.ts`
6. `src/features/catalog/characters/hooks/use-character-sprite-uploads.ts`
7. `src/features/catalog/characters/hooks/use-characters-panel-filters.ts`
8. `src/features/catalog/characters/hooks/use-characters-panel-selection.ts`
9. `src/features/catalog/characters/hooks/use-characters-panel-chat-actions.ts`
10. `src/features/catalog/characters/hooks/use-characters-panel-data.ts`
11. `src/features/catalog/characters/hooks/use-characters-panel-groups.ts`

### Group 2 — Pure Lib Models & Cache Helpers (12 files)

12. `src/features/catalog/characters/lib/character-search.ts`
13. `src/features/catalog/characters/lib/character-token-count.ts`
14. `src/features/catalog/characters/lib/character-maker-model.ts`
15. `src/features/catalog/characters/lib/import-drop.ts`
16. `src/features/catalog/characters/lib/character-editor-model.ts`
17. `src/features/catalog/characters/lib/character-import-file-classifier.ts`
18. `src/features/catalog/characters/lib/character-library-model.ts`
19. `src/features/catalog/characters/lib/character-sprites-model.ts`
20. `src/features/catalog/characters/lib/characters-panel-model.ts`
21. `src/features/catalog/characters/lib/character-query-cache.ts`
22. `src/features/catalog/characters/lib/blank-character-card.ts`
23. `src/features/catalog/characters/lib/character-import-model.ts`

## Global Constraints

- Follow ESLint, Prettier, `tsc -b`, `knip`, and `depcruise` architecture-boundary rules.
- CRITICAL: Never import `useMutation` directly from `@tanstack/react-query`; always import `useMutation` from `src/shared/hooks/use-mutation`.
- Preserve lazy loading of `character.schema.ts` inside `use-characters.ts` (`const loadCharacterSchemas = () => import("../../../../engine/contracts/schemas/character.schema")`) so Zod and character schemas are not eagerly pulled into the initial boot bundle!
- Preserve every unit test contract under `src/features/catalog/characters/`.

---

## Group 1: Query Keys & Hooks

### 1. `query-keys.ts`

Exports `characterKeys`:

- `all: ["characters"] as const`
- `list: () => [...characterKeys.all, "list"] as const`
- `summaries: () => [...characterKeys.all, "summaries"] as const`
- `summarySearch: (query: string) => [...characterKeys.summaries(), "search", query] as const`
- `librarySummaries: () => [...characterKeys.all, "library-summaries"] as const`
- `librarySummarySearch: (query: string) => [...characterKeys.librarySummaries(), "search", query] as const`
- `panelSummaries: () => [...characterKeys.all, "panel-summaries"] as const`
- `panelSummarySearch: (query: string) => [...characterKeys.panelSummaries(), "search", query] as const`
- `presence: () => [...characterKeys.all, "presence"] as const`
- `summaryDetail: (id: string) => [...characterKeys.summaries(), id] as const`
- `summaryByIds: (ids: string[]) => [...characterKeys.summaries(), "byIds", ...ids] as const`
- `chatSurfaceSummaryByIds: (ids: string[]) => [...characterKeys.all, "chat-surface-summaries", "byIds", ...ids] as const`
- `detail: (id: string) => [...characterKeys.all, "detail", id] as const`
- `versions: (id: string) => [...characterKeys.detail(id), "versions"] as const`
- `gallery: (id: string) => [...characterKeys.all, "gallery", id] as const`
- `groups: ["character-groups"] as const`

### 2. `hooks/use-characters.ts`

Re-exports `characterKeys`, `cacheCharacterListRecordFromResult`, `invalidateCharacterCollectionQueries`.
Exports types: `CharacterSummary`, `CharacterLibrarySummary`, `ChatSurfaceCharacterSummary`, `CharacterPanelSummary`, `UseCharacterOptions`, `CharacterGalleryImage`.

- Exact field projections (`CHARACTER_LIST_FIELDS = ["id", "memoryPersistence", "data", "comment", "avatarPath", "avatarFilePath", "avatarFilename", "createdAt", "updatedAt"]`):
  - `CHARACTER_SUMMARY_OPTIONS`: `data` selects `["name", "description", "personality", "scenario", "first_mes", "mes_example", "creator", "creator_notes", "character_version", "system_prompt", "post_history_instructions", "tags", "alternate_greetings", "character_book", "extensions"]`.
  - `CHARACTER_LIBRARY_SUMMARY_OPTIONS`: `data` selects ONLY `["name", "description", "personality", "creator", "character_version", "tags", "extensions.avatarCrop", "extensions.fav", "extensions.publicProfile"]` (must NOT include `scenario`, `first_mes`, `mes_example`, `creator_notes`, `system_prompt`, `post_history_instructions`, `alternate_greetings`, `character_book`, or whole `extensions`).
  - `CHAT_SURFACE_CHARACTER_SUMMARY_OPTIONS`: `data` selects `["name", "description", "personality", "scenario", "mes_example", "creator", "creator_notes", "character_version", "system_prompt", "post_history_instructions", "tags", "extensions.backstory", "extensions.appearance", "extensions.avatarCrop", "extensions.fav", "extensions.conversationStatus", "extensions.conversationStatusMessage", "extensions.conversationActivity", "extensions.conversationAvailabilityExplanation", "extensions.conversationAvatar", "extensions.nameColor", "extensions.dialogueColor", "extensions.boxColor", "extensions.publicProfile", "extensions.musicProfile", "extensions.sceneBackgrounds", "extensions.startsStaged"]` (must NOT include `first_mes`, `alternate_greetings`, `character_book`).
  - `CHARACTER_PANEL_SUMMARY_OPTIONS`: `data` selects `["name", "description", "personality", "creator", "character_version", "tags", "extensions.avatarCrop", "extensions.fav", "extensions.importMetadata", "extensions.nameColor", "extensions.publicProfile"]`.
- Normalizes avatar fields via `normalizeCharacterAvatarFields`.
- Queries:
  - `useCharacterSummaries(enabled = true, search?)`, `useCharacterLibrarySummaries(enabled = true, search?)`, `useCharacterPanelSummaries(enabled = true, search?)` — pass `{ search: trimmedQuery }` only when non-empty; `staleTime: 5 * 60_000`, `refetchOnWindowFocus: false`.
  - `useCharacter(id, options = {})`: `refetchOnMount: options.refreshDerivedOnMount ? "always" : undefined`, `staleTime: 5 * 60_000`, `refetchOnWindowFocus: false`.
  - `useCharactersByIds(ids, enabled = true)`: `useQueries` over deduped trimmed IDs.
  - `useCharacterSummariesByIds(ids, enabled = true)` and `useChatSurfaceCharacterSummariesByIds(ids, enabled = true)`: `whereIn: { field: "id", values: uniqueIds }`, returns results ordered by `uniqueIds`, stable empty array constant when disabled/empty.
- Mutations (lazy-loading `character.schema.ts` on mutation call!):
  - `useCreateCharacter()`: `createCharacterSchema.parse`, `refreshCharacterCollectionAfterMutation`.
  - `useUpdateCharacter()`: `characterApi.update(id, updateCharacterSchema.parse(data))`; `onSuccess` tries `cacheCharacterListRecordFromResult(qc, { character: data })` and only calls `invalidateCharacterCollectionQueries(qc)` if `!updated`, plus invalidates `detail(id)`, `summaryDetail(id)`, `versions(id)`.
  - `useCharacterVersions(id)`, `useRestoreCharacterVersion()`, `useDeleteCharacterVersion()`, `useSetCharacterVersionPinned()` (updates `character-versions` `{ pinned }` and invalidates `versions(characterId)`).
  - `useUploadAvatar()`, `useRemoveAvatar()` (invalidate record queries with `{ includeVersions: true }`).
  - `useDeleteCharacter()`: if `result?.deleted !== true`, invalidates collections; else if neither `list` nor `summaries` cache array exists, invalidates collections; always calls `removeCachedCharacterRecord(qc, id)`.
  - `useDuplicateCharacter()`: `storageCommandsApi.duplicate("characters", id)`, `refreshCharacterCollectionAfterMutation`.
- Gallery hooks: `useCharacterGalleryImages(characterId)` (resolves `url` via `resolveGalleryFileUrl`), `useUploadCharacterGalleryImage(characterId)` (`runGalleryUploadBatch`), `useDeleteCharacterGalleryImage(characterId)`, `useTagCharacterGalleryImage(characterId)`.
- Group hooks: `useCharacterGroups()`, `useCreateGroup()` (`createGroupSchema.parse`), `useUpdateGroup()` (`updateGroupSchema.parse`), `useDeleteGroup()`.

### 3. `hooks/use-character-import-flow.ts`

Exports `useCharacterImportFlow(open: boolean)`.

- Manages `status` (`"idle" | "loading" | "done"`), `results: ImportResultRow[]`, `dragOver`, `dropError`, `pendingLorebookChoice`, `tagImportMode` (`"all"`), `importMode` (`"new"`), `targetCharacterId` (`""`).
- In `"update"` mode: validates `targetCharacterId` is selected and `files.length === 1`. Creates a version snapshot (`storageApi.create("character-versions", { id: snapshotId, ...plan.snapshot })`) before calling `updateCharacter.mutateAsync(plan.patch)`, rolling back the snapshot if update fails, then deletes temporary `plan.importedId` (throwing `CharacterImportPartialSuccessError` if duplicate cleanup fails).
- Classifies files via `classifyCharacterImportFiles(files)`.
- When `importMode !== "update" && stCharacterFiles.length > 0 && importEmbeddedLorebook === undefined`, inspects embedded lorebooks via `inspectCharacterFilesForEmbeddedLorebooks(stCharacterFiles)` and pauses with `pendingLorebookChoice` if any found.
- Uploads ST batch via `importApi.stCharacterBatch(form)` (appending `files`, `fileTimestamps`, `importEmbeddedLorebook`, `tagImportMode`), imports embedded regex scripts safely via `importRegexScriptsForCharacter`, handles `marinaraPayloads` (`importApi.marinara`) and `marinaraPackages` (`importApi.marinaraFile`), caches created records via `cacheCharacterListRecordFromResult`, attaches `cardLintTarget` to result rows, invalidates character collections + `lorebookKeys.all` when a lorebook was imported.
- Handles drag events (`handleDrop` using `extractDroppedCharacterImportFiles`, `handleDragEnter`, `handleDragOver`, `handleDragLeave`) and `reset()`.

### 4. `hooks/use-character-editor-import-persona.ts`

Exports `useCharacterEditorImportPersona({ avatarPreview, formData })` -> `{ handleImportAsPersona, isImportingPersona }`.

- Validates trimmed `formData.name`, converts optional `formData.extensions.rpgStats` into `personaStats` (with default 4 bars: Satiety/Energy/Hygiene/Mood), creates persona via `useCreatePersona`, copies `avatarPreview` via `urlToDataUrl` + `useUploadPersonaAvatar` (showing partial-success error toast if avatar copy fails), toasts success/error.

### 5. `hooks/use-character-editor-avatar.ts`

Exports `useCharacterEditorAvatar({ characterId, currentAvatarCrop, dirtyRef, editRevisionRef, saving, setDirtyState, setExtensionValue })` -> `{ avatarPreview, avatarUploading, handleAvatarUpload, handleGeneratedAvatar, handleRemoveAvatar, isAvatarUploadInFlight, setAvatarPreview }`.

- Tracks `activeCharacterIdRef`, `latestAvatarUploadRef` (with `generateClientId()` token), and `avatarUploadInFlightRef` to prevent concurrent uploads and ignore stale completions after character switch.
- Guards against `saving` or an in-flight upload.
- Optimistically updates `avatarPreview` and clears `avatarCrop` extension when present; on failure rolls back preview, crop, and (only if `editRevisionRef.current` hasn't advanced) dirty flag.

### 6. `hooks/use-character-sprite-uploads.ts`

Exports `useCharacterSpriteUploads({ characterId, category, newExpression, setNewExpression })` -> `{ fileInputRef, folderInputRef, folderProgress, handleFolderUpload, handleUpload, startUpload, uploadSprite, uploading }`.

- Single file upload via `FileReader.readAsDataURL` + `useUploadSprite`, normalizing expression via `normalizeSpriteExpressionForCategory`.
- Folder upload filters image extensions (`png|jpg|jpeg|gif|webp|avif`), reads and batches uploads in chunks of `12` via `useUploadSprites`, updating `folderProgress: { done, total }` and toasting success/warning/error summary.

### 7. `hooks/use-characters-panel-filters.ts`

Exports `useCharactersPanelFilters(parsedCharacters: ParsedCharacterRow[], wholeLibrary: boolean)`.

- Manages `includedTags`, `excludedTags`, `tagsExpanded`, `favFilter` (`"all"`).
- Prunes stale included/excluded tags when `wholeLibrary` is true.
- `handleDeleteTag(tag)`: confirms via `showConfirmDialog`, updates affected characters with `Promise.allSettled`, clears tag selections and toasts success/warning/error.
- `toggleIncludedTag`, `toggleExcludedTag`, `clearTagFilters`, `cycleTag` (`off -> include -> exclude -> off`).

### 8. `hooks/use-characters-panel-selection.ts`

Exports `useCharactersPanelSelection({ sortedCharacters, deleteCharacter })`.

- Manages `selectionMode`, `selectedCharacterIds`, `exportingSelected`, `exportDialogOpen`, `includeMemoriesInExport`.
- `handleExportSelected(format)`: calls `exportApi.charactersBulk([...selectedCharacterIds], format, format === "native" ? { includeMemories } : undefined)` + `triggerDownloadWithToast`, resets `includeMemoriesInExport` in `finally`.
- `handleDeleteSelected()`: confirms via `showConfirmDialog`, runs `Promise.allSettled`, retains failed IDs on partial failure or exits selection mode on full success.

### 9. `hooks/use-characters-panel-chat-actions.ts`

Exports `useCharactersPanelChatActions()`.

- Manages `firstMesConfirm: CharacterFirstMessageConfirmation | null` and `pendingStartCharacterId`.
- `toggleCharacter(charId)` & `addGroupToChat(memberIds)`: updates `activeChat.characterIds` (preventing empty character list), and in non-conversation chats fetches full character record via `storageApi.get("characters", charId)` to offer first-message confirmation if the target is still in the active chat.
- `handleStartRoleplay`, `handleStartConversation`, `handleStartFanfic`, `handleStartTrance`, `handleStartNewChat` (delegates to `handleStartConversation`) via `useStartChatFromCharacter`.
- `handleAddFirstMessage(confirmation)`: verifies target still current, creates assistant message, appends non-blank `alternateGreetings` as inactive swipes via `storageApi.addChatMessageSwipe`, invalidates `chatKeys.messages(chatId)`.

### 10. `hooks/use-characters-panel-data.ts`

Exports `useCharactersPanelData(params)` -> `{ assigningGroup, charMap, filteredCharacters, parsedGroups, sortedCharacters }`.

- Builds `charMap` (with `characterAvatarUrl`, `avatarFilePath`, `avatarFilename`, `avatarCrop`, `isFavorite`), `filteredCharacters`, `sortedCharacters`, `parsedGroups`, and `assigningGroup`.

### 11. `hooks/use-characters-panel-groups.ts`

Exports `useCharactersPanelGroups()`.

- Manages folder UI state (`groupsExpanded`, `expandedGroupId`, `creatingGroup`, `newGroupName`, `editingGroupId`, `editGroupName`, `assigningToGroup`, `groupMembershipPending`).
- Optimistic create/rename with error rollback & toast.
- `toggleGroupMember` & `moveCharacterToGroup`: uses `buildGroupMembershipMoveChanges` + `applyGroupMembershipChangesWithRollback` guarded by `membershipMoveInFlightRef`, surfacing `GroupMembershipRollbackError` clearly.

---

## Group 2: Pure Lib Models & Cache Helpers

### 12. `lib/character-search.ts`

Exports `CharacterSearchData`, `CharacterScopedSearchTerm`, `CharacterSearchQuery`, `parseCharacterSearchQuery`, `getCharacterTagsFromData`, `characterHasAnyExcludedTag`, `countIncludedTagMatches`, `characterMatchesScopedSearchTerms`.

- Parses negated tags `(-|!)(tag:|#)` (quoted or bare) into lowercase `excludedTags`, and scoped terms `(name|title|comment|tag|tags|description|desc|personality):` (quoted or bare) into `scopedTerms` (normalizing `comment -> title`, `tags -> tag`, `desc -> description`), leaving remaining normalized text and whitespace-split lowercase `terms`.

### 13. `lib/character-token-count.ts`

Re-exports `formatEstimatedTokens` from `../../lib/card-token-recommendation`.
Exports `CharacterTokenData` and `estimateCharacterCardTokens(data)`: collects trimmed non-empty strings from `name`, `description`, `personality`, `scenario`, `first_mes`, `mes_example`, `creator_notes`, `system_prompt`, `post_history_instructions`, `alternate_greetings`, `extensions.{backstory,appearance,world,depth_prompt.prompt}`, and `character_book` (`name`, `description`, entries' `name`, `comment`, `content`, `keys`, `secondary_keys`), joins with `"\n"`, returns `estimateTextTokens(...)`.

### 14. `lib/character-maker-model.ts`

Exports `ConnectionRow`, `GeneratedCharacterData`, `parseTagsInput` (splits on comma/newline, case-insensitive dedupe preserving first casing), `mergeTags`, `buildGeneratedCharacterPublicProfile`, `nameKeywords`, `characterLorebookContent`.

### 15. `lib/import-drop.ts`

Exports `CHARACTER_IMPORT_UNSUPPORTED_FILE_MESSAGE`, `DroppedCharacterImportFiles`, `isSupportedCharacterImportFilename` (`.json`, `.png`, `.charx`, `.marinara`), `extractDroppedCharacterImportFiles` (checks `dataTransfer.items` for directories / non-file items before falling back to `dataTransfer.files`, returning exact error messages for folder, unsupported item, or empty drop).

### 16. `lib/character-editor-model.ts`

Exports `VERSION_COMPARE_FIELDS`, `DEFAULT_RPG_STATS`, `formatCharacterEditorField` (preserves `<style>...</style>` blocks intact when quote-formatting `creator_notes`!), `formatCharacterEditorExtension` (`backstory`, `appearance`, `depth_prompt`), `normalizeCharacterEditorData` (parses via `characterDataSchema.safeParse`, falling back to `characterExtensionsSchema.safeParse` for recoverable cards), `getVersionFieldValue`, `formatVersionTimestamp`, `getVersionTitle`, `initialCharacterEditorTab` (`"description"` if all 4 core fields blank, else `"metadata"`).

### 17. `lib/character-import-file-classifier.ts`

Exports `ClassifiedCharacterImportFiles` and `classifyCharacterImportFiles(files)`: rejects files over `MAX_CHARACTER_IMPORT_UPLOAD_BYTES` with `CHARACTER_IMPORT_SIZE_ERROR`; routes `.png` / `.charx` to `stCharacterFiles`; checks ZIP magic `0x50 0x4b` -> `marinaraPackages`; rejects unsupported filenames with `CHARACTER_IMPORT_UNSUPPORTED_FILE_MESSAGE`; parses JSON and routes `version === 1 && type.startsWith("marinara_")` to `marinaraPayloads`, else `stCharacterFiles`.

### 18. `lib/character-library-model.ts`

Exports `SortOption`, `CharacterRow`, `ParsedCharacterRow`, `parseCharacterRow`, `getText`, `getCharacterSummary` (via `resolveCharacterPublicProfile`), `getCharacterMeta`, `truncateText`, `gridColumnCount` (`>=1440 -> 4`, `>=1024 -> 3`, `>=640 -> 2`, else `1`), `isSortOption`, `readSessionSort` / `writeSessionSort` (`sessionStorage` key `"marinara:character-library-sort"`), `getCharacterSections`.

### 19. `lib/character-sprites-model.ts`

Exports `SpriteCategory = "expressions" | "full-body"`, `CharacterSpriteImageConnection`, `DEFAULT_EXPRESSIONS` (16 default expressions: `neutral`, `happy`, `sad`, `angry`, `surprised`, `embarrassed`, `thinking`, `laughing`, `worried`, `scared`, `disgusted`, `love`, `smirk`, `crying`, `determined`, `hurt`), `normalizeSpriteExpressionForCategory`, `displaySpriteExpressionForCategory`.

### 20. `lib/characters-panel-model.ts`

Exports `CharacterRow`, `ParsedCharacterRow`, `ParsedGroupRow`, `SortOption`, `FavoriteFilter`, `parseCharacterRows`, `getCharacterTags`, `getCharacterPreviewMetadata` (`by <creator> · v<version>`), `filterCharacterRows`, `collectCharacterTags`, `sortCharacterRows` (ranking by included-tag match count first, or favorite then tag match count for `"favorites"`), `parseCharacterGroups` (appends synthetic `"Ungrouped"` group `__ungrouped-characters__` only when both real groups and ungrouped characters exist).

### 21. `lib/character-query-cache.ts`

Exports:

- `normalizeCharacterAvatarFields<T>(character: T): T`: returns input unchanged if not a plain record; computes `avatarPath = characterAvatarUrl(character)`; returns input unchanged if own property `"avatarPath"` already equals `avatarPath`, else `{ ...character, avatarPath }`.
- `invalidateCharacterCollectionQueries(queryClient)`: invalidates query keys in exact order:
  1. `characterKeys.presence()`
  2. `characterKeys.list()`
  3. `characterKeys.summaries()`
  4. `characterKeys.librarySummaries()`
  5. `characterKeys.panelSummaries()`
- `cacheCharacterListRecordFromResult(queryClient, result): boolean`: expects `result` to be a non-array object whose `.character` property (after `normalizeCharacterAvatarFields`) is a non-array object with a string `id`. If valid, upserts into any cached array at `list()`, `summaries()`, `librarySummaries()`, `panelSummaries()` (if an element with the same `id` exists, shallow-merges `{ ...existing, ...record }`; otherwise prepends `[record, ...current]`), writes `detail(record.id)` and `summaryDetail(record.id)` via `setQueryData`, and returns `true` iff at least one collection cache array was updated.
- `removeCachedCharacterRecord(queryClient, id)`: invalidates `characterKeys.presence()`, filters out `id` from cached arrays at `list()`, `summaries()`, `librarySummaries()`, `panelSummaries()`, calls `removeQueries` for `detail(id)` and `summaryDetail(id)`, and invalidates `summaries()`, `librarySummaries()`, `panelSummaries()`.
- `refreshCharacterCollectionAfterMutation(queryClient, result)`: invalidates `characterKeys.presence()`, calls `cacheCharacterListRecordFromResult(queryClient, { character: result })`; if `!updated`, calls `invalidateCharacterCollectionQueries(queryClient)`; otherwise invalidates `summaries()`, `librarySummaries()`, `panelSummaries()`.
- `invalidateCharacterRecordQueries(queryClient, id, options?: { includeVersions?: boolean })`: calls `invalidateCharacterCollectionQueries(queryClient)`, invalidates `detail(id)` and `summaryDetail(id)`, and when `options?.includeVersions` is truthy also invalidates `versions(id)`.

### 22. `lib/blank-character-card.ts`

Exports `blankCharacterCreateInput(name, description = "")` (`format: "chara_card_v2"`, `character_version: "1.0"`) and `starterCharacterCreateInput(starter: StarterCharacter)` (sets `creator: "De-Koi"`, `creator_notes`, and staged `sceneBackgrounds` + `startsStaged: true` when `starter.staging` is present).

### 23. `lib/character-import-model.ts`

Exports `ImportResultRow`, `TagImportMode`, `CharacterImportMode`, `CharacterImportRow`, `CharacterImportUpdatePlan`, `CharacterImportPartialSuccessError`, `TAG_IMPORT_OPTIONS`, `characterImportDisplayName`, `buildCharacterImportUpdatePlan` (validates target ID, imported card data, and required string fields `name` & `description`; builds `patch` with `skipVersionSnapshot: true` and `snapshot` of pre-update target card).
