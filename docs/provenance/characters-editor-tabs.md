# Clean-Room Spec: Character Editor, Tabs, Sprites & Memories (`TA-5b1`)

Issue: `#1580` (Batch TA-5b1 — first half of remaining `src/features/catalog/characters/components/`).

## Scope (29 files across 2 builder groups)

### Group A — Editor Shell & Core Tabs (15 files)

1. `src/features/catalog/characters/components/CharacterEditorSectionHeader.tsx`
2. `src/features/catalog/characters/components/CharacterEditorUnsavedWarning.tsx`
3. `src/features/catalog/characters/components/CharacterEditorTabRail.tsx`
4. `src/features/catalog/characters/components/CharacterEditorHeader.tsx`
5. `src/features/catalog/characters/components/CharacterEditorDialogs.tsx`
6. `src/features/catalog/characters/components/CharacterEditorTabContent.tsx`
7. `src/features/catalog/characters/components/CharacterEditor.tsx`
8. `src/features/catalog/characters/components/CharacterDescriptionTab.tsx`
9. `src/features/catalog/characters/components/CharacterTextareaTab.tsx`
10. `src/features/catalog/characters/components/CharacterMetadataTab.tsx`
11. `src/features/catalog/characters/components/CharacterDialogueTab.tsx`
12. `src/features/catalog/characters/components/CharacterAdvancedTab.tsx`
13. `src/features/catalog/characters/components/CharacterColorsTab.tsx`
14. `src/features/catalog/characters/components/CharacterStatsTab.tsx`
15. `src/features/catalog/characters/components/CharacterLorebookTab.tsx`

### Group B — Sprites, Gallery, Versions, Memories & AI Generators (14 files)

16. `src/features/catalog/characters/components/ConversationAvatarControl.tsx`
17. `src/features/catalog/characters/components/CharacterVersionHistoryPanel.tsx`
18. `src/features/catalog/characters/components/CharacterFieldGenerationButton.tsx`
19. `src/features/catalog/characters/components/CharacterLorebookGenerationButton.tsx`
20. `src/features/catalog/characters/components/EnhancedOpeningGenerator.tsx`
21. `src/features/catalog/characters/components/CharacterGalleryTab.tsx`
22. `src/features/catalog/characters/components/CharacterMemoriesTab.tsx`
23. `src/features/catalog/characters/components/MemoryLifespanReview.tsx`
24. `src/features/catalog/characters/components/CharacterSpritesTab.tsx`
25. `src/features/catalog/characters/components/CharacterSpriteUploadPanel.tsx`
26. `src/features/catalog/characters/components/CharacterSpriteGrid.tsx`
27. `src/features/catalog/characters/components/CharacterSpriteDeleteDialog.tsx`
28. `src/features/catalog/characters/components/CharacterSpriteEditors.tsx`
29. `src/features/catalog/characters/components/CharacterSpriteInfoCard.tsx`

## Global Constraints

- Follow ESLint, Prettier, `tsc -b`, `knip`, and `dependency-cruiser` rules.
- Never import `useMutation` directly from `@tanstack/react-query` (use `src/shared/hooks/use-mutation`).
- Never use font sizes below `0.5625rem` (9px).
- CRITICAL Playwright E2E compatibility (`tests/e2e/sprite-editors-replay.spec.ts` scenarios 1–20):
  - `CharacterSpriteGrid`: preview button MUST have `title="Open wand cleanup"`, `<img alt={sprite.expression} />`; frame button `title="Frame"`, download `title="Download"`, replace `title="Replace"`, delete `title="Delete"`.
  - `CharacterSpriteUploadPanel`: category buttons `"Facial Expressions"` and `"Full-body"`.
  - `CharacterSpritesTab`:
    - Frame apply success toast: `Framed ${displayExpression(expression)} sprite.`; error catches and toasts `getErrorMessage(error, "Couldn't save framed sprite. Try again.")`.
    - Wand cleanup apply success toast: `Cleaned ${displayExpression(expression)} sprite.`; error catches and toasts `getErrorMessage(error, "Couldn't save cleaned sprite. Try again.")`.

## Portals / Z-Index / Mobile (`390x844`) Contract

