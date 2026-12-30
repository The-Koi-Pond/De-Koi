# Characters Panel, Library, and Modals Clean-Room Specification (`#1580`)

This specification defines the complete behavioral, UI, export, accessibility, and responsive contract for the 25 remaining components under `src/features/catalog/characters/components/`.

## Scope (25 files)

### Group A — Panel & Library (14 files)

1. `src/features/catalog/characters/components/CharacterAvatarImage.tsx`
2. `src/features/catalog/characters/components/CharactersSelectionToolbar.tsx`
3. `src/features/catalog/characters/components/CharactersFilterBar.tsx`
4. `src/features/catalog/characters/components/CharacterQuickStartContextMenu.tsx`
5. `src/features/catalog/characters/components/CharacterFirstMessageDialog.tsx`
6. `src/features/catalog/characters/components/CharacterListRow.tsx`
7. `src/features/catalog/characters/components/CharactersListSection.tsx`
8. `src/features/catalog/characters/components/CharacterGroupsSection.tsx`
9. `src/features/catalog/characters/components/CharactersPanel.tsx`
10. `src/features/catalog/characters/components/CharacterLibraryEmptyState.tsx`
11. `src/features/catalog/characters/components/CharacterLibraryToolbar.tsx`
12. `src/features/catalog/characters/components/CharacterLibraryCard.tsx`
13. `src/features/catalog/characters/components/CharacterLibraryDetailCard.tsx`
14. `src/features/catalog/characters/components/CharacterLibraryView.tsx`

### Group B — Modals & Card Lint (11 files)

15. `src/features/catalog/characters/components/CreateCharacterModal.tsx`
16. `src/features/catalog/characters/components/CharacterImportOptionsPanel.tsx`
17. `src/features/catalog/characters/components/CharacterImportLorebookPrompt.tsx`
18. `src/features/catalog/characters/components/CharacterImportDropZone.tsx`
19. `src/features/catalog/characters/components/CharacterImportStatusPanel.tsx`
20. `src/features/catalog/characters/components/ImportCharacterModal.tsx`
21. `src/features/catalog/characters/components/CharacterCardUpdateModal.tsx`
22. `src/features/catalog/characters/components/CharacterMakerGeneratedPreview.tsx`
23. `src/features/catalog/characters/components/CardLintReview.tsx`
24. `src/features/catalog/characters/components/CardLintModal.tsx`
25. `src/features/catalog/characters/components/CardCheckModal.tsx`

## Global Constraints

- Never import `useMutation` directly from `@tanstack/react-query` (only `useQuery` if needed); all mutations come through existing character hooks in `../hooks/use-characters`.
- Never use font sizes below `0.5625rem` (9px); use rem values (`text-[0.5625rem]`, `text-[0.625rem]`, `text-[0.6875rem]`, `text-[0.8125rem]`) instead of `text-[10px]`.
- Keep all CSS variables (`var(--background)`, `var(--foreground)`, `var(--card)`, `var(--sidebar)`, `var(--sidebar-accent)`, `var(--secondary)`, `var(--secondary-foreground)`, `var(--muted-foreground)`, `var(--accent)`, `var(--border)`, `var(--primary)`, `var(--primary-foreground)`, `var(--destructive)`, `var(--ring)`).
- No unused exports or dead code (`knip` strict).

## Portals, Z-Index, and Mobile (`390x844`) Contract

- `CharacterFirstMessageDialog` renders a fixed backdrop overlay (`fixed inset-0 z-[60] flex items-center justify-center bg-black/60 max-md:pt-[env(safe-area-inset-top)]`) so it sits cleanly above the mobile sheet (`z-50`) and handles safe-area insets. Clicking the backdrop calls `onClose`; clicking the dialog card stops propagation.
- `CharacterQuickStartContextMenu` delegates to `ContextMenu` (`src/shared/components/ui/ContextMenu`) which handles viewport clamping and Escape/outside-click dismissal.
- Modals (`CreateCharacterModal`, `ImportCharacterModal`, `CharacterCardUpdateModal`, `CardLintModal`, `CardCheckModal`) all wrap `Modal` from `../../../../shared/components/ui/Modal` so Escape stacking and mobile sheet framing work consistently.
- On mobile (`390x844` / `max-md`):
  - `CharacterGroupsSection` folder action trays switch to `max-md:static max-md:translate-y-0 max-md:opacity-100`, and member quick-start chat buttons switch to `max-md:opacity-100` so touch users can tap them without hover.
  - `CharacterLibraryCard` uses a horizontal compact row on narrow mobile screens (`flex h-full items-stretch` with `h-24 w-24` thumbnail) and switches to vertical cards on `sm:` (`sm:flex-col`, `sm:aspect-[4/3]`).
  - `CharacterLibraryView` renders `CharacterLibraryDetailCard` inline under the active card on `< lg` (`col-span-full lg:hidden`) and in a sticky/scrollable right-hand `<aside>` on `lg:` (`hidden ... lg:block`).
  - `CharactersPanel` footer stays sticky at the bottom (`sticky bottom-0 grid h-10 grid-cols-2`) with `"Browse online"` and `"Full library"` buttons.

