# Lorebooks Core — Hooks, Folder Tree, Form Fields & Entry Rows (`TA-4a`) Behavior Contract

Clean-room specification for replacing 10 legacy files in `src/features/catalog/lorebooks/`:

1. `src/features/catalog/lorebooks/query-keys.ts`
2. `src/features/catalog/lorebooks/index.ts`
3. `src/features/catalog/lorebooks/lib/lorebook-folder-tree.ts`
4. `src/features/catalog/lorebooks/hooks/use-lorebooks.ts`
5. `src/features/catalog/lorebooks/components/shared/LorebookFormFields.tsx`
6. `src/features/catalog/lorebooks/components/entries/lorebook-entry-row-status.ts`
7. `src/features/catalog/lorebooks/components/entries/LorebookEntryRowControls.tsx`
8. `src/features/catalog/lorebooks/components/entries/LorebookFolderRow.tsx`
9. `src/features/catalog/lorebooks/components/entries/LorebookEntryRow.tsx`
10. `src/features/catalog/lorebooks/components/entries/LorebookEntryDrawer.tsx`

### Cross-Cutting Rules

- Import `useMutation` ONLY from `shared/hooks/use-mutation` (NEVER directly from `@tanstack/react-query`).
- Keep every font-size utility `>= 0.5625rem` (`pnpm check:text-size`), proper UTF-8 characters (`…`, `×`, `—`, `↑`, `↓`), LF line endings, and 0 unused exports (`knip`).
- **Portals / Z-Index / Mobile (`390x844`) Contract:**
  - `LorebookEntryRow` keeps narrow viewports overflow-free: desktop inline controls cluster (`hidden md:flex`), mobile quick-controls popover (`md:hidden`, `z-30`, `max-w-[calc(100vw-2rem)]`, Escape & outside-pointer close), mobile-always-visible Duplicate/Delete buttons (`max-md:opacity-100`).
  - `ExpandedContentModal` (inside `LorebookFormFields.tsx`) renders via `createPortal(..., document.body)` or fixed full-viewport overlay (`fixed inset-0 z-50`, `max-md:pt-[max(1.5rem,env(safe-area-inset-top))]`) so backdrop/scroll containers never clip or trap it.
  - `LorebookFolderRow` & `LorebookEntryDrawer` keep all inputs/selects `min-w-0` with responsive grids so nothing overflows horizontally at `390x844`.

---

## 1. `query-keys.ts` & 2. `index.ts`

- `lorebookKeys`:
  - `all: ["lorebooks"] as const`
  - `list: () => [...lorebookKeys.all, "list"] as const`
  - `presence: () => [...lorebookKeys.all, "presence"] as const`
  - `byCategory: (cat: string) => [...lorebookKeys.all, "category", cat] as const`
  - `detail: (id: string) => [...lorebookKeys.all, "detail", id] as const`
  - `entries: (lorebookId: string) => [...lorebookKeys.all, "entries", lorebookId] as const`
  - `entry: (entryId: string) => [...lorebookKeys.all, "entry", entryId] as const`
  - `folders: (lorebookId: string) => [...lorebookKeys.all, "folders", lorebookId] as const`
  - `active: (chatId?: string | null) => chatId ? ([...lorebookKeys.all, "active", chatId] as const) : ([...lorebookKeys.all, "active"] as const)`
- `index.ts`: re-exports `*` from `./query-keys`, `./hooks/use-lorebooks`, and `./lib/lorebook-keeper-updates`.

---

## 3. `lib/lorebook-folder-tree.ts`

Exports:

- `type FolderForest<T extends { id: string; parentFolderId: string | null; order: number }> = { roots: T[]; childrenByParent: Map<string, T[]> }`
- `canReparentFolder(folders, folderId, newParentId): { ok: true } | { ok: false; reason: string }`:
  - Rejects missing `folderId` (`"Folder not found."`), self-parent (`"A folder cannot be its own parent."`), missing `newParentId` (`"Target parent folder not found."`), different `lorebookId` (`"A folder can only nest under a folder in the same lorebook."`), or nesting inside any descendant (walking ancestors with a `seen` cycle guard; `"A folder cannot be nested inside one of its own subfolders."`). Allows `newParentId === null`.
