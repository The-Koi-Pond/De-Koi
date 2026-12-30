# Clean-Room Spec: Lorebooks UI (Editor, Panel, Dialogs & Assignment)

Issue: `#1580` (Batch TA-4b)

## Scope

Rebuild the following 25 files under `src/features/catalog/lorebooks/` from this specification alone without copying legacy source text:

### Editor (`src/features/catalog/lorebooks/components/editor/`)

1. `lorebook-editor-utils.ts`
2. `LorebookUnsavedWarning.tsx`
3. `LorebookEditorHeader.tsx`
4. `LorebookEditorTabs.tsx`
5. `LorebookKeywordTestPanel.tsx`
6. `LorebookEntriesToolbar.tsx`
7. `LinkedResourcePicker.tsx`
8. `LorebookVectorizeSection.tsx`
9. `use-lorebook-overview-form.ts`
10. `use-lorebook-entry-selection.ts`
11. `use-lorebook-editor-drag-drop.ts`
12. `LorebookOverviewTab.tsx`
13. `LorebookEntriesTab.tsx`
14. `LorebookEditor.tsx`

### Panel (`src/features/catalog/lorebooks/components/panel/`)

15. `lorebook-panel-config.ts`
16. `lorebook-panel-model.ts`
17. `LorebookRow.tsx`
18. `LorebooksPanel.tsx`

### Dialogs (`src/features/catalog/lorebooks/components/dialogs/`)

19. `CreateLorebookModal.tsx`
20. `ImportLorebookModal.tsx`
21. `LorebookKeeperReviewModal.tsx`
22. `SaveMomentLoreDraftModal.tsx`
23. `lorebook-maker/lorebook-maker-helpers.ts`
24. `lorebook-maker/LorebookMakerModal.tsx`

### Assignment (`src/features/catalog/lorebooks/components/assignment/`)

25. `LorebookAssignmentSection.tsx`

## Global Constraints

- Follow ESLint, Prettier, `tsc -b`, `knip`, architecture-boundary rules, and text-size rules (never use arbitrary font sizes smaller than `0.5625rem`, except note `LorebookKeeperReviewModal` should use `text-[0.625rem]` or `text-xs`, never `< 0.5625rem`).
- Never import `useMutation` directly from `@tanstack/react-query`; always import `useMutation` from `src/shared/hooks/use-mutation`.
- Preserve all exports consumed by `src/features/catalog/lorebooks/shell.ts`, `assignment.ts`, `index.ts`, and `ModalRenderer.tsx`.
- Preserve every existing unit test contract in:
  - `LorebookKeywordTestPanel.spec.ts`
  - `lorebook-panel-model.spec.ts`
  - `LorebookKeeperReviewModal.spec.tsx`
  - `LorebookMakerModal.spec.tsx`
  - `lorebook-assignment-model.test.ts`
  - `lorebook-keeper-updates.spec.ts`

---

## Group A: Editor (`components/editor/`)

### 1. `lorebook-editor-utils.ts`

- `export function readBoolFlag(value: unknown): boolean`:
  - `boolean` -> returns `value`.
  - `number` -> returns `value !== 0`.
  - `string` -> trims & lowercases; returns `true` for `"true" | "1" | "yes" | "on"`, `false` for `"false" | "0" | "no" | "off"`, else `false`.
  - Any other type -> `false`.

### 2. `LorebookUnsavedWarning.tsx`

- `export function LorebookUnsavedWarning({ onKeepEditing, onDiscardAndClose, onSaveAndClose })`:
  - Renders `<div role="alert" className="flex items-center gap-3 bg-amber-500/10 px-4 py-2.5 text-xs">` with `<AlertTriangle>` (`aria-hidden="true"`), `"You have unsaved changes"`, and 3 buttons: `"Keep editing"`, `"Discard & close"`, `"Save & close"`.

### 3. `LorebookEditorHeader.tsx`

- `export function LorebookEditorHeader({ name, category, entryCount, dirty, saving, onClose, onSave, onExport, onDelete })`:
  - Renders top header bar (`border-b border-[var(--border)] px-4 py-3`):
    - Back button (`<ArrowLeft>`) calling `onClose`.
    - Amber-orange gradient `<BookOpen>` badge.
    - Title `<h2>{name}</h2>` and subtitle `{entryCount} {entryCount === 1 ? "entry" : "entries"} • {category}`.
    - Save button (`disabled={!dirty || saving}`, `<Save>`, label `saving ? "Saving…" : "Save"`).
    - Export button (`title="Export lorebook"`, `<Upload>`).
    - Delete button (`title="Delete lorebook"`, `<Trash2>`).