---

## Detailed File Specifications

### 1. `CharacterAvatarImage.tsx`

- Thin wrapper exporting `CharacterAvatarImage` around `AvatarImage` from `../../../../shared/components/ui/AvatarImage` (using `type AvatarImageSizeHint`).
- Props: `{ src?: string | null; avatarFilePath?: string | null; avatarFilename?: string | null; alt: string; crop?: unknown; className?: string; thumbnailSize?: AvatarImageSizeHint; upgradeToFullResolution?: boolean; onError?: () => void }`.
- Forwards all props directly to `<AvatarImage ... />`.

### 2. `CharactersSelectionToolbar.tsx`

- Export `CharactersSelectionToolbar`.
- Props: `{ selectedCount: number; visibleCount: number; exportingSelected: boolean; onSelectVisible: () => void; onClearSelection: () => void; onDeleteSelected: () => void; onExportSelected: () => void; onDone: () => void }`.
- Renders a rounded bar with:
  - `"{selectedCount} selected"` count label.
  - `"Select visible"` button (disabled when `visibleCount === 0`).
  - `"Clear"` button (disabled when `selectedCount === 0`).
  - `"Delete"` button with `Trash2` icon (disabled when `selectedCount === 0`).
  - `"Export ZIP"` / `"Exporting..."` button with `Upload` icon (disabled when `selectedCount === 0 || exportingSelected`).
  - `"Done"` button calling `onDone`.

### 3. `CharactersFilterBar.tsx`

- Export `CharactersFilterBar`.
- Uses `CatalogSearchStrip`, `CatalogFilterRow`, `CatalogFilterPill`, `TagFilterChip`, `TagFilterClear` from `../../components/CatalogPanelControls`, and `type { FavoriteFilter, SortOption }` from `../lib/characters-panel-model`.
- Sort options (`SortOption`):
  - `"name-asc"`: label `"A-Z"`
  - `"name-desc"`: label `"Z-A"`
  - `"newest"`: label `"Newest"`
  - `"oldest"`: label `"Oldest"`
  - `"favorites"`: label `"Favorites first"`, short `"Favs"`
- Props: `{ search: string; onSearchChange: (value: string) => void; sort: SortOption; onSortChange: (value: SortOption) => void; favoriteFilter: FavoriteFilter; onFavoriteFilterChange: (value: FavoriteFilter) => void; allTags: string[]; tagsExpanded: boolean; onToggleTagsExpanded: () => void; includedTags: ReadonlySet<string>; excludedTags: ReadonlySet<string>; onClearTagFilters: () => void; onCycleTag: (tag: string) => void; onDeleteTag: (tag: string) => void }`.
- Renders:
  - `CatalogSearchStrip` with `placeholder="Search characters"`, `hint="Search names, or narrow it down with name:, tag:, description: or personality:"`, sort and sort options.
  - `CatalogFilterRow` (`label="Filter characters"`):
    - Three `CatalogFilterPill` buttons for `["all", "favorites", "non-favorites"]` (`"All"`, `"Favs"` with `Star` icon, `"Non-favs"`) with titles `"All characters"`, `"Favorites only"`, `"Not favorites"`.
    - When `allTags.length > 0`, a Tags toggle `CatalogFilterPill` (`active={hasTagFilters || tagsExpanded}`, `expanded={tagsExpanded}`) displaying `Tag` icon, `Tags (${allTags.length})`, optional summary `· +N · −M` when `hasTagFilters`, and rotating `ChevronDown`.
  - When `allTags.length > 0 && tagsExpanded`, renders a wrap container with optional `TagFilterClear` (`hasTagFilters`) and `TagFilterChip` for each tag (`mode` is `"include"` if in `includedTags`, `"exclude"` if in `excludedTags`, else `undefined`; `onCycle={() => onCycleTag(tag)}`, `onDelete={() => onDeleteTag(tag)}`).

### 4. `CharacterQuickStartContextMenu.tsx`

- Export `type CharacterQuickStartContextMenuState = { x: number; y: number; charId: string; charName: string; firstMes?: string; altGreetings?: string[] }` and `CharacterQuickStartContextMenu`.
- Props: `{ menu: CharacterQuickStartContextMenuState; pendingStartCharacterId: string | null; onClose: () => void; onStartRoleplay: (menu: CharacterQuickStartContextMenuState) => void; onStartConversation: (menu: CharacterQuickStartContextMenuState) => void; onStartFanfic: (menu: CharacterQuickStartContextMenuState) => void; onStartTrance: (menu: CharacterQuickStartContextMenuState) => void }`.
- Renders `<ContextMenu x={menu.x} y={menu.y} items={items} onClose={onClose} />` with 4 items using `ModeIcon` (`className="block"`) and Lucide fallbacks (`MessageCircle`, `Wand2`, `Feather`, `Orbit` at `0.75rem`):
  1. `"Quick Start Conversation"` (`mode="conversation"`) -> `onStartConversation(menu)`
  2. `"Quick Start Roleplay"` (`mode="roleplay"`, `disabled: pendingStartCharacterId === menu.charId`) -> `onStartRoleplay(menu)`
  3. `"Quick Start Fanfic"` (`mode="fanfic"`) -> `onStartFanfic(menu)`
  4. `"Quick Start Script"` (`mode="trance"`) -> `onStartTrance(menu)`