- `collectHiddenFolderIds(folders, collapsedFolderIds): Set<string>`:
  - Returns empty `Set` if `collapsedFolderIds.size === 0`; otherwise BFS/DFS from all collapsed IDs across child maps to collect collapsed folders and all nested descendants.
- `buildFolderForest<T>(folders: T[]): FolderForest<T>`:
  - Groups folders with valid existing `parentFolderId` into `childrenByParent`; dangling parents become `roots`.
  - Promotes any unreachable cyclic nodes to `roots` and removes their cyclic child edge from `childrenByParent`.
  - Sorts `roots` and every sibling array in `childrenByParent` ascending by `order`.

---

## 4. `hooks/use-lorebooks.ts`

Re-exports `lorebookKeys` from `../query-keys`. All linked-character-book mutations invalidate `characterKeys.all` (`../../characters/query-keys`).

Exports:

- `useLorebooks(category?: string)`: `useQuery` (`list()` or `byCategory(category)`), lists `"lorebooks"`, filters `(lb.category ?? "uncategorized") === category` when `category` is passed, `staleTime: 5 * 60_000`, `refetchOnWindowFocus: false`.
- `useLorebook(id: string | null)`: `useQuery` (`detail(id ?? "")`), `enabled: !!id`, throws `new ApiError("Lorebook not found", 404)` if missing, `staleTime: 5 * 60_000`, `refetchOnWindowFocus: false`, does not retry on `ApiError` 404 (otherwise up to 3).
- `useCreateLorebook()`: `createLorebookSchema.parse(data)` → `storageApi.create<Lorebook>("lorebooks", ...)`, invalidates `lorebookKeys.all`.
- `useUpdateLorebook()`: `updateLorebookSchema.parse(data)` → `storageApi.update<Lorebook>("lorebooks", id, ...)`, invalidates `all`, `list()`, `detail(id)`, `active()`, and `characterKeys.all`.
- `useUploadLorebookImage()`: `{ id, image, filename? }` → `lorebookCommandApi.uploadImage<Lorebook>(id, image, filename)`, invalidates `all`, `list()`, `detail(id)`.
- `useDeleteLorebook()`: `storageApi.delete("lorebooks", id)`, onSuccess calls `qc.removeQueries` for `detail(id)` and `entries(id)` (prevents stale ghost editors), then invalidates `lorebookKeys.all` and `characterKeys.all`.
- `useDuplicateLorebook()`: `storageCommandsApi.duplicate<Lorebook>("lorebooks", id)`, invalidates `lorebookKeys.all`.
- `useLorebookEntries(lorebookId: string | null)`: `useQuery` (`entries(lorebookId ?? "")`), `storageApi.list<LorebookEntry>("lorebook-entries", { filters: { lorebookId } })`, `enabled: !!lorebookId`.
- `useEntriesAcrossLorebooks(lorebookIds: string[])`: deduplicates IDs, runs parallel `useQueries` with `lorebookKeys.entries(id)`, returns `{ entries, isLoading, isError, error }` where `entries` is `undefined` until every query succeeds (or `[]` when input is empty).
- `useCreateLorebookEntry()`: `{ lorebookId, ...data }` → `createLorebookEntrySchema.parse({ ...data, lorebookId })` → `storageApi.create`, invalidates `entries(lorebookId)`, `active()`, `characterKeys.all`.
- `useDuplicateLorebookEntry()`: `{ entry }` → clones entry omitting `id`, appends `" (Copy)"` to `entry.name`, parses via `createLorebookEntrySchema`, creates entry, invalidates `entries(entry.lorebookId)`, `active()`, `characterKeys.all`.
- `useUpdateLorebookEntry()`: `{ lorebookId, entryId, ...data }` → `updateLorebookEntrySchema.parse(data)` → `storageApi.update`, invalidates `entries(lorebookId)`, `entry(entryId)`, `active()`, `characterKeys.all`.
- `useDeleteLorebookEntry()`: `{ lorebookId, entryId }` → `storageApi.delete("lorebook-entries", entryId)`, invalidates `entries(lorebookId)`, `active()`, `characterKeys.all`.
- `useBulkUnvectorizeLorebookEntries()`: `{ lorebookId, entryIds? }` → loads requested IDs (filtered to `lorebookId`) or all entries in `lorebookId`, clears `embedding: null` on entries with non-empty `embedding` via `updateLorebookEntrySchema.parse({ embedding: null })`, returns `{ lorebookId, requested, cleared }`, invalidates `entries(lorebookId)`, `active()`, `characterKeys.all`.
- `useTransferLorebookEntries()`: `{ sourceLorebookId, targetLorebookId, entryIds, operation: "copy" | "move" }` → for each entry belonging to `sourceLorebookId`, updates `lorebookId`/`folderId: null` on `"move"` or clones omitting `id` into `targetLorebookId` with `folderId: null` on `"copy"`, returns `{ operation, sourceLorebookId, targetLorebookId, requested, transferred, created }`, invalidates source & target `entries`, `active()`, `characterKeys.all`.
- `useReorderLorebookEntries()`: `{ lorebookId, entryIds, folderId }` → `lorebookEntryApi.reorder(...)`, calls `qc.setQueryData(entries(lorebookId), entries)` + invalidates `entries`, `active()`, `characterKeys.all`.
- `useLorebookFolders(lorebookId: string | null)`: `useQuery` (`folders(lorebookId ?? "")`), `storageApi.list<LorebookFolder>("lorebook-folders", { filters: { lorebookId } })`, `enabled: !!lorebookId`.
- `useCreateLorebookFolder()`: `{ lorebookId, ...data }` → `createLorebookFolderSchema.parse({ ...data, lorebookId })` → creates folder, invalidates `folders(lorebookId)`.
- `useUpdateLorebookFolder()`: `{ lorebookId, folderId, ...data }` → `updateLorebookFolderSchema.parse(data)` → updates folder, invalidates `folders(lorebookId)` and `active()`.
- `useDeleteLorebookFolder()`: `{ lorebookId, folderId }` → deletes folder, invalidates `folders(lorebookId)`, `entries(lorebookId)`, `active()`, `characterKeys.all`.
- `useReorderLorebookFolders()`: `{ lorebookId, folderIds, parentFolderId }` → `lorebookFolderApi.reorder(...)`, calls `qc.setQueryData(folders(lorebookId), folders)` + invalidates `folders`, `active()`.
- `useActiveLorebookEntries(chatId: string | null, enabled = false, options: { includeTestScanTrigger?: boolean } = {})`: `useQuery` with key `[...lorebookKeys.active(chatId), { includeTestScanTrigger }] as const`, calls `scanActiveLorebookEntries(storageApi, chatId!, { includeTestScanTrigger })`, `enabled: !!chatId && enabled`, `staleTime: 30_000`.