### 4. `LorebookEditorTabs.tsx`

- Exports `type LorebookEditorTabId = "overview" | "entries"` and `export function LorebookEditorTabs({ activeTab, entriesCount, onChange })`.
- Responsive `<nav>`: vertical `w-44` sidebar on wide viewports, horizontal scrollable row at `@max-5xl`.
- Two tabs: `"Overview"` (`Settings2`) and `"Entries"` (`FileText`, showing count badge `{entriesCount}`). Highlights active tab with amber/orange tint and ring.

### 5. `LorebookKeywordTestPanel.tsx`

- Exports:
  - `export function getKeywordTraceSummary(traceEntries: LorebookActivationTraceEntry[], visibleTraceEntryIds: string[], visibleEnabledEntryCount: number)`:
    - Filters `traceEntries` to those whose `entryId` is in `new Set(visibleTraceEntryIds)`.
    - Counts `includedCount` (`status === "included"`), `matchedCount` (`status === "matched"`), `skippedCount` (`status === "skipped"`).
    - Returns `{ displayedMatchCount: includedCount, enabledEntryCount: visibleEnabledEntryCount, firstSkipped: scoped.find(e => e.status === "skipped"), includedCount, matchedCount, skippedCount, traceScopeLabel: scoped.length === traceEntries.length ? "Trace" : "Visible trace" }`.
  - `export function LorebookKeywordTestPanel({ open, text, previewActive, traceEntries, visibleTraceEntryIds, visibleEnabledEntryCount, onOpenChange, onTextChange })`:
    - Collapsible card with toggle button (`aria-expanded={open}`, `<FlaskConical>`, `"Keyword test"`, match badge `{displayedMatchCount} match(es)` when `previewActive`, rotating `<ChevronDown>`).
    - When `open`, shows helper description, `<textarea>` (`placeholder="Paste a paragraph or sample messages here…"`, `rows={4}`), clear button (`aria-label="Clear keyword test"`, `title="Clear keyword test"`, `<X>`) when `text` is non-empty, and when `previewActive` shows summary lines (`No visible entries would activate on this text.` or `${displayedMatchCount} of ${enabledEntryCount} visible enabled entry/entries would activate.`, `${traceScopeLabel}: ${includedCount} included, ${matchedCount} matched, ${skippedCount} skipped`, and optional `First skipped: ${firstSkipped.name} - ${firstSkipped.hint}`).

### 6. `LorebookEntriesToolbar.tsx`

- Exports:
  - `export type EntrySortKey = "order" | "name-asc" | "name-desc" | "tokens" | "keys" | "newest" | "oldest"`.
  - `export function LorebookEntriesToolbar({ search, sort, selectionMode, onSearchChange, onSortChange, onToggleSelectionMode, onAddFolder, onAddEntry })`:
    - Flex-wrap row with: search input (`placeholder="Search entries…"`, `aria-label="Search entries"`), sort `<select aria-label="Sort entries">` with options (`Order`, `Name A→Z`, `Name Z→A`, `Tokens ↓`, `Keys ↓`, `Newest`, `Oldest`), `"Select"` toggle button (amber highlight when active), `"Add Folder"` button, and `"Add Entry"` amber-orange CTA button.
  - `export function LorebookEntrySelectionToolbar({ selectedCount, visibleEntryCount, transferTargetLorebooks, transferTargetId, transferPending, unvectorizePending, onSelectAll, onClear, onTransferTargetChange, onCopy, onMove, onUnvectorize, onDone })`:
    - Bulk selection bar showing `{selectedCount} selected`, `"Select all"`, `"Clear"`, target lorebook `<select>` (shows `"Create another lorebook first"` when empty), `"Copy"`, `"Move"`, `"Unvectorize"`, and `"Done"`.

### 7. `LinkedResourcePicker.tsx`