### 5. `CharacterFirstMessageDialog.tsx`

- Export `type CharacterFirstMessageConfirmation = { chatId: string; charId: string; charName: string; message: string; alternateGreetings: string[] }` and `CharacterFirstMessageDialog`.
- Props: `{ confirmation: CharacterFirstMessageConfirmation; onClose: () => void; onAddMessage: (confirmation: CharacterFirstMessageConfirmation) => void | Promise<void> }`.
- Fixed overlay (`z-[60]`, `max-md:pt-[env(safe-area-inset-top)]`).
- Header: `MessageCircle` icon + `"First Message"`.
- Body: `Add <strong>{confirmation.charName}</strong>'s first message to the chat?` and a preview box truncating `confirmation.message` at 300 chars with `"\u2026"`.
- Footer: `"Skip"` button (`onClose`) and `"Add Message"` button (`() => void onAddMessage(confirmation)`).

### 6. `CharacterListRow.tsx`

- Export `type CharacterListRowContextMenuRequest = { x: number; y: number; charId: string; charName: string }`, `type CharacterListRowAssigningGroup = { id: string; memberIds: string[] }`, and `CharacterListRow`.
- Props: `{ character: ParsedCharacterRow; hasActiveChat: boolean; isSelected: boolean; isBulkSelected: boolean; selectionMode: boolean; isAssigning: boolean; assigningGroup: CharacterListRowAssigningGroup | null; draggable: boolean; isDragging: boolean; onToggleSelection: (characterId: string) => void; onToggleGroupMember: (groupId: string, memberId: string, memberIds: string[]) => void; onOpenCharacterDetail: (characterId: string) => void; onOpenContextMenu: (request: CharacterListRowContextMenuRequest) => void; onToggleChatCharacter: (characterId: string) => void; onDuplicateCharacter: (character: ParsedCharacterRow) => void; onDeleteCharacter: (character: ParsedCharacterRow) => void; onToggleIncludedTag: (tag: string) => void; onCharacterDragStart: (event: DragEvent<HTMLDivElement>, characterId: string) => void; onCharacterDragEnd: () => void }`.
- Behavior:
  - Derives `charName = getText(character.parsed.name) || "Unnamed"`, `charTitle = getCharacterTitle({ name: charName, comment: character.comment })`, `charTags = getCharacterTags(character)`, `extensions` record (`nameColor`, `fav`, `avatarCrop`), `avatarUrl = characterAvatarUrl(character)`, `previewMetadata = getCharacterPreviewMetadata(character)`.
  - `activateRow`: if `selectionMode`, `onToggleSelection(character.id)`; else if `assigningGroup`, `onToggleGroupMember(assigningGroup.id, character.id, assigningGroup.memberIds)`; else `onOpenCharacterDetail(character.id)`.
  - Right-click `onContextMenu`: if `!selectionMode && !isAssigning`, prevent default and call `onOpenContextMenu({ x: event.clientX, y: event.clientY, charId: character.id, charName })`.
  - Uses `CatalogRowActions` + `catalogRowActionsRowProps(rowActions.length)` when `showActions = !isAssigning && !selectionMode`:
    - `"start"`: title `"Start a chat"`, label `Start a chat with ${charName}`, `hasPopup: "menu"`, opens context menu anchored at button's `getBoundingClientRect()` `{ x: rect.left, y: rect.bottom, charId: character.id, charName }`.
    - When `hasActiveChat`: `"chat"` action toggling chat assignment (`"Remove from chat"` / `"Add to chat"`).
    - `"duplicate"`: `"Duplicate"` -> `onDuplicateCharacter(character)`.
    - `"delete"`: `"Delete"` -> `onDeleteCharacter(character)`.
  - Renders selection checkbox button in `selectionMode` (with `aria-label={isBulkSelected ? "Deselect character" : "Select character"}` and `stopPropagation`).
  - Avatar (`h-10 w-10`) using `CharacterAvatarImage` (`thumbnailSize={128}`) or `User` fallback, with favorite `Star` badge, chat-selected `Check` badge, or folder-assigned violet `Check` badge.
  - Row action main content div has `role="button"`, `tabIndex={0}`, `data-row-action`, descriptive `aria-label`, handles `Enter`/`Space` (ignoring `event.repeat` and child targets).
  - Supports `charNameColor`: solid CSS color OR `linear-gradient(...)` text-clip gradient styling.
  - Shows optional `charTitle`, assignment helper text (`"In folder - click to remove"` / `"Click to move to folder"`) or `previewMetadata`, and up to 3 clickable tag pills (`stopPropagation` -> `onToggleIncludedTag(tag)`) plus `+{charTags.length - 3}` overflow pill when not assigning.

