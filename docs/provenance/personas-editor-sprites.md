# Clean-Room Spec: Personas Editor Tabs, Sprites & Panel Helpers (`TA-6b`)

Issue: `#1580` (Batch TA-6b — completes remaining unrebuilt files under `src/features/catalog/personas/` outside the already-rebuilt `persona-editor/` folder and `TA-6a`).

## Scope

Rebuild these 16 files under `src/features/catalog/personas/` strictly from this specification and non-deleted neighbor interfaces inside the worktree:

### Editor Tabs & Header (5 files)

1. `src/features/catalog/personas/components/editor/PersonaEditorSectionHeader.tsx`
2. `src/features/catalog/personas/components/editor/PersonaDescriptionTab.tsx`
3. `src/features/catalog/personas/components/editor/PersonaColorsTab.tsx`
4. `src/features/catalog/personas/components/editor/PersonaStatsTab.tsx`
5. `src/features/catalog/personas/components/editor/PersonaGalleryTab.tsx`

### Sprites Tab & Helpers (5 files)

6. `src/features/catalog/personas/components/sprites/PersonaSpritesTab.tsx`
7. `src/features/catalog/personas/components/sprites/PersonaSpriteUploadPanel.tsx`
8. `src/features/catalog/personas/components/sprites/PersonaSpriteGrid.tsx`
9. `src/features/catalog/personas/components/sprites/PersonaSpriteDeleteDialog.tsx`
10. `src/features/catalog/personas/components/sprites/PersonaSpriteEditors.tsx`

### Panel Filter Bar, Lib Models & Barrel (6 files)

11. `src/features/catalog/personas/components/panel/PersonasFilterBar.tsx`
12. `src/features/catalog/personas/lib/personas-panel-model.ts`
13. `src/features/catalog/personas/lib/persona-summary-fields.ts`
14. `src/features/catalog/personas/lib/persona-token-count.ts`
15. `src/features/catalog/personas/lib/persona-avatar-url.ts`
16. `src/features/catalog/personas/index.ts`

## Global Constraints

- Follow ESLint, Prettier, `tsc -b`, `knip`, and `dependency-cruiser` rules.
- Never import `useMutation` directly from `@tanstack/react-query` (use `src/shared/hooks/use-mutation` if needed).
- Never use font sizes below `0.5625rem` (9px).
- Preserve all existing unit tests under `src/features/catalog/personas/`.

## Portals / Z-Index / Mobile (`390x844`) Contract

- **Lightbox (`PersonaGalleryTab`)**: renders fixed fullscreen modal overlay (`fixed inset-0 z-[100]`, `role="dialog"`, `aria-modal="true"`), accounts for safe-area top inset on mobile (`max-md:pt-[env(safe-area-inset-top)]`), traps Tab focus inside the dialog, closes on Escape or backdrop click (not inner image click), and restores focus to the previously active element on unmount.
- **Delete dialog (`PersonaSpriteDeleteDialog`)**: delegates to shared `Modal` (`width="max-w-sm"`); ignores backdrop/Escape close while `deletingSprites` is non-null; action buttons wrap cleanly without horizontal overflow at `390px`.
- **Export dropdown (`PersonaSpriteUploadPanel`)**: absolutely positioned below Export button (`right-0 top-[calc(100%+0.35rem)] z-30 min-w-44`); action buttons wrap into a 2-column flex grid on mobile (`max-md:flex-1 max-md:basis-[calc(50%-0.25rem)]`).
- **Touch / mobile visibility**: hover-revealed card controls on gallery tiles and sprite cards remain visible on mobile (`max-md:opacity-100`) and keyboard focus (`group-focus-within:opacity-100`), with zero horizontal overflow at `390x844`.

---

## Component & Module Contracts

### 1. `components/editor/PersonaEditorSectionHeader.tsx`

- Export `PersonaEditorSectionHeader({ title, subtitle }: { title: string; subtitle?: string })`.
- Renders a header block (`mb-4`) with `<h3>` (`text-sm font-semibold`) and optional subtitle `<p>` (`mt-0.5 text-xs text-[var(--muted-foreground)]`).

### 2. `components/editor/PersonaDescriptionTab.tsx`