- Exports `export type LinkedResourceItem = { id: string; name: string; description?: string | null; searchText?: string[]; deleted?: boolean }` and `export function LinkedResourcePicker(props)`.
- Props: `label`, `help`, `emptyText`, `addLabel`, `searchPlaceholder`, `icon`, `items`, `selectedIds`, `search`, `onSearchChange`, `isLoading = false`, `isError = false`, `isOpen`, `onOpen`, `onClose`, `onAdd`, `onRemove`.
- Displays label + `<HelpTooltip text={help} />`.
- Lists selected items (missing IDs render fallback `{ id, name: "(deleted)", description: id, deleted: true }`), each with remove button (`aria-label={`Remove ${item.name}`}`, `title={`Remove ${item.name}`}`).
- When closed, renders dashed `"Add ..."` button (`aria-label={addLabel}`).
- When open, renders inline search input (`autoFocus`, `aria-label={`Search ${label.toLowerCase()}`}`), close button (`aria-label={`Close ${label.toLowerCase()} picker`}`), and scrollable list (`max-h-40`) of unselected items matching all whitespace-separated lowercase search terms across `item.searchText ?? [item.name, item.description ?? ""]`.
- Empty states: `"Loading..."`, `${label} could not be loaded.`, `All ${label.toLowerCase()} already added.`, or `"No matches."`.

### 8. `LorebookVectorizeSection.tsx`

- Exports `export function LorebookVectorizeSection({ lorebookId, entries, excludeFromVectorization, hasUnsavedVectorizationToggle })`.
- Uses `useQueryClient()`, `useBulkUnvectorizeLorebookEntries()`, and `useConnections()` from `../../../connections/index`.
- Filters embedding-capable connections: excludes `id === "__local_sidecar__"`, `provider === "openai_chatgpt"`, `provider === "claude_subscription"`, and requires non-empty trimmed string `embeddingModel`.
- Auto-selects first embedding connection when `selectedConnectionId` is empty.
- Counts vectorizable entries (0 if `excludeFromVectorization`, else entries where `!readBoolFlag(entry.excludeFromVectorization)`), vectorized entries (`Array.isArray(e.embedding) && e.embedding.length > 0`), missing count, and `allVectorized`.
- `handleVectorize`: calls `lorebookCommandApi.vectorize(lorebookId, { connectionId, model, onlyMissing: !allVectorized })`, invalidates `lorebookKeys.entries(lorebookId)`, sets success/error result message via `toUserMessage`.
- `handleUnvectorizeAll`: confirms via `showConfirmDialog` (`title: "Unvectorize Lorebook"`, `confirmLabel: "Unvectorize"`), calls `unvectorizeEntries.mutateAsync({ lorebookId, entryIds: vectorizedEntryIds })`, sets result message.
- Displays status pill (`{vectorizedCount}/{vectorizableEntryCount} entries vectorized`), unsaved toggle / No Vector / no embedding connection notices, connection select, Vectorize/Re-vectorize button, and `"Unvectorize all"` button.

### 9. `use-lorebook-overview-form.ts`

- Exports `export function useLorebookOverviewForm({ lorebook, lorebookId, onUpdateLorebook })`.
- Manages form states (`formName`, `formDescription`, `formCategory`, `formEnabled`, `formIsGlobal`, `formExcludeFromVectorization`, `formScanDepth`, `formTokenBudget`, `formRecursive`, `formMaxRecursionDepth`, `formCharacterIds`, `formPersonaIds`, `formTags`, `newTag`, `characterLinkSearch`, `personaLinkSearch`, `characterLinkPickerOpen`, `personaLinkPickerOpen`, `lorebookDirty`, `saving`) and all setters + `markLorebookDirty` + `handleSaveLorebook`.
- Loads form values from `lorebook` whenever `loadedLorebookIdRef.current !== lorebook.id`, deduplicating `characterIds` (falling back to `[lorebook.characterId]`) and `personaIds` (falling back to `[lorebook.personaId]`), resetting `dirtyVersionRef` and `lorebookDirty = false`.
- Tracks `formSnapshotRef` and `dirtyVersionRef` so `handleSaveLorebook` only clears `lorebookDirty` if no edits happened while the save request was in flight!
- When `saveSnapshot.isGlobal` is true, submits `characterIds: []` and `personaIds: []`.
- On error, toasts via `toUserMessage(error, { fallback: "Couldn't save lorebook. Try again." })` and returns `false`; on success returns `true`.

### 10. `use-lorebook-entry-selection.ts`