### 7. `CharactersListSection.tsx`

- Export `CharactersListSection`.
- Uses `useVirtualizer` from `@tanstack/react-virtual` (`estimateSize: () => 74`, `overscan: 10`, `useAnimationFrameWithResizeObserver: true`).
- Props: `{ characters: ParsedCharacterRow[]; filteredCount: number; search: string; isLoading: boolean; isFetching: boolean; isError: boolean; selectionMode: boolean; selectedCount: number; selectedCharacterIds: ReadonlySet<string>; chatCharacterIds: readonly string[]; hasActiveChat: boolean; isAssigning: boolean; assigningGroup: CharacterListRowAssigningGroup | null; canDragCharacters: boolean; draggedCharacterId: string | null; isRootDropTarget: boolean; onRetry: () => void; onToggleSelection: (characterId: string) => void; onToggleGroupMember: (groupId: string, memberId: string, memberIds: string[]) => void; onOpenCharacterDetail: (characterId: string) => void; onOpenContextMenu: (request: CharacterListRowContextMenuRequest) => void; onToggleChatCharacter: (characterId: string) => void; onDuplicateCharacter: (character: ParsedCharacterRow) => void; onDeleteCharacter: (character: ParsedCharacterRow) => void; onToggleIncludedTag: (tag: string) => void; onCharacterDragStart: (event: DragEvent<HTMLDivElement>, characterId: string) => void; onCharacterDragEnd: () => void; onCharacterRootDragOver: (event: DragEvent<HTMLDivElement>) => void; onCharacterDragLeave: (event: DragEvent<HTMLDivElement>) => void; onCharacterRootDrop: (event: DragEvent<HTMLDivElement>) => void }`.
- Renders:
  - Header: `Characters ({filteredCount})`, optional `· updating` (`isFetching && !isLoading`), optional `· {selectedCount} selected` (`selectionMode`).
  - Loading shimmer placeholders (3 items) when `isLoading`.
  - Error state (`"Characters could not be loaded."` + `"Retry"` button) when `!isLoading && isError`.
  - Empty state (`search ? "No matches found" : "No characters yet"`) when `!isLoading && !isError && filteredCount === 0`.
  - Scroll container with `ref={listScrollRef}`, `data-character-group-root`, drag-over/leave/drop handlers (`onCharacterRootDragOver`, `onCharacterDragLeave`, `onCharacterRootDrop`), `max-h-[min(52vh,34rem)] overflow-y-auto`, rendering virtualized `CharacterListRow` items with `ref={rowVirtualizer.measureElement}` and `data-index={virtualRow.index}`.
  - Footer hint `"Click to edit · Use ✓ to assign/remove from chat"` when `hasActiveChat && !isAssigning && !selectionMode`.

### 8. `CharacterGroupsSection.tsx`

- Export types:
  - `CharacterGroupMemberPreview = { name: string; comment?: string | null; avatarPath: string | null; avatarFilePath?: string | null; avatarFilename?: string | null; avatarCrop?: unknown; isFavorite: boolean }`
  - `CharacterGroupContextMenuRequest = { x: number; y: number; charId: string; charName: string }`
  - `CharacterGroupDropTarget = { kind: "group"; groupId: string } | { kind: "root" }`