- Export `PersonaDescriptionTab({ formData, updateField, avatarPreview })` where `formData: PersonaFormData`, `updateField: <K extends keyof PersonaFormData>(key: K, value: PersonaFormData[K]) => void`, `avatarPreview: string | null`.
- When `avatarPreview` is non-null, renders `AvatarCropWidget` (`src={avatarPreview}`, `alt={formData.name}`, `crop={formData.avatarCrop}`, `onChange={(next) => updateField("avatarCrop", next)}`).
- **Description section**: heading `"Description"`, subtitle explaining it is sent in every prompt, expand button (`title="Expand editor"`, `aria-label="Expand description editor"`), 12-row resizable `<textarea>` bound to `formData.description`, and live character counter (`{length} characters`).
- **Tags section**: `TagInput` (`label="Tags"`, `tone="emerald"`, `HelpTooltip` for organizing personas, local `newTag` input state, `onTagsChange` updating `formData.tags`).
- **Description Extensions (`formData.altDescriptions`)**:
  - Header `"Description Extensions"` + `"Add"` button that appends `{ id: generateClientId(), label: "Extension", content: "", active: true }`.
  - Empty state italic copy when none exist.
  - Each extension card shows active styling (`border-emerald-400/30 ring-1 ring-emerald-400/10`) vs inactive (`opacity-60`), a checkbox toggle switch (`aria-label="{Disable|Enable} {label || 'description extension'}"`), label text input, remove button (`title="Remove extension"`, `aria-label="Remove {label || 'description extension'}"`), expand button (`title="Expand editor"`, `aria-label="Expand {label || 'description extension'} editor"`), 4-row textarea for `content`, and character counter.
- Renders `ExpandedTextarea` modals for `"description"` and for each extension entry keyed by `description.id`, controlled by local `expandedField: "description" | string | null`.

### 3. `components/editor/PersonaColorsTab.tsx`

- Export `PersonaColorsTab({ formData, updateField, avatarUrl }: { formData: PersonaFormData; updateField: ...; avatarUrl: string | null })`.
- Header via `PersonaEditorSectionHeader` (`"Persona Colors"`).
- **"Extract Colors from Avatar" button**: disabled when `!avatarUrl || extracting`; shows `"Extracting..."` with spinner while running, `"Extract Colors from Avatar"` when avatar exists, or `"Upload an avatar first"` otherwise. Calls `extractColorsFromImage(avatarUrl)` which returns `[nameColor, , boxColor]`, sets both via `updateField`. On error, converts via `toUserMessage(error, { fallback: "Avatar color extraction failed. Try again." })`, shows inline `aria-live="polite"` destructive message AND `toast.error`.
- **Live preview card**: right-aligned sample user message (`flex-row-reverse`) with generic user avatar badge, persona name (`formData.name || "You"`) styled with CSS gradient text clip when `formData.nameColor.includes("gradient(")` else solid `color` (fallback `rgb(212, 212, 212)`), and sample bubble styled with `formData.boxColor` (fallback `rgba(255, 255, 255, 0.12)`).
- Two `ColorPicker` controls: `"Name Display Color"` (`gradient` enabled) bound to `nameColor`, and `"Message Box Color"` bound to `boxColor`.
- Explanatory info card `"How colors work"`.

### 4. `components/editor/PersonaStatsTab.tsx`

- Export `PersonaStatsTab({ formData, updateField })`.
- Reads `parsed = formData.personaStats ?? DEFAULT_PERSONA_STATS` and `rpgStats = parsed.rpgStats ?? DEFAULT_RPG_STATS`.
- **Status Bars section**:
  - `PersonaEditorSectionHeader` (`"Persona Status Bars"`).
  - Checkbox card `"Enable Persona Stats"` toggling `parsed.enabled`.
  - When enabled: `"Status Bars"` heading + `"Add"` button appending `{ name: "New Stat", value: 100, max: 100, color: "#8b5cf6" }`.
  - Each bar row edits `color` (`type="color"`), `name` (text input), `max` (`type="number"`, `min={1}`, `parseInt(val) || 1`), and has a remove (`X`) button.
  - Info card `"How persona stats work"`.
- **RPG Attributes section** (top border separated):
  - `PersonaEditorSectionHeader` (`"RPG Attributes"`).
  - Checkbox card `"Enable RPG Attributes"` toggling `rpgStats.enabled`.
  - When enabled:
    - Hit Points card editing `rpgStats.hp.max` (`min={1}`, `parseInt(val) || 1`).
    - `"Attributes"` list + `"Add"` button appending `{ name: "NEW", value: 10 }`.
    - Each attribute row edits `name`, `value` (`parseInt(val) || 0`), and has a remove (`X`) button.
    - Info card `"How RPG attributes work"`.