- Exports `export function useLorebookEntrySelection({ lorebookId, lorebooks, entries, filteredEntries, folders, showFolderGrouping, collapsedFolderIds, onTransferEntries, onUnvectorizeEntries })`.
- Computes `transferTargetLorebooks` (other lorebooks sorted alphabetically), `hiddenFolderIds = collectHiddenFolderIds(folders, collapsedFolderIds)`, and `visibleEntryIds` (when `showFolderGrouping`, entries whose `folderId` is null or not in `hiddenFolderIds`; otherwise `filteredEntries`).
- Resets selection when `lorebookId` changes, keeps `entryTransferTargetId` pointed at a valid target, and prunes deleted entry IDs from `selectedEntryIds`.
- `transferSelectedEntries(operation: "copy" | "move")`: confirms `"move"` with `showConfirmDialog`, calls `onTransferEntries`, shows success toast, exits selection mode; shows error toast on failure.
- `unvectorizeSelectedEntries()`: counts vectorized entries among selection; if 0 shows `toast.info("No selected entries are vectorized.")`; otherwise confirms via `showConfirmDialog`, calls `onUnvectorizeEntries`, shows success/error toast.
- Returns `{ entrySelectionMode, selectedEntryIds, visibleEntryIds, transferTargetLorebooks, entryTransferTargetId, setEntryTransferTargetId, toggleEntrySelectionMode, selectAllVisibleEntries, clearEntrySelection, exitEntrySelectionMode, toggleEntrySelection, transferSelectedEntries, unvectorizeSelectedEntries }`.

### 11. `use-lorebook-editor-drag-drop.ts`

- Exports `export type FolderDropTarget = { id: string; zone: "before" | "inside" | "after" }` and `export function useLorebookEditorDragDrop(params)`.
- Computes `canReorderEntries = showFolderGrouping && entries.length > 1 && !reorderEntriesPending` and `canReorderFolders = showFolderGrouping && folders.length > 1 && !reorderFoldersPending`.
- Supports entry drag within same container (reordering via `onReorderEntries({ lorebookId, entryIds, folderId })`) or across containers (folder header, folder body, root list) using midpoint calculation (`clientY < rect.top + rect.height / 2`) and `entryDragReadyRef` drag-handle gating.
- Supports folder drag (`folderDragReadyRef` gating) with 3 header drop zones (`< 28%` `"before"`, `> 72%` `"after"`, middle `"inside"`), folder body nesting (`"inside"`), and root area un-nesting (`parentFolderId: null`), validating every reparent with `canReparentFolder(folders, draggedId, newParentId).ok` before accepting drop or calling `onReorderFolders`.
- Returns all state, refs, reset helpers, and event handlers consumed by `LorebookEditor` and `LorebookEntriesTab`.

### 12. `LorebookOverviewTab.tsx`

- Exports `export type LorebookOverviewScopeSummary` and `export function LorebookOverviewTab(props)`.
- Renders Name input, Description `<ExpandableTextarea>`, `<TagInput tone="amber">`, Category button group (icons `Globe`, `Users`, `UserRound`, `Wand2`, `BookOpen` over `LOREBOOK_CATEGORY_OPTIONS`), linked Characters & Personas `<LinkedResourcePicker>` grid (hidden when `global` is true), Enabled toggle + Scope summary card (`Linked To:`) + Global toggle, Scan Depth / Token Budget / Recursive (+ conditional Max Depth 1–10) / No Vector controls with `<HelpTooltip>`, and `<LorebookVectorizeSection>` passing `hasUnsavedVectorizationToggle={excludeFromVectorization !== readBoolFlag(persistedExcludeFromVectorization)}`.
- Marks dirty via `onDirty()` on every field change.

### 13. `LorebookEntriesTab.tsx`

- Exports `export function LorebookEntriesTab(props)`.
- Renders `<LorebookKeywordTestPanel>`, `<LorebookEntriesToolbar>`, conditional `<LorebookEntrySelectionToolbar>`, summary metrics row (entry count, folder count, estimated total tokens, `"Folder view paused..."` notice when `!showFolderGrouping && folders.length > 0`), empty state when no entries and no folders.
- When `showFolderGrouping` is true: recursively renders `folderForest.roots` (guarding cycles with a `renderedFolderIds` Set) using `<LorebookFolderRow>` + indented collapsible child container (showing empty drop hint, `<LorebookEntryRow>` items with before/after amber drop indicator bars, and nested child folders passing `ancestorDisabled || folder.enabled === false`), followed by root drop container (`ref={entryListRef}`) with root `<LorebookEntryRow>` items.
- When `!showFolderGrouping`: renders flat `filteredEntries` with `draggable={false}` (or `"No entries match your search"` empty state).