- Export `CharacterGroupsSection`.
- Props: `{ groups: ParsedGroupRow[]; groupsExpanded: boolean; creatingGroup: boolean; newGroupName: string; expandedGroupId: string | null; editingGroupId: string | null; editGroupName: string; assigningToGroup: string | null; draggedCharacterId: string | null; characterDropTarget: CharacterGroupDropTarget | null; canDragCharacters: boolean; hasActiveChat: boolean; selectionMode: boolean; charMap: Map<string, CharacterGroupMemberPreview>; isStartingChat: boolean; pendingStartCharacterId: string | null; onToggleGroupsExpanded: () => void; onCreateGroupStart: () => void; onCreateGroup: () => void; onCancelCreateGroup: () => void; onNewGroupNameChange: (value: string) => void; onExpandedGroupChange: (groupId: string | null) => void; onEditingGroupChange: (groupId: string | null) => void; onEditGroupNameChange: (value: string) => void; onRenameGroup: (groupId: string) => void; onDeleteGroup: (groupId: string) => void; onAddGroupToChat: (memberIds: string[]) => void; onToggleAssigningToGroup: (groupId: string) => void; onToggleGroupMember: (groupId: string, memberId: string, memberIds: string[]) => void; onCharacterDragStart: (event: DragEvent<HTMLDivElement>, characterId: string, sourceGroupId: string | null) => void; onCharacterDragEnd: () => void; onCharacterDragOver: (event: DragEvent<HTMLDivElement>, target: CharacterGroupDropTarget) => void; onCharacterDragLeave: (event: DragEvent<HTMLDivElement>) => void; onCharacterDrop: (event: DragEvent<HTMLDivElement>, groupId: string | null) => void; onOpenCharacterDetail: (memberId: string) => void; onOpenContextMenu: (request: CharacterGroupContextMenuRequest) => void; onStartNewChat: (memberId: string, memberName: string) => void }`.
- Behavior:
  - Collapsible header `"Folders ({groups.length})"` + `"Create folder"` button.
  - Inline folder creation row when `creatingGroup` (autoFocus input `"Folder name..."`, Enter submits, Escape cancels, Check disabled when empty, X cancels).
  - Each folder card acts as drag target (`group.isSynthetic ? { kind: "root" } : { kind: "group", groupId: group.id }`, dropping passes `isSynthetic ? null : group.id`).
  - Clicking folder header toggles expansion (`onExpandedGroupChange(isExpanded ? null : group.id)`).
  - Inline rename input when `editingGroupId === group.id` (Enter calls `onRenameGroup(group.id)`, Escape calls `onEditingGroupChange(null)`, `stopPropagation` on click).
  - Action tray shown when `hasActiveChat || !isSynthetic`: Add all to chat (`hasActiveChat`), Move characters / Done moving (`!isSynthetic`), Rename folder (`!isSynthetic`), Delete folder (`!isSynthetic`).
  - When expanded, shows empty-folder hint if `memberIds.length === 0`, otherwise renders each member found in `charMap` with drag support (`sourceGroupId = isSynthetic ? null : group.id`), click -> `onOpenCharacterDetail`, right-click -> `onOpenContextMenu` (suppressed in `selectionMode || assigningToGroup`), `CharacterAvatarImage` (`thumbnailSize={128}`) + favorite star + title (`getCharacterTitle`), `"Start New Chat"` button (`aria-label={`Start New Chat with ${member.name}`}`, disabled when `isStartingChat || pendingStartCharacterId === memberId`), and `"Remove from folder"` button (`!isSynthetic`).
  - When `assigningToGroup` is non-null, renders an assignment banner naming the active folder with a close `X` button calling `onToggleAssigningToGroup(assigningToGroup)`.

### 9. `CharactersPanel.tsx`

- Export `CharactersPanel`.
- Orchestrates hooks: `useCharacterPanelSummaries(true, searchQuery.text)`, `useCharacterGroups()`, `useDeleteCharacter()`, `useDuplicateCharacter()`, `useDeleteGroup()`, `useCharactersPanelChatActions()`, `useCharactersPanelFilters(parsedCharacters, characters !== undefined && !searchQuery.text.trim())`, `useCharactersPanelGroups()`, `useCharactersPanelData(...)`, `useCharactersPanelSelection({ sortedCharacters, deleteCharacter })`, `useUIStore` (`openModal`, `openCharacterDetail`, `openCharacterLibrary`, `openBotBrowser`).
- Debounces `search` by 180ms (immediately resets to `""` when cleared), parses with `parseCharacterSearchQuery`.
- Drag-and-drop: MIME `"application/x-de-koi-character-id"` + `"text/plain"`, enabled (`canDragCharacters`) when at least one non-synthetic group exists, not in `selectionMode`, `assigningToGroup === null`, and `!groupMembershipPending`. Dropping on root only allowed when dragged from a non-null group (`source.kind === "group" && source.groupId !== null`). Calls `moveCharacterToGroup(groupId, characterId, parsedGroups)`.
- Duplicate calls `duplicateCharacter.mutate(character.id)` with `toast.success(\`Duplicated "${character.parsed?.name ?? "character"}"\`)`.
- Delete shows `showConfirmDialog` (`title: "Delete Character"`, destructive) before calling `deleteCharacter.mutate(character.id)`.
- Renders: `CatalogActionBar` (`tone="koi"`, create/import/maker/toggle selection mode — entering selection mode clears `assigningToGroup`), `CharactersFilterBar`, optional `CharactersSelectionToolbar`, `ExportFormatDialog` (`title="Export Characters"`, `showCardV3Options`, memory export option checkbox), `CharacterGroupsSection`, `CharactersListSection`, conditional `CharacterQuickStartContextMenu`, conditional `CharacterFirstMessageDialog`, and sticky footer strip with `"Browse online"` (`openBotBrowser`) and `"Full library"` (`openCharacterLibrary`).

### 10. `CharacterLibraryEmptyState.tsx`

- Export `CharacterLibraryEmptyState`.
- Props: `{ title: string; description?: string; tone?: "default" | "error"; action?: { label: string; onClick: () => void } }`.
- Renders centered empty/error card with optional `User` icon container (only when `tone !== "error"`), heading, optional description, and optional action button.

### 11. `CharacterLibraryToolbar.tsx`

- Export `CharacterLibraryToolbar`.
- Props: `{ filteredCount: number; totalCount: number; updating: boolean; search: string; onSearchChange: (value: string) => void; favoritesOnly: boolean; onToggleFavorites: () => void; sort: SortOption; onSortChange: (value: string) => void; onClose: () => void; onCreate: () => void; onImport: () => void; onOpenMaker: () => void }`.
- Sticky top bar (`sticky top-0 z-10`) with Back/Close button (`title="Close library"`), title `"Browse your characters"`, count `"{filteredCount} out of {totalCount} card(s)"` (+ `" · updating"` when `updating`), action buttons (`"New"`, `"Import"`, `"AI Maker"`), scoped search input, `"Favorites"` toggle pill, and `<select>` for sort (`name-asc`, `name-desc`, `newest`, `oldest`, `favorites`).