### 5. `components/editor/PersonaGalleryTab.tsx`

- Export `PersonaGalleryTab({ personaId, personaName }: { personaId: string; personaName?: string })`.
- Hooks: `usePersonaGalleryImages(personaId)`, `useUploadPersonaGalleryImage(personaId)`, `useDeletePersonaGalleryImage(personaId)`, `useTagPersonaGalleryImage(personaId)`.
- Header `"Persona Gallery"` with `HelpTooltip` explaining custom emoji (`<=256x256px`) and sticker (`<=512x512px`) tagging.
- `ImageUploadDropzone` (`label="Upload Persona Images"`, `pendingLabel="Uploading…"`, `dragLabel="Drop persona images to upload"`). On upload success with `failures.length > 0`, calls `toast.warning` using `describeGalleryUploadFailures(failures)`; on error calls `toast.error` with `toUserMessage`.
- States:
  - Loading: 4 square shimmer placeholders in a `grid-cols-2 sm:grid-cols-3 md:grid-cols-4` grid.
  - Populated: image tiles rendered via an internal thumbnail helper that resolves `resolveManagedAssetThumbnailFileUrl("gallery", galleryThumbnailPath(image.filename, image.filePath), 256)` with fallback to `image.url` (canceling stale effects on unmount/change). Clicking thumbnail opens lightbox. Includes `CustomEmojiTagButton` wired to `tag.mutate({ imageId: image.id, patch })`, creation date (`toLocaleDateString()`), download anchor (`download`, stops propagation), and delete button.
  - Delete confirms with `showConfirmDialog` (`title: "Delete Persona Image"`, `tone: "destructive"`), calls `remove.mutate(image.id)`, and closes lightbox if that image was open.
  - Empty state: dashed box `"No persona images yet"` referencing `personaName || "this persona"`.
- Lightbox overlay obeys the Portals / Z-Index / Mobile contract above, with download link and close button.

### 6. `components/sprites/PersonaSpritesTab.tsx`

- Export `PersonaSpritesTab({ personaId, defaultAppearance, defaultAvatarUrl, imageConnections })`.
- Queries & mutations from `../../../sprites/index`: `usePersonaSprites(personaId)`, `useSpriteCapabilities()`, `useUploadSprite()`, `useUploadSprites()`, `useDeleteSprite()`, `useExportSpritesArchive()`, `useCleanupSavedSprites()`, `useRestoreSpriteCleanupPoint()`, plus `SpriteGenerationDialog`, `spriteKeys`, `restoreSpritePointAskingFirst`.
- Category segmented toggle: `"Facial Expressions"` (`"expressions"`) vs `"Full-body"` (`"full-body"`).
- Derives `portraitExpressionNames`, `visibleSprites`, `existingExpressions`, `suggestedExpressions` using `persona-sprites-model.ts`.
- **Single upload**: hidden `<input type="file" accept="image/*" />`; reads file via `FileReader.readAsDataURL`, calls `uploadSprite.mutateAsync({ spriteOwnerId: personaId, ownerType: "persona", expression, image })`, resets `newExpression` and pending ref, toasts errors.
- **Folder upload**: hidden `<input type="file" accept="image/*" multiple webkitdirectory="" />`; filters `/\.(png|jpg|jpeg|gif|webp|avif)$/i`, strips extension, normalizes via `normalizeSpriteExpression(expr, folderCategory)`, tracks `folderProgress: { done, total }`, batches via `uploadSprites.mutateAsync`, toasts success/warning/error summary.
- **Delete**: opens `PersonaSpriteDeleteDialog`; supports deleting single sprite OR sequentially deleting all `visibleSprites` with partial-failure warning / success toast.
- **Download single sprite**: `loadUrlBlob` + `downloadBlob(blob, sprite.filename || "${sprite.expression}.png")`.
- **Export archive**: `exportSpritesArchive.mutateAsync` -> `triggerDownload(downloadPayloadFromApiValue(result, "sprites.zip", "application/zip"))`; on error shows `showAlertDialog({ title: "Export Failed", tone: "destructive" })`.
- **Background cleanup**: confirms via `showConfirmDialog` with visible count, mode label, and `savedCleanupStrength` (default `35`); calls `cleanupSavedSprites.mutateAsync({ ..., engine: "auto" })`; stores `lastCleanupRestorePointId` and clears `lastEditedSprite` when `result.processed > 0`; toasts processed and failed counts.
- **Restore last cleanup / edit**: uses `restoreSpritePointAskingFirst` + `restoreSpriteCleanupPoint.mutateAsync`, clearing `lastCleanupRestorePointId` when `result.failed.length === 0`.
- **Frame & Wand Cleanup editors**: renders `PersonaSpriteEditors`; on apply calls `uploadSprite.mutateAsync({ ..., keepRestorePoint: true })`, updates `lastCleanupRestorePointId` and `lastEditedSprite = displayExpression(expression)` via `rememberEditRestorePoint`, and closes the editor:
  - Frame apply success toast: `Framed ${displayExpression(expression)} sprite.`; failure catches error and calls `toast.error(getErrorMessage(error, "Couldn't save framed sprite. Try again."))`.
  - Wand cleanup apply success toast: `Cleaned ${displayExpression(expression)} sprite.`; failure catches error and calls `toast.error(getErrorMessage(error, "Couldn't save cleaned sprite. Try again."))`.