---

## 5. `components/shared/LorebookFormFields.tsx`

Exports:

- `FieldGroup({ label, icon: Icon, help?, children })`: header row with amber icon, label, optional `<HelpTooltip>`, and `children`.
- `KeysEditor({ keys, onChange })`: amber keyword chips with remove (`×`) buttons + text input (Enter or Add button appends trimmed non-duplicate keyword).
- `ToggleButton({ label, value, onChange, tooltip? })`: full-width button with amber highlight when true and `ToggleRight`/`ToggleLeft` icon.
- `NumberField({ label, value, onChange, min?, max? })`: labeled numeric input calling `onChange(parseInt(e.target.value) || 0)`.
- `ExpandableTextarea({ value, onChange, onBlur?, onCommit?, rows?, placeholder?, title? })`: textarea supporting `Tab` indentation insertion (`\t` at cursor) + expand button (`Maximize2`) opening a full-viewport modal editor (`ExpandedContentModal`, rendered via `createPortal(..., document.body)` so parent stacking/overflow never clips it) featuring Escape-to-save-and-close, auto-focus, `Done` button, and **Rewrite** mode toggling `<MagicRewritePanel value={local} onResultChange={...} />` with Back/Apply buttons.
- `estimateTokens(text: string): number`: `Math.ceil(text.length / 4)`.

