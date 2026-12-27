# SillyTavern Bulk Import Modal: Behavior Spec

Status: draft 2026-12-27. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the SillyTavern folder bulk-import modal (`STBulkImportModal`) previously implemented in `src/features/shell/imports/components/STBulkImportModal.tsx`. It is the only input the builder uses. It describes the four phases (`input`/`scanning`, `preview`, `importing`, `done`), folder browser, category selection list, character tag import options, card-check notice, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/shell/imports/components/STBulkImportModal.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/shell/imports/components/st-bulk-import/` (for example: `index.ts`, `STBulkImportModal.tsx`, `STBulkInputStep.tsx`, `STBulkPreviewStep.tsx`, `STBulkProgressStep.tsx`, `STBulkDoneStep.tsx`, `SelectableImportCategory.tsx`).

Only export `STBulkImportModal` from `src/features/shell/imports/components/st-bulk-import/index.ts` (avoid unused exports that trigger `knip`).

Update:

- `src/features/shell/imports/shell.ts` to export `STBulkImportModal` from `./components/st-bulk-import` (replacing `export * from "./components/STBulkImportModal"`)

Verify `node scripts/code-provenance.mjs --fast src/features/shell/imports/components/st-bulk-import` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `9da50547de` (`--fast`):

| File                                                          | Not owned | Of lines |
| ------------------------------------------------------------- | --------: | -------: |
| `src/features/shell/imports/components/STBulkImportModal.tsx` |       468 |      603 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling import hook & model:
  - `src/features/shell/imports/hooks/use-st-bulk-import-controller` (`useSTBulkImportController`)
  - `src/features/shell/imports/lib/st-bulk-import-model` (`formatSTBulkModifiedAt`, `ST_BULK_TAG_IMPORT_OPTIONS`, type `STBulkCardCheck`, type `STBulkScanItemBase`)
- Shared UI & stores:
  - `src/shared/components/ui/Modal` (`Modal`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/lib/utils` (`cn`)
- External packages: `react`, `lucide-react` icons.

## Public Contract

Export `STBulkImportModal` from `src/features/shell/imports/components/st-bulk-import/index.ts`.

Props:

- `open: boolean`
- `onClose: () => void`

Closing the modal calls `controller.reset()` followed by `onClose()`.
Modal wrapper: `<Modal open={open} onClose={handleClose} title="Import from SillyTavern" width="max-w-3xl">`.

## Phases & Behaviors

All state and actions come from `useSTBulkImportController()`.

### 1. Input & Scanning (`phase === "input" || phase === "scanning"`)