- **SpriteGenerationDialog**: wired with `entityId={personaId}`, `entityKind="persona"`, `initialSpriteType`, `existingExpressionNames={portraitExpressionNames}`, `savedSpriteNames={allSprites.map(s => s.expression)}`, `onSpritesGenerated` invalidating `spriteKeys.list(personaId, "persona")`.

### 7. `components/sprites/PersonaSpriteUploadPanel.tsx`

- Export `PersonaSpriteUploadPanel(props)` matching the prop contract passed by `PersonaSpritesTab`.
- Renders `"Add Sprite"` card with:
  - 4 action buttons: `"Generate Sprite"` (disabled when `spriteGenerationUnavailable`), `"Upload Folder"` (disabled while `folderProgress`), `"Clean Backgrounds"` / `"Cleaning..."` (disabled when cleaning, unavailable, or `visibleSpritesCount === 0`), and `"Export"` / `"Exporting..."` dropdown (`"Full-body only"` / `"Expressions only"` and `"All sprites"`).
  - Cleanup strength range slider (`0..100`, step `1`) with `Soft` / `Aggressive` labels and numeric readout.
  - Status banners for `folderProgress`, `cleaningSprites`, `lastCleanupRestorePointId` (`"Undo Edit"` when `lastEditedSprite` is set, else `"Undo Cleanup"`), and capability unavailability reasons (prioritizing `spriteGenerationUnavailable`, then `backgroundCleanupUnavailable`, then `cleanupEngineUnavailable`).
  - Expression/pose text input (`Enter` triggers upload when non-empty) + `"Upload"` button.
  - When `category === "expressions"` and `suggestedExpressions.length > 0`, renders `"Quick add:"` chips for up to 12 suggestions.

### 8. `components/sprites/PersonaSpriteGrid.tsx`

- Export `PersonaSpriteGrid(props)`:
  - Loading state: 4 `aspect-[3/4]` shimmer cards.
  - Empty state: dashed `"No sprites yet"` card with category-specific hint.
  - Grid (`grid-cols-2 sm:grid-cols-3 md:grid-cols-4`): each sprite card has clickable preview button (`title="Open wand cleanup"`) displaying the sprite image + floating wand badge, expression label (`displayExpression`), and 4 action icon buttons (`title="Frame"`, `title="Download"`, `title="Replace"`, `title="Delete"`).

### 9. `components/sprites/PersonaSpriteDeleteDialog.tsx`

- Export `PersonaSpriteDeleteDialog(props)`: returns `null` when `!deleteSpriteRequest`.
- Renders `Modal` (`open`, `title="Delete Sprite"`, `width="max-w-sm"`, blocks close while `deletingSprites` is set).
- Prompt text: `Delete sprite for "${displayExpression(deleteSpriteRequest.expression)}"?`
- When `visibleSpriteCount > 1`, shows `"Delete All Full-Body"` or `"Delete All Expressions"` button on the left; `"Cancel"` and destructive `"Delete"` buttons on the right with spinner states for `"all"` / `"single"`.

### 10. `components/sprites/PersonaSpriteEditors.tsx`

