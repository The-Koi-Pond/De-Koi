# Persona Editor: Behavior Spec

Status: draft 2026-12-27. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the full-page persona editor view (`PersonaEditor`) previously implemented in `src/features/catalog/personas/components/editor/PersonaEditor.tsx`. It is the only input the builder uses. It describes the form lifecycle, dirty tracking, avatar upload & generation with stale-upload/crop rollback protection, card-length token warnings, export & delete flows, unsaved-changes guard, 10 editor tabs, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/catalog/personas/components/editor/PersonaEditor.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/catalog/personas/components/editor/persona-editor/` (for example: `index.ts`, `PersonaEditor.tsx`, `PersonaEditorHeader.tsx`, `PersonaTextareaTab.tsx`, `use-persona-editor-controller.ts`).

Only export `PersonaEditor` from `src/features/catalog/personas/components/editor/persona-editor/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/catalog/personas/shell.ts` to export `PersonaEditor` from `./components/editor/persona-editor` (replacing `export * from "./components/editor/PersonaEditor"`)

Verify `node scripts/code-provenance.mjs --fast src/features/catalog/personas/components/editor/persona-editor` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `c1a9c2e194` (`--fast`):

| File                                                                | Not owned | Of lines |
| ------------------------------------------------------------------- | --------: | -------: |
| `src/features/catalog/personas/components/editor/PersonaEditor.tsx` |       418 |      513 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling persona editor tabs & models:
  - `../PersonaColorsTab` (`PersonaColorsTab`)
  - `../PersonaDescriptionTab` (`PersonaDescriptionTab`)
  - `../PersonaGalleryTab` (`PersonaGalleryTab`)
  - `../PersonaStatsTab` (`PersonaStatsTab`)
  - `../../sprites/PersonaSpritesTab` (`PersonaSpritesTab`)
  - `../../../hooks/use-personas` (`usePersona`, `useUpdatePersona`, `useUploadPersonaAvatar`, `useDeletePersona`)
  - `../../../lib/persona-editor-model` (`buildPersonaFormData`, `buildPersonaSavePayload`, type `PersonaFormData`, type `PersonaRow`)
  - `../../../lib/persona-token-count` (`estimatePersonaCardTokens`)
- Catalog & shared modules:
  - `src/features/catalog/connections/index` (`useConnections`)
  - `src/features/catalog/lorebooks/assignment` (`LorebookAssignmentSection`)
  - `src/features/catalog/lib/card-token-recommendation` (`getCardLengthToastActions`)
  - `src/features/shared/lib/export-feedback` (`toastExportError`, `triggerDownloadWithToast`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/api/export-api` (`exportApi`)
  - `src/shared/types/image-generation` (`isDefaultImageGenerationConnection`, type `ImageGenerationConnectionOption`)
  - `src/shared/lib/app-dialogs` (`showConfirmDialog`)
  - `src/shared/lib/error-message` (`toUserMessage`)
  - `src/shared/lib/utils` (`cn`, `generateClientId`)
  - `src/shared/components/ui/HelpTooltip` (`HelpTooltip`)
  - `src/shared/components/ui/ExpandedTextarea` (`ExpandedTextarea`)
  - `src/shared/components/ui/AvatarImage` (`AvatarImage`)
  - `src/shared/components/ui/AvatarGenerationModal` (`AvatarGenerationModal`)
  - `src/shared/components/ui/ExportFormatDialog` (`ExportFormatDialog`, type `ExportFormatChoice`)
- External packages: `react`, `sonner` (`toast`), `lucide-react` icons.

## Public Contract

Export `PersonaEditor` from `src/features/catalog/personas/components/editor/persona-editor/index.ts`. Takes no props; reads `personaDetailId`, `closePersonaDetail`, `quoteFormat`, and `setEditorDirty` from `useUIStore`.

## Form Lifecycle, Dirty Tracking & Token Warnings

- Load persona via `usePersona(personaId)`.
- Sync `formData` and `avatarPreview` from `persona` via `buildPersonaFormData(persona)` when first loaded or when switching to a different `persona.id` (`loadedPersonaIdRef`).
  - Do **not** overwrite local unsaved edits if `persona` refetches while `dirty` is true for the same `persona.id` (e.g. after avatar upload).
  - When switching personas, clear `latestAvatarUploadRef` and bump `editRevisionRef`.
- Mirror `dirty` into `useUIStore`'s `setEditorDirty(dirty)`.
- `updateField(key, value)` bumps `editRevisionRef`, updates `formData`, and sets `dirty = true`.
- **Save (`handleSave`):** captures `saveRevision = editRevisionRef.current`, calls `updatePersona.mutateAsync({ id: personaId, ...buildPersonaSavePayload(formData, quoteFormat) })`, clears `dirty` only if `editRevisionRef.current === saveRevision` (so edits made mid-save are not marked clean), returns `true` on success, or toasts `toUserMessage(error, { fallback: "Couldn't save persona. Try again." })` and returns `false`.
- **Card-length token warnings:** compute `getCardLengthToastActions({ cardKind: "persona", cardId: personaId, tokenEstimate: formData ? estimatePersonaCardTokens(formData) : null, previousToastId: cardLengthWarningPersonaIdRef.current })`, dismissing or showing warning toasts accordingly, and dismiss any active warning toast on unmount.