- Intro copy explaining that selecting or entering the SillyTavern installation folder scans for characters, chats, presets, lorebooks, backgrounds, and personas before letting the user choose what to import.
- Text input labeled `"SillyTavern Folder Path"`, placeholder `"/path/to/SillyTavern"`, disabled when `phase === "scanning"`, pressing `Enter` calls `scan()`.
- `"Browse"` button (`type="button"`, disabled when `phase === "scanning" || picking`, shows `Loader2` when `picking` else `FolderOpen`) calls `browse()`.
- **Inline folder browser** (shown when `showFolderBrowser` is true):
  - Header with Up button (`ArrowLeft`, computes parent directory for both `\` and `/` paths, disabled when `browserLoading || browserPath === "/"`), truncated monospace `browserPath || "/"`, and `"Select This Folder"` button calling `selectBrowserFolder`.
  - Scrollable list (`max-h-48`) showing spinner while `browserLoading`, `"No subfolders"` when empty, or clickable folder rows navigating via `loadDirectory(...)`.
- `"Scan Folder"` / `"Scanning..."` button (`type="button"`, disabled when `!folderPath.trim() || phase === "scanning"`).
- Error banner when `error` is non-empty.
- Tip callout mentioning `data/` or `public/`.

### 2. Preview & Selection (`phase === "preview" && scanResult`)

- Success banner showing `scanResult.dataDir`.
- Amber notice when `builtinPresetCount > 0` explaining built-in presets are unchecked by default.
- Header `"Choose exactly what to import"` with `{selectedCount} selected`.
- Seven `<SelectableImportCategory />` sections:
  1. **Characters** (`Users`): details show `item.format.toUpperCase()` + optional `modified ${formatSTBulkModifiedAt(item.modifiedAt)}`.
     - Immediately below Characters, when `scanResult.characters.length > 0`, show `"Imported character tags"` radio card group (`name="bulkCharacterTagImportMode"`) rendering `ST_BULK_TAG_IMPORT_OPTIONS` wired to `characterTagImportMode` / `setCharacterTagImportMode`.
  2. **Chats** (`MessageSquare`): item label `item.name || item.characterName`; details show `Folder: ${item.folderName} · fileName: ${item.name} · characterName: ${item.characterName}` + optional modified date.
  3. **Group Chats** (`Users`): item label `item.groupName || item.name`; details show comma-joined `item.members` (or `"No linked members"`) + optional modified date.
  4. **Presets** (`FileText`): details show `"Detected built-in preset"` or `"Custom or user preset"` + optional modified date; amber `"Built-in"` badge when `item.isBuiltin`.
  5. **Lorebooks** (`BookOpen`): details show optional `Modified ${modified}`.
  6. **Backgrounds** (`Image`): details show optional `Modified ${modified}`.
  7. **Personas** (`UserCircle`): details show `item.description?.trim() || "No description"` + optional modified date.
- `<SelectableImportCategory />`:
  - Auto-expands initially when `items.length > 0 && items.length <= 8`.
  - Header shows icon, `{label} ({selectedIds.length}/{items.length})`, and when `items.length > 0`: `"All"`, `"None"`, and `"Hide"` / `"Show"` toggle buttons (all `type="button"`).
  - Expanded list (`max-h-60`) renders checkbox rows with item label, optional badge, `"Selected"` pill when checked, and optional details line.
- Error banner if `error` is set.
- Footer buttons (`type="button"`): `"Back"` (`reset`) and `"Import Selected"` (`importSelected`, disabled when `!hasAnySelected`).

### 3. Importing (`phase === "importing"`)

- Centered spinner (`Loader2`), `"Importing your data..."`, and:
  - When `progress` is present: category name, `{progress.current} / {progress.total}`, progress bar (`Math.round((progress.current / Math.max(progress.total, 1)) * 100)%`), truncated `progress.item`, and non-zero imported counts for each of the 7 categories.
  - Otherwise `"Preparing..."`.

### 4. Done (`phase === "done" && importResult`)

- Status banner: emerald `"Import complete!"` when `importResult.success`, destructive `importResult.error ?? "Import failed"` otherwise.
- When `importResult.success`: 2-column grid of 7 stat cards (`Characters`, `Chats`, `Group Chats`, `Presets`, `Lorebooks`, `Backgrounds`, `Personas`) with counts from `importResult.imported`.
- When `importResult.success && importResult.imported.characters > 0`: `<ImportedCardCheckNotice />`:
  - `cardCheck === null`: guidance `"To check the imported cards, use Characters > Import > Check my cards."`
  - `status === "checking"`: `role="status"` `"Checking the imported cards…"`
  - `status === "failed"`: `role="alert"` error message + guidance to rerun from Characters > Import > Check my cards.
  - `flagged === 0`: `role="status"` `"Card check: nothing to fix in the {checked} imported card(s)."`
  - `flagged > 0`: amber notice with `{flagged} of {checked} imported card(s) has/have something that may trip up the model.` and `"Review"` button (`type="button"`) which saves `characterIds = importResult.characterIds`, calls `reset()`, and calls `useUIStore.getState().openModal("card-check", { characterIds })`.
- Warnings box when `importResult.errors.length > 0` listing each warning.
- `"Done"` button (`type="button"`) calling `handleClose`.
- **Button hygiene:** Every non-submit `<button>` must have `type="button"`.