### 14. `LorebookEditor.tsx`

- Exports `export function LorebookEditor()`.
- Reads `lorebookDetailId`, `lorebookEntryDetailId`, `closeLorebookDetail`, `clearLorebookEntryDetail`, `setEditorDirty` from `useUIStore`, and `activeChat` from `useChatStore`.
- Loads lorebook, lorebooks, entries, folders, personas, linked characters (`useCharacterSummariesByIds`), and conditionally all characters (`useCharacterSummaries` when character picker is open or entries tab is active, with 180ms debounced search).
- Persists folder collapse state per lorebook in `localStorage` under `lorebook-folder-collapsed:${lorebookId}`.
- Auto-opens Entries tab and expands `focusEntryId` when `lorebookEntryDetailId` is set and present in `entries`, then calls `clearLorebookEntryDetail()`.
- Runs debounced (150ms) keyword preview scans via `scanForActivatedEntriesWithTrace([{ role: "user", content: scanText }], entries, { ignoreTiming: true, generationTriggers: ["test_scan", "chat"] })` with monotonic scan-id guard, producing `previewMatches` map (`"constant"` or `"matched"` for `"included"` traces).
- If `lorebookId` is set and `isError` is true, toasts `"This lorebook no longer exists..."` and closes detail so the user is never stranded on a shimmer.
- Supports Add Folder (`name: "New Folder", enabled: true`), Add Entry (`name: "New Entry"`, auto-expands drawer and switches to Entries tab), Export (`ExportFormatDialog` + `exportApi.lorebook` + `triggerDownloadWithToast` / `toastExportError`), Delete (confirmed via `showConfirmDialog`), and Close (opens `LorebookUnsavedWarning` if dirty).
- Composes `LorebookEditorHeader`, `LorebookEditorTabs`, `LorebookOverviewTab`, and `LorebookEntriesTab`.

---

## Group B: Panel (`components/panel/`)

### 15. `lorebook-panel-config.ts`

- Exports `type LorebookPanelCategory = LorebookCategory | "all" | "active"`, `LOREBOOK_PANEL_CATEGORIES` (all/active/world/character/npc/spellbook/uncategorized with labels `"All"`, `"Active"`, `"World"`, `"Character"`, `"NPC"`, `"Spellbook"`, `"Other"` and lucide icons `Layers`, `Zap`, `Globe`, `Users`, `UserRound`, `Wand2`, `BookOpen`), and `LOREBOOK_CATEGORY_COLORS` gradient classes.

### 16. `lorebook-panel-model.ts`

- Exports:
  - `type LorebookPanelSort = "name-asc" | "name-desc" | "newest" | "oldest" | "tokens"`
  - `type LorebookPanelActiveFilter = "all" | "active"`
  - `formatLorebookTokenBudget(tokens: number): string`: `< 1000` -> `String(tokens)`; otherwise `${(tokens / 1000).toFixed(1).replace(/\.0$/, "")}k` (e.g. `800 -> "800"`, `1200 -> "1.2k"`, `2000 -> "2k"`).
  - `parseLorebookTags(lorebook: Pick<Lorebook, "tags">): string[]`: handles string array or JSON-stringified string array safely.
  - `collectLorebookTags(lorebooks: readonly Lorebook[]): string[]`: sorted unique tags.
  - `filterLorebooksForPanel({ lorebooks, activeFilter, activeScopeContext, typeFilters, tagFilters, searchQuery, getCharacterNames, getPersonaNames })`:
    - If `activeFilter === "active"`, keeps lorebooks where `resolveActiveLorebookScopeReasons(lb, activeScopeContext).length > 0`.
    - Filters by `matchesTagFilters([lb.category || "uncategorized"], typeFilters)` (empty category counts as `"uncategorized"`!).
    - Filters by `matchesTagFilters(parseLorebookTags(lb), tagFilters)`.
    - If `searchQuery` is truthy, case-insensitive substring match against `name`, `description`, character names, persona names, and tags.
  - `sortLorebooksForPanel(lorebooks, sort)` for all 5 sort keys.
  - `groupLorebooksByCategory(lorebooks)` returning `Map<string, Lorebook[]>` keyed by `lorebook.category || "uncategorized"`.