- **Gallery lightbox (`CharacterGalleryTab`)**: `fixed inset-0 z-[100]` (`role="dialog"`, `aria-modal="true"`), `max-md:pt-[env(safe-area-inset-top)]`, Tab focus trap, Escape & backdrop close, restores previous focus on close.
- **Generated field preview (`CharacterFieldGenerationButton`)**: `fixed inset-0 z-50` with `max-md:pt-[max(1.5rem,env(safe-area-inset-top))]` backdrop + centered card.
- **Modals (`CharacterVersionHistoryPanel`, `EnhancedOpeningGenerator`, `CharacterSpriteDeleteDialog`, `CharacterEditorDialogs`)**: delegate to shared `Modal` / `ExportFormatDialog` / `AvatarGenerationModal`; prevent closing while saving/deleting.
- **Header & tab rail on mobile (`390x844`)**: `CharacterEditorHeader` wraps actions + Save into a single right-aligned row under the avatar/name on `md:hidden`; `CharacterEditorTabRail` switches to horizontal scrollable single row on `@max-xl` with edge fade masks; hover actions on sprite/gallery cards stay visible on mobile (`max-md:opacity-100`).

---

## Group A Contracts

### 1. `CharacterEditorSectionHeader.tsx`

- Export `CharacterEditorSectionHeader({ title, subtitle })`: `mb-4`, `<h2 className="text-lg font-bold">{title}</h2>`, optional subtitle `<p className="mt-0.5 text-xs text-[var(--muted-foreground)]">`.

### 2. `CharacterEditorUnsavedWarning.tsx`

- Export `CharacterEditorUnsavedWarning({ avatarUploading, saving, onDiscard, onKeepEditing, onSaveAndClose })`: amber warning bar `"You have unsaved changes. Close without saving?"` with `"Keep editing"`, `"Discard & close"` (disabled when `avatarUploading`), and `"Save & close"` (disabled when `saving || avatarUploading`).

### 3. `CharacterEditorTabRail.tsx`

- Export `CharacterEditorTabId` union (`"metadata" | "description" | "personality" | "backstory" | "appearance" | "scenario" | "dialogue" | "sprites" | "gallery" | "colors" | "stats" | "memories" | "behavior" | "advanced" | "lorebook"`) and `CharacterEditorTabRail({ activeTab, onTabChange })`.
- `<nav aria-label="Character sections">`, sets `aria-current="page"` on active tab, observes horizontal scroll/resize for left/right fade masks, scrolls active tab into view when overflowing.

### 4. `CharacterEditorHeader.tsx`

- Export `CharacterEditorHeader(props)`: Back button (`title="Back"`), clickable/keyboard (`Enter`/`Space`) avatar box (`role="button"`, `aria-label="Upload avatar"`) with hidden file input, optional `"Generate avatar"` wand button (when `imageGenerationAvailable`) and `"Remove avatar"` button (when `avatarPreview`), editable name & title/comment inputs, metadata line (`by <creator> | No creator · v<version> · # <tokens>` + `role="status"` `"Refreshing behavior profile"` when `refreshingDerivedArtifact`), action buttons (`Start Chat`, favorite toggle, `Export character`, `Import character as persona`, `Duplicate character`, `Delete character`), and `Save` button (`Updating…` / `Saving…` / `Save`).

### 5. `CharacterEditorDialogs.tsx`

- Export `CharacterEditorDialogs(props)`: manages `includeMemories` checkbox (resets on open/close), renders `ExportFormatDialog` (`showPngOption`, `showCardV3Options`, calling `exportApi.characterPng` for `"compatible-png"` else `exportApi.character` + `triggerDownloadWithToast` / `toastExportError`) and `AvatarGenerationModal`.

### 6. `CharacterEditorTabContent.tsx`

- Export `CharacterEditorTabContent(props)`: renders active tab inside scrollable `max-w-2xl` container. `"appearance"` tab renders `CharacterTextareaTab` plus 4 text inputs (`selfieLookTags`, `selfieOutfitTags`, `selfieHeadwearTags`, `selfieAvoidTags`) and `"Selfie connection"` `<select>` (`selfieImageConnectionId`) with `HelpTooltip`s. Routes all 15 tabs cleanly.

### 7. `CharacterEditor.tsx`