- Export `PersonaSpriteEditors(props)`: conditionally mounts `SpriteFrameEditor` when `framingSprite` is non-null and `SpriteCleanupEditor` when `wandCleanupSprite` is non-null, passing `imageUrl`, `label={displayExpression(sprite.expression)}`, `filename`, `applying`, `onApply`, `onClose`.

### 11. `components/panel/PersonasFilterBar.tsx`

- Export `PersonasFilterBar(props)`:
  - `CatalogSearchStrip` with placeholder `"Search personas"` and 5 sort options (`name-asc` `"A-Z"`, `name-desc` `"Z-A"`, `newest` `"Newest"`, `oldest` `"Oldest"`, `tokens` `"Tokens"`).
  - `CatalogFilterRow` (`label="Filter personas"`) with `"All"`, `"Active"` (with `Star` icon), `"Inactive"` pills (`tone="jade"`), optional `"Tags (N)"` toggle pill when `allTags.length > 0` showing `tagFilterSummary(tagFilters)` and rotating chevron, and right-aligned `HelpTooltip`.
  - Expandable tag chip bar using `TagFilterClear` (when `hasTagFilters(tagFilters)`) and `TagFilterChip` (`tone="jade"`) for each tag.

### 12. `lib/personas-panel-model.ts`

- Export types `PersonaPanelRow`, `PersonaGroupRow`, `PersonaPanelGroup`, `SortOption` (`"name-asc" | "name-desc" | "newest" | "oldest" | "tokens"`), `PersonaActiveFilter` (`"all" | "active" | "inactive"`).
- Export functions:
  - `isPersonaActive(persona)`: returns `persona.isActive === true || persona.isActive === "true"`.
  - `parsePersonaTags(persona)`: delegates to `normalizePersonaTags(persona.tags)`.
  - `getPersonaTags(personas)`: unique tags sorted via `localeCompare`.
  - `buildPersonaMap(personas)`: `Map<string, PersonaPanelRow>` keyed by `id`.
  - `parsePersonaGroups(personaGroupsRaw, personas?)`: copies each group's `personaIds` to `memberIds`; when `personas` is provided AND there is at least 1 real group AND at least 1 persona not in any group, appends synthetic group `{ id: "__ungrouped-personas__", name: "Ungrouped", description: "Personas not assigned to any group", personaIds, memberIds, isSynthetic: true }` sorted by `name.localeCompare`.
  - `filterPersonas({ personas, activeFilter, search, tagFilters })`: filters by active state, case-insensitive substring match against `name`, `description`, `comment`, or any tag, and `matchesTagFilters(parsePersonaTags(p), tagFilters)`.
  - `sortPersonas(personas, sort)`: returns sorted copy (`name-asc`, `name-desc`, `newest`/`oldest` by `createdAt ?? ""`, `tokens` descending by `Math.ceil((description+personality+scenario+backstory+appearance).length / 4)`).

### 13. `lib/persona-summary-fields.ts`

- Export `PERSONA_SUMMARY_FIELDS` `as const`:
  `["id", "name", "comment", "description", "personality", "scenario", "backstory", "appearance", "tags", "avatarPath", "avatarFilePath", "avatarFilename", "avatarCrop", "isActive", "active", "createdAt", "nameColor", "dialogueColor", "boxColor"]`.

### 14. `lib/persona-token-count.ts`

- Export `PersonaTokenData` and `estimatePersonaCardTokens(data)`:
  - Returns `0` for null/undefined.
  - Collects trimmed non-empty strings from `name`, `description`, `personality`, `backstory`, `appearance`, `scenario`, plus `content` of any `altDescriptions` array object whose `active === true`.
  - Joins collected parts with `"\n"` and returns `estimateTextTokens(...)` from `../../lib/card-token-recommendation`.

### 15. `lib/persona-avatar-url.ts`

- Export `PersonaAvatarSource` (`{ avatarPath?: string | null; avatarFilePath?: string | null; avatarFilename?: string | null }`) and `personaAvatarUrl(source)`: returns `null` for null/undefined, else `avatarFileUrlFromPath(source.avatarFilename, source.avatarFilePath) ?? source.avatarPath ?? null`.

### 16. `index.ts`

- Barrel re-exporting `*` from `./query-keys`, `./hooks/use-personas`, `./lib/persona-avatar-url`, and `./components/PersonaAvatarImage`.