### 12. `CharacterLibraryCard.tsx`

- Export `CharacterLibraryCard`.
- Props: `{ character: ParsedCharacterRow; active: boolean; onSelect: (id: string) => void }`.
- Renders `<button type="button" onClick={() => onSelect(character.id)}>`.
- **Critical avatar contract (tested by `CharacterLibraryAvatarRendering.spec.tsx`):**
  - Renders `<CharacterAvatarImage src={avatarUrl} avatarFilePath={character.avatarFilePath} avatarFilename={character.avatarFilename} alt={characterName} crop={avatarCrop} thumbnailSize={256} upgradeToFullResolution={false} ... />` when `avatarUrl` exists, keeping cropped grid card avatars on thumbnail previews.
- Shows favorite badge, character name, optional `getCharacterTitle`, optional `getCharacterMeta`, truncated summary (`truncateText(getCharacterSummary(character), 180)`), and up to 2 tags + `+N` overflow badge.

### 13. `CharacterLibraryDetailCard.tsx`

- Export `CharacterLibraryDetailCard`.
- Props: `{ character: ParsedCharacterRow; onEdit: (id: string) => void; fullRecordLoading?: boolean; fullRecordError?: boolean; onRetryFullRecord?: () => void }`.
- Uses `useStartChatFromCharacter()`, `estimateCharacterCardTokens`, `formatEstimatedTokens`, `resolveCharacterPublicProfile`, `getCharacterMeta`, `getCharacterSections`, `getText`, `truncateText`, `getCharacterTitle`, `characterAvatarUrl`.
- **Critical avatar contract (tested by `CharacterLibraryAvatarRendering.spec.tsx`):**
  - Renders `<CharacterAvatarImage src={avatarUrl} avatarFilePath={character.avatarFilePath} avatarFilename={character.avatarFilename} alt={characterName || "Selected character"} crop={avatarCrop} thumbnailSize={avatarCrop ? 256 : undefined} />` (never passing `upgradeToFullResolution={true}`).
- Token estimate badge hidden while `fullRecordLoading || fullRecordError`.
- Public Profile card displays optional `nowListeningLine` (with `Music2` icon), `bio`, and up to 6 tags.
- Action buttons:
  - `"Start New Chat"` (shows `"Loading..."` when `fullRecordLoading`, disabled when `isStartingChat || fullRecordLoading || fullRecordError`) -> `startChatFromCharacter({ characterId: character.id, characterName, mode: "conversation" })`.
  - `"Edit Character"` -> `onEdit(character.id)`.
- Error retry button when `fullRecordError`: `"Character details could not be loaded. Retry"`.
- Renders `sections` below (`Opening Message` truncated to 420 chars; other sections to 620 chars).

### 14. `CharacterLibraryView.tsx`

- Export `CharacterLibraryView`.
- Uses `useUIStore` (`closeCharacterLibrary`, `openCharacterDetail`, `openModal`), `useCharacterLibrarySummaries(true, searchQuery.text)`, `useCharacter(selectedCharacterId)`, `useVirtualizer`, `ResizeObserver` via `useElementWidth` to compute `gridColumnCount(listWidth)`.
- Persists sort preference via `readSessionSort` / `writeSessionSort` (`isSortOption` guard).
- Debounces `search` 180ms, parses via `parseCharacterSearchQuery`, filters by `favoritesOnly`, `characterHasAnyExcludedTag`, and `characterMatchesScopedSearchTerms`, sorts by `name-asc`/`name-desc`/`newest`/`oldest`/`favorites`.
- Automatically keeps `selectedCharacterId` valid (falls back to `sortedCharacters[0]?.id ?? null`).
- Renders `CharacterLibraryToolbar`, virtualized grid of `CharacterLibraryCard` rows (re-measuring via `requestAnimationFrame` when selected character changes, with inline `<div className="col-span-full lg:hidden">` detail card under the active card on mobile/tablet), and desktop right-hand `<aside>` showing `CharacterLibraryDetailCard` or `"Select a card"` empty state.

### 15. `CreateCharacterModal.tsx`

- Export `CreateCharacterModal` (`{ open: boolean; onClose: () => void }`).
- Uses `Modal` (`title="Create Character"`, `width="max-w-sm"`), `AvatarImage`, `useCreateCharacter`, `useUploadAvatar`, `useUIStore(s => s.openCharacterDetail)`, `blankCharacterCreateInput`, `toUserMessage`, `toast`.
- Lets user optionally pick an avatar image (`FileReader.readAsDataURL`) and enter a required `Name *` (autoFocus; Enter triggers create).
- On create: calls `createCharacter.mutateAsync(blankCharacterCreateInput(trimmedName))`; if `charId && avatarDataUrl`, attempts `uploadAvatar.mutateAsync({ id: charId, avatar: avatarDataUrl })` in a non-fatal try/catch; closes modal, resets state, and calls `openCharacterDetail(charId)`. On create error, shows `toast.error(toUserMessage(error, { fallback: "Couldn't create character. Try again." }))`.