- Export `CharacterEditor()`: loads `useCharacter(characterId, { refreshDerivedOnMount: true })`, filters & sorts `image_generation` connections (default first), opens on `"description"` (or `"memories"` when `characterDetailDestination === "memories"`), preserves unsaved local edits across refetches (`dirtyRef`, `editRevisionRef`), syncs `setEditorDirty`, manages card-length token toast warnings (`getCardLengthToastActions`), handles save (blocking while `isAvatarUploadInFlight()`), `handleSaveEnhancedOpeningAlternate` (`buildEnhancedOpeningSavePatch`), `handleBehavioralInterpretationChange` (immediate optimistic patch with rollback when clean, or local dirty update when dirty), confirmed delete/remove-avatar, duplicate, start-chat (auto-saving if dirty), and close/unsaved warning.

### 8–9. `CharacterDescriptionTab.tsx` & `CharacterTextareaTab.tsx`

- `CharacterDescriptionTab`: Description header + `CharacterFieldGenerationButton` + expand button -> 12-row textarea, character count, `ExpandedTextarea`.
- `CharacterTextareaTab`: reusable tab with optional `CharacterFieldGenerationButton`, expand button, textarea, character count, `ExpandedTextarea`.

### 10. `CharacterMetadataTab.tsx`

- Export `CharacterMetadataTab(props)`: `AvatarCropWidget` (when `avatarPreview`), Name / Creator / Version (`+ CharacterVersionHistoryPanel`) / Talkativeness slider (`0..1`, step `0.05`), `TagInput` with direct `CharacterFieldGenerationButton` (`field="tags"` deduping case-insensitively), **Public Profile** section (`displayName`, `handle`, `bio`, `bannerImage` with per-field `generateCharacterPublicProfileField` wand buttons, abort refs, status/alert banners, and banner generation uploading inline data URLs via `galleryApi.uploadCharacterDataUrl`), **Music Taste** section (`publicListeningEnabled` checkbox, `favoriteSongs`, `favoriteArtists`, `favoriteGenres`, `vibeNotes` with direct generation buttons & `character-music-profile` serializers), and **Creator Notes** with generation + `ExpandedTextarea`.

### 11. `CharacterDialogueTab.tsx`

- Export `CharacterDialogueTab(props)`: First Message (with generator + expand), `EnhancedOpeningGenerator`, Alternate Greetings list (`+ Add`, edit, expand, delete), Example Dialogue (`<START>` hint, monospace 10-row textarea, generator + expand), and `ExpandedTextarea` modals.

### 12. `CharacterAdvancedTab.tsx`

- Export `CharacterAdvancedTab(props)`: System Prompt, Post-History Instructions, and Depth Prompt card (`prompt`, `depth` 0–100, `role` system/user/assistant), each with `CharacterFieldGenerationButton` and `ExpandedTextarea`.

### 13. `CharacterColorsTab.tsx`

- Export `CharacterColorsTab(props)`: `"Extract Colors from Avatar"` (`extractColorsFromImage`), message preview (gradient or solid `nameColor`, `boxColor`), two `ColorPicker`s, `"How colors work"` info card, `TrackerCardColorControls` (serialized via `serializeTrackerCardColorConfig`), and `ConversationAvatarControl`.

### 14. `CharacterStatsTab.tsx`

- Export `CharacterStatsTab(props)`: `"Enable RPG Stats"` checkbox; when enabled shows HP max input, `"Attributes"` list with stable client IDs, AI generate wand (`generateCharacterRpgStatsConfig`) + error alert, Add/remove rows, and `"How stats work"` card.

### 15. `CharacterLorebookTab.tsx`

- Export `CharacterLorebookTab(props)`: header + `CharacterLorebookGenerationButton`, `LorebookAssignmentSection`, optional embedded lorebook banner (`Import` / `Reimport Embedded Lorebook` calling `characterApi.importEmbeddedLorebook` and invalidating `lorebookKeys.all` + `characterKeys.detail(characterId)`, plus `"Edit Linked Lorebook"` verified via `useLorebook`), and embedded entries preview list / empty state.

---

## Group B Contracts

### 16. `ConversationAvatarControl.tsx`

- Export `parseConversationAvatarOverride(value)` and `ConversationAvatarControl({ characterId, value, onChange })`.
- Modes: `"default"`, `"hide"`, `"emoji"`, `"sprite"`, `"gallery"`. Keeps `draftMode` for asset modes before an item is selected; lazy-fetches `useSprites` / `useCharacterGalleryImages` only when active; shows emoji input (`aria-label="Avatar emoji"`) or asset grid (`AvatarImage`).

### 17. `CharacterVersionHistoryPanel.tsx`