### 17. `LorebookRow.tsx`

- Exports `export function LorebookRow(props)`.
- Resolves `lorebook.imagePath` via `resolveManagedLocalAssetThumbnailUrl(lorebook.imagePath, 64)` with cancellation guard.
- Shows thumbnail image (with hover/focus camera upload overlay button when not in selection mode) or category gradient + icon, plus amber glowing dot lantern when enabled (`lorebook.enabled !== false`) and grayscale + dimmed opacity when disabled.
- Screen reader status text (`", switched off"` / `", switched on"`).
- Single truncated metadata line: `{typeLabel}`, optional ` · ~${formatLorebookTokenBudget(tokenBudget)} budget`, optional ` · <UserRound /> ${linkedName}`, optional description or ` · No description`.
- Right-edge `<CatalogRowActions>` (when not in selection mode) with Switch on/off (`Power`), Copy (`Copy`), and Delete (`Trash2`) actions using `catalogRowActionsRowProps`.
- Selection checkbox button when `selectionMode` is active; draggable support.

### 18. `LorebooksPanel.tsx`

- Exports `export function LorebooksPanel()`.
- Full library panel with:
  - Hidden `<input type="file" accept="image/*">` for per-lorebook cover picture uploads (validates `file.type.startsWith("image/")`, reads via `FileReader.readAsDataURL`, calls `useUploadLorebookImage`).
  - `<CatalogActionBar tone="amber">` (Create, Import, AI Maker, Select toggle).
  - `<CatalogSearchStrip>` (search + sort `A-Z`, `Z-A`, `Newest`, `Oldest`, `Token Budget`).
  - `<CatalogFilterRow>` with `All` / `Active` pills, `Type` expandable filter chips (tri-state include/exclude over world/character/npc/spellbook/uncategorized), and `Tags` expandable filter chips (with tag deletion via `showConfirmDialog`). Prunes stale tag filters once lorebooks load.
  - Bulk selection toolbar: count, `Select visible`, `Clear`, Move-to-folder `<select>` (`Unfiled` + folders), `Delete` (via `showConfirmDialog` + `Promise.allSettled`), `Export ZIP` (`ExportFormatDialog` + `exportApi.lorebooksBulk`), `Done`.
  - Library folders (`useLibraryFolders("lorebooks")`, create/rename inline/delete/collapse, drag-and-drop with `application/x-de-koi-lorebook-id` MIME + `data-lorebook-library-folder-id` and `data-lorebook-library-root` drop zones).
  - Loading shimmer, folder error retry box with flat fallback list, empty state, and category-grouped or flat root lorebooks list.

---

## Group C: Dialogs & Assignment (`components/dialogs/`, `components/assignment/`)

### 19. `CreateLorebookModal.tsx`

- Exports `export type CreateLorebookModalDefaults = { defaultCategory?: LorebookCategory; characterId?: string | null; personaId?: string | null; defaultScope?: LorebookScope | null }` and `export function CreateLorebookModal(props)`.
- Uses `useMutation` from `../../../../../shared/hooks/use-mutation` calling `storageApi.create("lorebooks", createLorebookSchema.parse({ ...data, ...(characterId ? { characterIds: [characterId] } : {}), ...(personaId ? { personaIds: [personaId] } : {}), ...(defaultScope ? { scope: defaultScope } : {}) }))`.
- Syncs `form.category` to `defaultCategory` when `open` becomes true.
- On success: invalidates `["lorebooks"]`, calls `onClose()`, resets form.
- Renders `<Modal open={open} onClose={onClose} title="Create Lorebook">` with Name `*` (`autoFocus`), Description textarea, Category select (`LOREBOOK_CATEGORY_OPTIONS`), error alert, Cancel and `"Create Lorebook"` buttons.

### 20. `ImportLorebookModal.tsx`

- Exports `export function ImportLorebookModal({ open, onClose })`.
- Multi-file drag-and-drop + hidden `<input type="file" accept=".json" multiple>` inside `<Modal title="Import Lorebook">`.
- For each file: parses JSON; detects Marinara envelope (`json.version === 1 && typeof json.type === "string" && json.type.startsWith("marinara_")`).
  - Marinara envelope -> `importApi.marinara({ ...json, timestampOverrides: { createdAt: file.lastModified, updatedAt: file.lastModified } })`.
  - Otherwise -> `importApi.stLorebook({ ...json, __filename: file.name.replace(/\.json$/i, ""), timestampOverrides: { createdAt: file.lastModified, updatedAt: file.lastModified } })`.