### 16. `CharacterImportOptionsPanel.tsx`

- Export `CharacterImportOptionsPanel`.
- Props: `{ importMode: CharacterImportMode; onImportModeChange: (mode: CharacterImportMode) => void; targetCharacterId: string; onTargetCharacterIdChange: (characterId: string) => void; characters: CharacterImportRow[]; tagImportMode: TagImportMode; onTagImportModeChange: (mode: TagImportMode) => void }`.
- Renders two radio groups:
  1. `"Import target"` (`name="characterImportMode"`): `"New copy"` (`"new"`) and `"Update existing"` (`"update"`). When `"update"`, displays `<select>` of `characters` labeled with `characterImportDisplayName(character)` and default empty option `"Choose character to update"`.
  2. `"Imported card tags"` (`name="tagImportMode"`): options from `TAG_IMPORT_OPTIONS`.

### 17. `CharacterImportLorebookPrompt.tsx`

- Export `CharacterImportLorebookPrompt`.
- Props: `{ files: File[]; previews: EmbeddedLorebookImportPreview[]; onChoose: (files: File[], importEmbeddedLorebook: boolean) => void }`.
- Shows `"Embedded lorebook found"`, lists each preview (`preview.name ?? preview.filename` and entry count singular/plural), and buttons `"No Import"` (`onChoose(files, false)`) and `"Import Lorebook"` (`onChoose(files, true)`).

### 18. `CharacterImportDropZone.tsx`

- Export `CharacterImportDropZone`.
- Props: `{ dragOver: boolean; onDrop: (event: DragEvent<HTMLDivElement>) => void; onDragEnter: (event: DragEvent<HTMLDivElement>) => void; onDragOver: (event: DragEvent<HTMLDivElement>) => void; onDragLeave: (event: DragEvent<HTMLDivElement>) => void; onClick: () => void }`.
- Accessible `role="button" tabIndex={0}` drop zone handling Enter/Space to call `onClick`, displaying format badges `.json`, `.png`, `.charx`, `.marinara`.

### 19. `CharacterImportStatusPanel.tsx`

- Export `CharacterImportStatusPanel`.
- Props: `{ status: "idle" | "loading" | "done"; results: ImportResultRow[] }`.
- Loading state shows spinner + `"Importing files..."`.
- Done state with non-empty results shows summary `"{succeeded} succeeded, {failed} failed"`, scrollable list of per-file status rows, and a `<CardLintReview key={...} {...result.lint} />` for each result that has `result.lint`.

### 20. `ImportCharacterModal.tsx`

- Export `ImportCharacterModal` (`{ open: boolean; onClose: () => void }`).
- Uses `useCharacterImportFlow(open)` and `useUIStore(s => s.openModal)`.
- Wraps `Modal` (`title="Import Character"`, calling `reset()` on close).
- Composes optional `CharacterImportLorebookPrompt`, `CharacterImportOptionsPanel`, `CharacterImportDropZone`, optional `dropError` banner, hidden multi-file `<input type="file" accept=".json,.png,.marinara,.charx" multiple />` (clears `e.target.value = ""` after calling `void handleFiles(...)`), `CharacterImportStatusPanel`, and footer with `"Check my cards"` button (`reset(); openModal("card-check")`) and `"Close"` button.

### 21. `CharacterCardUpdateModal.tsx`