- Export `CharacterVersionHistoryPanel({ characterId, currentData, currentComment, currentAvatarPath })`: returns `null` if `!characterId`; lists saved versions with pin/unpin (unpin confirms with destructive dialog), restore (confirms), delete (confirms), and click-to-open comparison `Modal` (`width="max-w-5xl"`) over `VERSION_COMPARE_FIELDS`.

### 18. `CharacterFieldGenerationButton.tsx`

- Export `CharacterFieldGenerationButton({ field, data, comment, mode = "preview", onApply, className })`: calls `connectionCatalogApi.resolveDefaultTextConnectionId()` + `generateCharacterField`, either applies directly with toast or opens editable preview overlay (`DepthPrompt`, comma-separated array, or string textarea) with Cancel / Apply.

### 19. `CharacterLorebookGenerationButton.tsx`

- Export `CharacterLorebookGenerationButton({ characterId, data })`: shows `DekiWorkingWindow` while streaming `generateLorebookMaker`, creates lorebook (`DEFAULT_CHARACTER_LOREBOOK_SCOPE = { mode: "all", chatIds: [] }`, `generatedBy: "lorebook-maker"`) and validates/creates entries via `createLorebookEntrySchema`, invalidates lorebook + character queries, toasts count, and opens the new lorebook detail view.

### 20. `EnhancedOpeningGenerator.tsx`

- Export `EnhancedOpeningGenerator({ data, comment, onSaveAlternate })`: checks text connection availability via `connectionCatalogApi.listAvailable()`, lets user pick `agencyGuidance` (`strict` | `preserve`) and `targetLength` (`similar` | `shorter`), calls `generateEnhancedOpening`, opens `"Opening workshop"` `Modal` (`width="max-w-5xl"`) with Original vs editable Candidate, reason tags, stale-fingerprint alert, validation warnings/errors, Retry / `"Regenerate from current"`, and `"Save as alternate"`.

### 21. `CharacterGalleryTab.tsx`

- Export `CharacterGalleryTab({ characterId, characterName })`: hooks from `use-characters`, `ImageUploadDropzone`, 4-col responsive grid with `resolveManagedAssetThumbnailFileUrl("gallery", galleryThumbnailPath(...), 256)` fallback, `CustomEmojiTagButton`, download/delete actions, `"How this differs from chat gallery"` card, and accessible lightbox modal.

### 22. `CharacterMemoriesTab.tsx` & `23. MemoryLifespanReview.tsx`

- `CharacterMemoriesTab`: memory persistence radios (`"character"` `"Across chats"` vs `"chat"` `"This chat only"`), search & filter (`active` | `pinned` | `expired` | `deleted` | `all`), inline `"New memory"` composer with recall-index failure retry (`useRebuildCharacterMemoryIndex`), memory cards with edit / `"Who knows this?"` (`KnowledgeEdgeEditor`) / `"Keep forever"` / pin / delete (confirmed) / restore, JSON export (`createCharacterMemoryExport` + knowledge edges) & import (`normalizeCharacterMemoryImportPackage` + alert on error), `"Copy memories from a chat"` accordion, `MemoryLifespanReview`, and `MemoryMaintenanceRecovery`.
- `MemoryLifespanReview`: filters `isLifespanReviewable`, runs `proposeMemoryLifespans`, lets user select/apply passing/dated lifespans (skipping entries whose `updatedAt` changed), and calls `onFinished()`.

### 24–29. Character Sprites (`CharacterSpritesTab`, `CharacterSpriteUploadPanel`, `CharacterSpriteGrid`, `CharacterSpriteDeleteDialog`, `CharacterSpriteEditors`, `CharacterSpriteInfoCard`)

- Exact character-scoped counterpart to Personas sprites (using `useCharacterSpriteUploads`, `useSprites(characterId)`, `characterId` payload keys without `ownerType: "persona"`), including `CharacterSpriteInfoCard` and all exact button titles, category tabs, and Frame/Wand Cleanup toast strings required by `sprite-editors-replay.spec.ts`.
- `CharacterMemoriesTab.tsx` icon contract (`src/features/shell/import-export-icon-contract.spec.ts`): the export button MUST bind `onClick={exportMemories}` directly (with `<Upload` within 300 chars after it) and the import button MUST trigger `importInputRef.current?.click()` (with `<Download` within 300 chars after it).