## Avatar Upload & Generation

- Filter `connectionsList` from `useConnections()` to `provider === "image_generation"`, sorting default image-generation connections first (`isDefaultImageGenerationConnection`). `imageGenerationAvailable = imageConnections.length > 0`.
- **File upload (`handleAvatarUpload`):**
  - Generate an upload token (`generateClientId()`) stored in `latestAvatarUploadRef` alongside `uploadPersonaId` so stale/superseded uploads or persona switches are ignored.
  - Snapshot `fallbackAvatarPath`, `fallbackAvatarCrop`, `fallbackDirty`, and `editRevisionAtStart`.
  - Read file with `FileReader.readAsDataURL(file)`. On load, set `avatarPreview(dataUrl)` and clear `avatarCrop` to `null` if it was non-null (since old crop coords don't fit a new image). Call `uploadAvatar.mutateAsync({ id: uploadPersonaId, avatar: dataUrl, filename: "persona-" + uploadPersonaId + "-" + Date.now() + "." + ext })`.
  - On upload error (if still current upload): toast error, restore `avatarPreview` and `avatarCrop`, and restore `dirty` if no newer edits happened since upload started.
  - On reader error (if still current upload): toast `"Couldn't read that image. Pick a PNG, JPG or WEBP file and try again."`.
- **AI avatar generation (`handleGeneratedAvatar`):**
  - Opens `<AvatarGenerationModal title="Generate Persona Avatar" entityName={formData.name} defaultAppearance={formData.appearance || formData.description || formData.personality} defaultAvatarUrl={avatarPreview} imageConnections={imageConnections} />`.
  - On use: records new upload token, previews `avatarDataUrl`, clears `avatarCrop` to `null`, calls `uploadAvatar.mutateAsync` with `.png` filename, and toasts `"Persona avatar generated."` if still current.

## Export, Delete & Unsaved-Changes Close Flow

- **Export:** opens `<ExportFormatDialog title="Export Persona" ... />`; on format select, closes dialog and calls `exportApi.persona(personaId, format)` → `triggerDownloadWithToast(payload, "Persona exported.")` or `toastExportError`.
- **Delete:** confirms with `showConfirmDialog({ title: "Delete Persona", message: "Are you sure you want to delete this persona?", confirmLabel: "Delete", tone: "destructive" })`, calls `deletePersona.mutateAsync(personaId)` and `closeDetail()`, or toasts error.
- **Close (`handleClose`):** if `dirty`, shows inline amber unsaved-changes bar (`"You have unsaved changes. Close without saving?"`) with `"Keep editing"`, `"Discard & close"` (clears dirty and closes), and `"Save & close"` (calls `handleSave()` and closes if it returns `true`). If not dirty, closes immediately.

## Layout & 10 Tabs

- Loading skeleton while `isLoading || !formData`.
- **Header:** Back button (`ArrowLeft`), clickable avatar (opens hidden `accept="image/*"` file input, hover camera overlay, optional `Wand2` button when `imageGenerationAvailable`), inline editable `name` (`placeholder="Persona name"`) and `comment` (`placeholder="Comment (e.g. 'Modern AU version')"`), `"Your persona"` subtitle with `<HelpTooltip />`, Export button, Delete button (`Trash2`), Save button (`Save`, disabled when `!dirty || saving`, shows `"Saving…"` while saving).
- **Tab rail (10 tabs, responsive `@max-5xl` horizontal bar):**
  1. `description` (`FileText`): `<PersonaDescriptionTab formData={formData} updateField={updateField} avatarPreview={avatarPreview} />`
  2. `personality` (`Heart`): `<PersonaTextareaTab />` (`rows={8}`)
  3. `backstory` (`BookOpen`): `<PersonaTextareaTab />` (`rows={12}`)
  4. `appearance` (`Eye`): `<PersonaTextareaTab />` (`rows={8}`)
  5. `scenario` (`MapPin`): `<PersonaTextareaTab />` (`rows={8}`)
  6. `lorebook` (`Library`): `<LorebookAssignmentSection ownerType="persona" ownerId={personaId} ownerName={formData.name || "this persona"} />`
  7. `sprites` (`Image`): when `personaId`, `<PersonaSpritesTab personaId={personaId} defaultAppearance={formData.appearance || formData.description} defaultAvatarUrl={avatarPreview} imageConnections={imageConnections} />`
  8. `gallery` (`Camera`): when `personaId`, `<PersonaGalleryTab personaId={personaId} personaName={formData.name} />`
  9. `colors` (`Palette`): `<PersonaColorsTab formData={formData} updateField={updateField} avatarUrl={avatarPreview} />`
  10. `stats` (`Activity`): `<PersonaStatsTab formData={formData} updateField={updateField} />`
- **`PersonaTextareaTab`:** displays title, subtitle, expand button (`Maximize2`, opens `<ExpandedTextarea />`), resizable `<textarea>`, and `{value.length} characters` counter.
- **Button hygiene:** Every non-submit `<button>` must have `type="button"`.