- Export `CharacterCardUpdateModal` (`{ open: boolean; onClose: () => void }`).
- Uses `useAgentStore` (`pendingCardUpdates`, `dismissPendingCardUpdate`), `useCharacter(entry?.characterId ?? null)`, `useUpdateCharacter()`, `approveCardEvolutionReview`, `rejectCardEvolutionReview`, `toast`, `Modal` (`title="Review Character Card Updates"`, `width="max-w-2xl"`).
- **Exact tested behavior (`CharacterCardUpdateModal.spec.tsx`):**
  - Takes `entry = pending[0] ?? null`. Returns `null` if `!entry`.
  - Parses `character.data` whether it is a JSON string or already a plain object (`Record<string, unknown>`).
  - Field accessor handles `"backstory"` and `"appearance"` inside `data.extensions`, and all other `EditableCharacterCardField` keys at top-level `data[field]`.
  - `applicableUpdates`: filters `entry.updates` to those where current field value is a string, `u.oldText.length > 0`, and `current.includes(u.oldText)`.
  - `applyToCard(): Promise<number[]>`:
    - Iterates sequentially over `applicableUpdates` starting from `{ ...parsedData }`.
    - Before replacing, verifies the current field value in `nextData` is a string and still includes `u.oldText`. If not, throws `new Error(\`Two of these edits change the same ${u.field} text, so they can't all be applied. Reject them.\`)`BEFORE calling`updateCharacter.mutateAsync`.
    - Applies `base.replace(u.oldText, u.newText)` into `nextData`.
    - Bumps `nextData.character_version`: empty -> `"1.1"`; trailing digits incremented preserving zero-padding; non-numeric -> `${raw}.1`.
    - Calls `updateCharacter.mutateAsync({ id: entry.characterId, data: nextData, versionSource: "agent", versionReason: \`${entry.agentName} card update\` })`.
    - Returns the array of indices (positions in `entry.updates`) corresponding to `applicableUpdates`.
  - `handleApprove`: guards `!character || applicableUpdates.length === 0 || deciding`, calls `approveCardEvolutionReview(entry, applyToCard)`. If result is `"already-reviewed"`, toasts `\`${entry.characterName}'s card update was already reviewed.\``. Calls `advance()`(dismisses`entry.id`, clears error, calls `onClose()`only when`pending.length <= 1`). On error, sets `error`message and leaves the entry queued without calling`onClose`.
  - `closeAndAdvance` (used by both Modal `onClose` and `"Reject"` button): guards `deciding`, calls `rejectCardEvolutionReview(entry)`. If `"already-reviewed"`, toasts same message. Calls `advance()`. On error, sets `error` (fallback `"Failed to save the rejection."`) and keeps proposals queued.
  - Shows queue note `({pending.length - 1} more queued)` when `pending.length > 1`, stale-proposal indicator when `applicableUpdates.length === 0` and per-card `"stale"` badge, `"Before"` / `"After"` diff blocks (using `text-[0.625rem]` labels), error banner, `"Reject"` button, and `"Approve"` button (`Approve (${applicableUpdates.length})` when > 0, disabled when `deciding || applicableUpdates.length === 0`).

### 22. `CharacterMakerGeneratedPreview.tsx`

- Export `CharacterMakerGeneratedPreview`.
- Props: `{ generated: GeneratedCharacterData; confirmedName: string; onConfirmedNameChange: (name: string) => void; saving: boolean; onSave: () => void }`.
- Displays `"Character Generated!"` header, editable name input (`id="character-maker-confirmed-name"` with `sr-only` label `"Confirm character name"`), truncated description (200 chars), up to 5 tags, preview sections for `personality`, `backstory`, `appearance`, `first_mes`, and `"Save & Edit Character"` / `"Saving…"` submit button (disabled when `saving || !confirmedName.trim()`).

### 23. `CardLintReview.tsx`

- Export `CardLintReview` (`CardLintTarget` from `../lib/card-lint-target`).
- Uses `cardLintFieldLabel`, `fixCardLintFinding`, `lintCharacterCard`, `type CardLintFinding` from `../../../../engine/entities/character-card-lint`, `useUpdateCharacter`, `toUserMessage`.
- Computes `findings = useMemo(() => lintCharacterCard(data), [data])`.
- If `findings.length === 0`: returns `null` when `fixedCount === 0`, else renders `role="status"` confirmation `"{name}: all fixed. The card from before each fix is in the character's Versions."`.
- For each finding, displays title + field label, `why`, `"Fix it"` button (`aria-label={\`Fix it: ${finding.title} in ${cardLintFieldLabel(finding.field)}\`}`, disabled while any `busyId !== null`), and up to 3 `Now`/`After`edit previews (empty`after`renders`<em>(line removed)</em>`), plus overflow count `"…and N more line(s) like these"`.
- Clicking `"Fix it"` computes `patch = fixCardLintFinding(data, finding)`, calls `updateCharacter.mutateAsync({ id: characterId, data: patch, versionSource: "card check", versionReason: \`Before fixing: ${finding.title} (${cardLintFieldLabel(finding.field)})\` })`, merges `patch`into local`data`, increments `fixedCount`. On error, renders `role="alert"`message combining`toUserMessage(fixError, { fallback: "Couldn't save the fix." })`+`" The card is unchanged, so try the fix again."`.

### 24. `CardLintModal.tsx`

- Export `type CardLintModalProps = CardLintTarget & { open: boolean; onClose: () => void }` and `CardLintModal`.
- Wraps `Modal` (`title="Card check"`), renders `<CardLintReview {...target} />` and a `"Close"` button.

### 25. `CardCheckModal.tsx`

- Export `type CardCheckModalProps = { open: boolean; onClose: () => void; characterIds?: string[] }` and `CardCheckModal`.
- Uses `useQuery` (`queryKey: ["card-check", characterIds ?? "all"]`, `queryFn: () => runCardCheck(characterIds)`, `staleTime: Infinity`, `gcTime: 0`, `refetchOnWindowFocus: false`, `retry: false`) so fixing a card inside the modal never refetches and drops it from the list.
- Wraps `Modal` (`title="Card check"`):
  - Pending: `role="status"` spinner + `"Checking your cards…"`.
  - Error: `role="alert"` `"Couldn't check the cards: ..."`.
  - Clean (`result.flagged.length === 0`): `role="status"` `"No saved cards to check."` when `checked === 0`, else `"Checked N card(s). Nothing to fix."`.
  - Flagged: summary count + `<CardLintReview key={target.characterId} {...target} />` for each flagged card.
  - Footer `"Close"` button.