- Collects per-file `{ filename, success, message }`, invalidates `["lorebooks"]` if any succeeded, renders summary banner + per-file scrollable list, resets state on close.

### 21. `LorebookKeeperReviewModal.tsx`

- Exports `export function LorebookKeeperReviewModal({ open, onClose })`.
- Reads `pendingLorebookUpdates` and `dismissPendingLorebookUpdate` from `useAgentStore`. Displays `pending[0] ?? null` (returns `null` if empty).
- `handleApprove`: sets `applying = true`, clears `error`, calls `approveLorebookKeeperProposal(entry)`.
  - If `"already-reviewed"`, calls `toast(`"${entry.entryName}" was already reviewed.`)`.
  - Otherwise invalidates `lorebookKeys.entries(entry.lorebookId)` and `lorebookKeys.active()`, and shows `toast.success(...)`.
  - Dismisses `entry.id` and calls `onClose()` if `pending.length <= 1`.
  - On rejection, keeps proposal queued, displays `err instanceof Error ? err.message : "Failed to apply lorebook update."`, and does NOT close.
- `closeAndAdvance` (used by both Reject button and Modal `onClose`): guards against re-entry when `applying`, calls `rejectLorebookKeeperProposal(entry)`, toasts if `"already-reviewed"`, advances queue. On error, keeps proposal queued and displays error message.
- Renders `<Modal open={open} onClose={() => void closeAndAdvance()} title="Review Lorebook Keeper Update" width="max-w-2xl">` showing entry name, agent/action/lorebook/queue note, optional reason, proposed facts list (`entry.newFacts.length > 0 ? entry.newFacts : entry.content ? [entry.content] : []`), keys pills, error box, and `"Reject"` / `"Approve"` buttons.

### 22. `SaveMomentLoreDraftModal.tsx`

- Exports `export interface SaveMomentLoreDraftModalProps { open: boolean; onClose: () => void; source?: SaveMomentLoreDraftSource | null }` and `export function SaveMomentLoreDraftModal`.
- Uses `buildSaveMomentLoreDraft(source)`, `useLorebooks()`, `useCreateLorebookEntry()`, and `useUIStore(s => s.openLorebookEntryDetail)`.
- Initializes fields (`name`, `description`, `content`, `keys` comma-joined) from `draft` when opened; defaults `targetLorebookId` to first lorebook ID.
- Creates disabled entry (`enabled: false`, deduped comma-split `keys`, `sourceChatId`, `sourceMessageId`), closes modal, opens `openLorebookEntryDetail(targetLorebookId, entryId)` when created `id` is returned, and shows `"Lore draft created"` toast.

### 23. `lorebook-maker/lorebook-maker-helpers.ts`

- Exports:
  - Constants: `NEW_LOREBOOK_TARGET = "__new__"`, `DEFAULT_ENTRY_COUNT = 10`, `MIN_ENTRY_COUNT = 1`, `MAX_ENTRY_COUNT = 200`.
  - Types: `GeneratedLorebookEntry`, `GeneratedLorebookPayload`, `BatchProgress`.
  - `clampEntryCount(raw: string | number): number`: parses base-10 integer; returns `DEFAULT_ENTRY_COUNT` when non-finite or `0`; otherwise clamps `Math.trunc(parsed)` to `[MIN_ENTRY_COUNT, MAX_ENTRY_COUNT]`.
  - `normalizeLorebookCategory(category: unknown): LorebookCategory`: validates via `lorebookCategorySchema.safeParse(category)`, falling back to `"world"`.
  - `parseGeneratedLorebookPayload(doneData: unknown, fallbackText: string): GeneratedLorebookPayload | null`: tries direct object/JSON parse of `doneData`, then fenced ` ```json ... ``` ` inside `doneData`, then fenced JSON inside `fallbackText`, then raw JSON parse of `fallbackText`.
  - `buildValidatedLorebookEntry(lorebookId: string, entry: GeneratedLorebookEntry)`: calls `createLorebookEntrySchema.parse(...)` with defaults (`name: entry.name || "Untitled"`, `content: entry.content ?? ""`, `keys: entry.keys ?? []`, `secondaryKeys: entry.secondary_keys ?? entry.secondaryKeys ?? []`, `tag: entry.tag ?? ""`, `constant: entry.constant ?? false`, `order: entry.order ?? 100`).