---

## 6. `components/entries/lorebook-entry-row-status.ts`

Exports:

- `type EntryStatus = "constant" | "selective" | "normal"`
- `deriveStatus(entry: LorebookEntry): EntryStatus` (`constant` → `"constant"`, else `selective` → `"selective"`, else `"normal"`)
- `statusToFlags(status: EntryStatus): { constant: boolean; selective: boolean }`
- `STATUS_LABEL`: `{ constant: "Constant", selective: "Selective", normal: "Normal" }`
- `STATUS_DESCRIPTION`: plain-English description per status
- `STATUS_DOT_CLASS`: color + shape per status (`constant`: amber square `rounded-[2px]`, `selective`: violet diamond `rotate-45`, `normal`: emerald circle)
- `getNextStatus(status: EntryStatus): EntryStatus`: cycles `normal → constant → selective → normal`.

---

## 7. `components/entries/LorebookEntryRowControls.tsx`

Exports 4 controlled inputs:

- `CompactSelect({ value, onChange, options, title?, className? })`
- `CompactNumber({ value, onCommit, title?, ariaLabel, prefix?, suffix?, min?, max? })`: draft string state synced to `value`, commits clamped integer on blur or Enter (reverts invalid `NaN`).
- `MobileSelect({ label, value, onChange, options })`: labeled `h-9` touch-friendly select.
- `MobileNumber({ label, value, onCommit, min?, max?, suffix? })`: labeled `h-9` touch-friendly draft numeric input with clamp & Enter-to-blur.

---

## 8. `components/entries/LorebookFolderRow.tsx`

Exports `LorebookFolderRow` accepting props:
`{ folder, folders, lorebookId, entryCount, isCollapsed, onToggleCollapse, draggable, isDragging, isNestTarget?, inheritedDisabled?, onDragHandleMouseDown, onDragStart, onDragOver, onDrop, onDragEnd }`.

Behavior:

- Uses `useUpdateLorebookFolder` and `useDeleteLorebookFolder` with optimistic mirrors (`localEnabled`, `localName`, `localParentId`) rolling back on `onError`.
- Drag handle (`GripVertical`), expand/collapse chevron (`aria-label`), enable/disable toggle (`aria-label`, muted icon & tooltip when `inheritedDisabled`), folder icon, inline editable folder name input (commits trimmed non-empty name on blur/Enter, reverts empty), parent folder `CompactSelect` (shown when `folders.length > 1 || localParentId !== null`, populated with `"(no parent)"` plus candidates passing `canReparentFolder`), `"parent off"` badge when `inheritedDisabled`, entry count pill, and Delete button (`showConfirmDialog` with destructive tone explaining entries move back to root when `entryCount > 0`).

---

## 9. `components/entries/LorebookEntryRow.tsx`

Exports `LorebookEntryRow` accepting props:
`{ entry, lorebookId, isExpanded, onToggleExpand, characters, characterTags, folders, draggable, isDragging, onDragHandleMouseDown, onDragStart, onDragOver, onDrop, onDragEnd, selectionMode?, isSelected?, onToggleSelected?, previewMatch?: "matched" | "constant" }`.

Behavior:

- Optimistic mirrors for `enabled`, `status`, `position`, `depth`, `order`, `probability` (default `100`, saved as `null` when `100`), `name`, `useRegex` — re-syncing cleanly when upstream `entry` changes without clobbering active edits.
- Optional left-edge `3px` keyword-test accent bar & chip (`"Would activate"` / `"Always active"`) when `previewMatch` is set.
- Compact header row: drag handle, optional `selectionMode` checkbox button, expand chevron, enable toggle, regex key-matching toggle (`Regex`), status cycle dot button (`getNextStatus`), inline editable name input (reverts empty), vectorization status icon (`Ban` excluded / `CheckCircle2` vectorized / `CircleDashed` not vectorized) with hover/focus/click popover tooltip, mobile quick-controls popover (`md:hidden`, Escape & outside-pointer close) with `MobileSelect`/`MobileNumber` for Position, Depth (when `position === 2`), Order, Probability, and Folder (when `folders.length > 0`), Lock badge when `entry.locked`, desktop inline cluster (`hidden md:flex`) with `CompactSelect`/`CompactNumber` for Position (`↑Char`/`↓Char`/`@Depth`), Depth, Order, Probability, and Folder, token estimate badge (`lg:inline-flex`), Duplicate button (`useDuplicateLorebookEntry`), and Delete button (`useDeleteLorebookEntry` with 6s `sonner` Undo toast recreating the deleted entry snapshot via `useCreateLorebookEntry`).
- Renders `<LorebookEntryDrawer entry={entry} lorebookId={lorebookId} characters={characters} characterTags={characterTags} />` when `isExpanded`.

---

## 10. `components/entries/LorebookEntryDrawer.tsx`

Exports `LorebookEntryDrawer({ entry, lorebookId, characters, characterTags })`:

- Autosaves edits after `850ms` debounce via `useUpdateLorebookEntry`, flushes on drawer blur-out (`onBlurCapture` when `relatedTarget` leaves drawer), on switching `entry.id`, on unmount (via `mutate`), and registers an app-close guard via `registerAppCloseGuard` (`label: "Lorebook entry"`). Tracks `dirty`/`saving`/`saveError` status footer (`Saved automatically`, `Autosaving…`, `Saving…`, or retry error text).
- Sections:
  1. Status banner (`STATUS_DOT_CLASS` + `STATUS_DESCRIPTION`).
  2. Description textarea (for Knowledge Router).
  3. Primary Keys (`KeysEditor`).
  4. Secondary Keys (`KeysEditor`) + 4 `SelectiveLogic` toggle buttons (`AND ANY`=`and`, `AND ALL`=`and_all`, `NOT ANY`=`not`, `NOT ALL`=`not_all`; normalizes legacy `"or"` to `"and"`).
  5. Collapsible `<details>` **Context filters & matching sources**: Characters (`characterFilterMode` + `characterFilterIds`), Character tags (`characterTagFilterMode` + `characterTagFilters`), Generation (`generationTriggerFilterMode` + `generationTriggerFilters` over the 10 trigger values `conversation`, `roleplay`, `chat`, `continue`, `autonomous`, `swipe`, `impersonate`, `prompt_preview`, `test_scan`, `lorebook_assistant`), and Additional matching sources (`character_name`, `character_description`, `character_personality`, `character_scenario`, `character_tags`, `persona_description`, `persona_tags`).
  6. Content (`ExpandableTextarea`) + token estimate (`~N tokens`).
  7. 7 feature toggles (`Whole Words`, `Case Sensitive`, `Locked`, `No Recursion`, `Non-recursable`, `Delay to Recursion`, `No Vector`).
  8. Role select (`system`, `user`, `assistant`).
  9. Timing grid (`Sticky`, `Cooldown`, `Delay`, `Ephemeral`, converting `0` → `null`).
  10. Group & Tag section (`Group` input, `Group Weight` number default `100`, `Prioritize`=`groupOverride`, `Group Scoring`=`useGroupScoring`, `Tag` input).