### 24. `lorebook-maker/LorebookMakerModal.tsx`

- Exports `export function LorebookMakerModal({ open, onClose })`.
- Filters connections via `filterLanguageGenerationConnections(connectionsData)` and auto-selects first valid connection.
- Labels (matched by tests via `<label htmlFor=...>`): `"API Connection"`, `"Target Lorebook"` (with `"✦ Create new lorebook"` option for `NEW_LOREBOOK_TARGET`), `"Entries"` (number input clamped via `clampEntryCount`), `"World / Topic"` textarea.
- Generate button text: `"Generate Lorebook"` / `"Generating…"`, disabled when streaming, blank prompt, or no connection.
- Streams events from `generateLorebookMaker({ llm: llmApi, storage: storageApi }, { prompt, connectionId: effectiveConnectionId, entryCount, streaming: enableStreaming, ...(targetLorebookId !== NEW_LOREBOOK_TARGET ? { lorebookId: targetLorebookId } : {}) }, abort.signal)`:
  - `"token"` -> appends to `streamText`.
  - `"batch_start"` -> updates `batchProgress`; if `batch > 1`, appends `\n\n── Batch ${batch}/${totalBatches} ──\n\n` to `streamText`.
  - `"batch_done"` -> updates `batchProgress` (`entriesSoFar: event.data.totalEntriesSoFar`).
  - `"batch_warning"` -> sets `error`.
  - `"saved"` -> sets `saved = true` and invalidates `lorebookKeys.all`.
  - `"done"` -> parses via `parseGeneratedLorebookPayload(event.data, fullText)`.
  - `"error"` -> sets `streamError` and `error`.
  - After loop: if `parsedPayload` present, sets `generated` (and `saved = true` if targeting existing lorebook); else if `!streamError`, sets error `"Generated text wasn't valid JSON. You can try again."`.
  - Catches non-abort errors via `toUserMessage`; aborts active `AbortController` on modal close and on unmount without showing an error alert.
- `handleSaveNewLorebook`: creates lorebook via `createLorebook.mutateAsync({ name: generated.lorebook_name || "AI Generated Lorebook", description: generated.lorebook_description || "", category: normalizeLorebookCategory(generated.category), generatedBy: "lorebook-maker" })`, creates validated entries in parallel via `storageApi.create("lorebook-entries", buildValidatedLorebookEntry(lbId, entry))`, invalidates `lorebookKeys.entries(lbId)`, closes modal, resets local state, and calls `openLorebookDetail(lbId)`.
- Renders `<Modal open={open} onClose={handleClose} title="✦ AI Lorebook Maker" width="max-w-lg">` with `<DekiWorkingWindow visible={streaming || saving} />` and `<LorebookMakerPreview ... />`.

### 25. `assignment/LorebookAssignmentSection.tsx`

- Exports `export function LorebookAssignmentSection({ ownerType, ownerId, ownerName })`.
- Uses `useLorebooks()`, `useChatSummaries()`, `useUpdateLorebook()`, `useUIStore` (`openModal`, `openLorebookDetail`), and helpers from `../../lib/lorebook-assignment-model`.
- Filters out global lorebooks (`!lorebook.isGlobal`) for owner assignment.
- Shows header `"Assigned Lorebooks"` with `"New"` (opens `"create-lorebook"` modal with `defaultCategory: ownerCreateDefaultCategory(ownerType)`, `defaultScope: DEFAULT_LOREBOOK_SCOPE`, and `characterId` or `personaId`) and `"Assign"` buttons.
- Lists assigned lorebooks with name (clicking calls `openLorebookDetail`), scope label (`Disabled` / `1 chat` / `N chats` / `All chats`) + category, `"Scope"` button, and `"Remove lorebook"` button (removes only `ownerId` from owner's ID array).
- Renders `<Modal title="Assign Lorebook" width="max-w-3xl">` with search input, lorebook picker list, scope mode selector (`all` / `specific` / `disabled`), eligible chats multi-select when `specific` (preserving untouched chat IDs belonging to other owners when saving!), validation banner `"Choose at least one chat or use a different scope."`, and `"Save Assignment"` button.
