# Shared Chat-UI Components & Settings Subsections Clean-Room Specification (`#1580`)

This specification defines the behavioral, UI, portal/z-index, accessibility, and responsive contracts for the 24 remaining legacy UI components under `src/features/modes/shared/chat-ui/components/`.

## Scope (24 files)

### Group A — Chat Overlays, Drawers, Switchers & Message Actions (14 files)

1. `src/features/modes/shared/chat-ui/components/QuickPersonaSwitcher.tsx`
2. `src/features/modes/shared/chat-ui/components/QuickConnectionSwitcher.tsx`
3. `src/features/modes/shared/chat-ui/components/ChatBranchSelector.tsx`
4. `src/features/modes/shared/chat-ui/components/ChatFilesDrawer.tsx`
5. `src/features/modes/shared/chat-ui/components/ChatGallery.tsx`
6. `src/features/modes/shared/chat-ui/components/ChatGalleryDrawer.tsx`
7. `src/features/modes/shared/chat-ui/components/ChatCommonOverlays.tsx`
8. `src/features/modes/shared/chat-ui/components/EchoChamberPanel.tsx`
9. `src/features/modes/shared/chat-ui/components/SlashCommandFeedback.tsx`
10. `src/features/modes/shared/chat-ui/components/CreatorNotesCssInjector.tsx`
11. `src/features/modes/shared/chat-ui/components/GenerationReplayDetailsModal.tsx`
12. `src/features/modes/shared/chat-ui/components/SwipeJumpControl.tsx`
13. `src/features/modes/shared/chat-ui/components/QuickReplyMenu.tsx`
14. `src/features/modes/shared/chat-ui/components/SaveMomentAction.tsx`

### Group B — Chat Settings Subsections, Schedule Editor & Memory Console (10 files)

15. `src/features/modes/shared/chat-ui/components/settings/ChatSettingsSections.tsx`
16. `src/features/modes/shared/chat-ui/components/settings/ChatPresetBar.tsx`
17. `src/features/modes/shared/chat-ui/components/settings/ChatBasicSettingsSections.tsx`
18. `src/features/modes/shared/chat-ui/components/settings/AdvancedParametersSection.tsx`
19. `src/features/modes/shared/chat-ui/components/settings/ModePromptSettingsSections.tsx`
20. `src/features/modes/shared/chat-ui/components/settings/ConversationNotesSection.tsx`
21. `src/features/modes/shared/chat-ui/components/settings/ScopedRegexControls.tsx`
22. `src/features/modes/shared/chat-ui/components/settings/SpriteDisplayControls.tsx`
23. `src/features/modes/shared/chat-ui/components/settings/ScheduleEditor.tsx`
24. `src/features/modes/shared/chat-ui/components/settings/MemoryRecallMemoriesModal.tsx`

## Global Constraints

- Never import `useMutation` directly from `@tanstack/react-query`.
- Never use font sizes below `0.5625rem` (use `text-[0.6875rem]` instead of `text-[11px]`).
- Keep `ChatCommonOverlays.tsx` lazily importing `ChatSettingsDrawer`, `SummariesEditorModal`, `ChatFilesDrawer`, `ChatGalleryDrawer`, and `ChatSetupWizard` via `React.lazy` inside `LazyOverlayBoundary` + `Suspense`.
- Strict `knip` hygiene: export only the exact public API specified below.
- Must pass all existing specs in `src/features/modes/shared/chat-ui/components/`.

## Portals, Z-Index, and Mobile (`390x844`) Contract

- `ChatFilesDrawer` & `ChatGalleryDrawer`: `absolute inset-0 z-40` backdrop + `absolute right-0 top-0 z-50 h-full w-80 max-md:w-full max-md:pt-[env(safe-area-inset-top)]` drawer; register `useEscapeOverlay(() => { ...; return true; }, open)` so Escape closes only the drawer. On mobile, branch action buttons in `ChatFilesDrawer` use `max-md:opacity-100`.
- `ChatGallery`: lightbox and delete confirm overlay use `fixed inset-0 z-[100] max-md:pt-[env(safe-area-inset-top)]`.
- `ChatBranchSelector`: popover renders via `createPortal(..., document.body)` with `data-chat-branch-popover`, `fixed z-[9999]`, clamped `left` within `[12, innerWidth - width - 12]`.
- `QuickPersonaSwitcher` & `QuickConnectionSwitcher`: floating `fixed z-[9999]` menu positioned above the input box (`anchorTop - menuHeight - 4`), clamped inside viewport.
- `EchoChamberPanel`: `absolute z-[60]`, hides corner picker on mobile (`useIsMobile()` + `hidden md:inline-flex`), positions below visible `.rpg-hud` inside `.rpg-chat-area` on mobile (`top: hudBottom + 8, left: 16, right: 16`), respects `hiddenOnMobile`.
- `QuickReplyMenu`: floating menu `absolute bottom-full left-1/2 z-[60] mb-2 -translate-x-1/2`, supports single-action direct button mode and keyboard navigation (`Arrow*`, `Home`, `End`, `Escape`).
- `ChatCommonOverlays`: delete dialog and `LazyOverlayLoadError` use `fixed inset-0 z-50`; `MultiSelectBar` uses `fixed bottom-6 left-1/2 z-50 -translate-x-1/2`.
- `GenerationReplayDetailsModal` & `MemoryRecallMemoriesModal`: wrap `Modal`.

---

## Detailed File Specifications

### 1. `QuickPersonaSwitcher.tsx`

- Export `QuickPersonaSwitcher({ className }: { className?: string })`.
- Uses `useChatStore(s => s.activeChatId)`, `useChat`, `usePersona`, `usePersonaSummaries(open)`, `usePersonaGroups(open)`, `useUpdateChat`, `PersonaAvatarImage`.
- Returns `null` when `!activeChatId`.
- Trigger button shows active persona avatar/initial or `UserRound`, `aria-label={activePersona ? \`Persona: ${activePersona.name}\` : "Choose persona"}`.
- Menu lists `"None"` (`handleSwitch(null)`), collapsible persona groups (`groups` sorted by name, showing member count and first member avatar, toggling expansion via `expandedGroups`), and ungrouped personas sorted alphabetically. Closes on outside `mousedown` or selection.

### 2. `QuickConnectionSwitcher.tsx`

- Export `QuickConnectionSwitcher({ className }: { className?: string })`.
- Uses `useConnections(open)`, `useChat`, `useUpdateChat`, `useUpdateConnection`, `filterLanguageGenerationConnections`, `isSyntheticConnection`, `boolish`.
- Returns `null` when `!activeChatId`.
- Header includes `"Connections"` and `Dices` random-pool toggle (`connectionId: isRandom ? null : "random"`).
- When `isRandom`, filters out synthetic connections and clicking a row toggles `useForRandom` via `updateConnection.mutate`; otherwise switches `chat.connectionId` and closes menu.

### 3. `ChatBranchSelector.tsx`

- Export `interface ChatBranchSelectorHandle { open: () => void; toggle: () => void; close: () => void }` and `ChatBranchSelector = forwardRef<ChatBranchSelectorHandle, ChatBranchSelectorProps>(...)`.
- Returns `null` if `!groupId` or `(!isLoading && branches.length <= 1)`.
- Sorts branches with `activeChatId` first, then newest `updatedAt`.
- Supports `variant: "conversation" | "roleplay"` and `compact` mode (compact stops click propagation).
- Portal popover (`data-chat-branch-popover`) closes on outside `mousedown`, `Escape`, `resize`, or outside `scroll`. Clicking a branch calls `setActiveChatId(branch.id)` and closes.

### 4. `ChatFilesDrawer.tsx`

- Export `ChatFilesDrawer({ chat, open, onClose }: { chat: Chat; open: boolean; onClose: () => void })`.
- Registers `useEscapeOverlay` (blocks close while `deleteChatGroup.isPending`).
- Export Chat section: `"JSONL"` and `"Text"` buttons calling `useExportChat().mutate`.
- `MakeFromChatSection`: renders `MakeFromThisOptions` when `FANFIC_SOURCE_MODES.has(chat.mode)`.
- Import Chat section: hidden `.jsonl` file input calling `importApi.stChatIntoGroup`, invalidating `chatKeys.list()`, `chatKeys.detail(chat.id)`, `chatKeys.group(newGroupId)`, refetching group chats, and switching to `data.chatId`.
- When `!groupId`, shows empty-group explanation; when `groupId` exists, lists branch files with Active badge, Rename (`showPromptDialog` -> `updateMetadata.mutateAsync({ id, branchName })`), Delete (`confirmChatDeletion(1)` -> `deleteChat.mutateAsync`, switching active chat to another branch if deleting active), and `"Delete Entire Group"` (`confirmChatDeletion(chatFiles.length)` -> `deleteChatGroup.mutate`).

### 5. `ChatGallery.tsx`

- Export `ChatGallery({ chat, onIllustrate }: { chat: Chat; onIllustrate?: (source?: SaveMomentSource) => void | Promise<void> })`.
- Uses `useGalleryImages(chat)`, `useUploadGalleryImage(chat.id)`, `useDeleteGalleryImage(chat.id)`, `useRegenerateGalleryImage(chat)`, `useGalleryStore`, `ImageUploadDropzone`, `ImagePromptPanel`.
- Optional `"Illustrate"` button (`aria-label="Illustrate chat gallery"`, uses `runIllustration(chat.id, () => onIllustrate())`, displays status/error notice).
- Upload via `ImageUploadDropzone` with partial-failure `toast.warning` via `describeGalleryUploadFailures`.
- 2-column grid of thumbnails opening Lightbox (`z-[100]`), overlay buttons for Pin (`pinImage`), conditional Regenerate (`img.prompt?.trim()`), and Delete (inline confirm modal `z-[100]`). Lightbox includes Pin, Regenerate, Download (`<a download>`), Close, and `ImagePromptPanel`.

### 6. `ChatGalleryDrawer.tsx`

- Export `ChatGalleryDrawer({ chat, open, onClose, onIllustrate })`.
- Registers `useEscapeOverlay(() => { onClose(); return true; }, open)`. Returns `null` when `!open`. Renders backdrop + right drawer with `"Gallery"` header and `<ChatGallery />`.

### 7. `ChatCommonOverlays.tsx`

- Export `ChatCommonOverlays`.
- Lazily loads `ChatSettingsDrawer`, `SummariesEditorModal`, `ChatFilesDrawer`, `ChatGalleryDrawer`, `ChatSetupWizard` wrapped in `LazyOverlayBoundary` (logging via `recordClientDiagnostic` and showing `LazyOverlayLoadError` `role="alertdialog"` with `"Close"` and `"Reload De-Koi"`) + `<Suspense fallback={null}>`.
- Renders `ChatSetupResumeCard` when `chat && !wizardOpen && onResumeSetup`, `PinnedImageOverlay`, conditional `PeekPromptModal`, `DeleteConfirmationDialog` (with conditional `"Delete only this swipe (N/M)"`, `"Delete this message"`, `"Delete more"`, `"Cancel"`), and `MultiSelectBar` (`"{selectedCount} selected"`, `"Delete selected"`, `"Cancel"`, `"Select all messages above"`, `"Unselect all"`, `"Select all messages below"`).

### 8. `EchoChamberPanel.tsx`

- Export `EchoChamberPanel({ hiddenOnMobile = false }: { hiddenOnMobile?: boolean })`.
- Checks `enabledChatAgentIds(meta, mode).includes("echo-chamber")`. Auto-opens once unless dismissed for chat.
- Loads persisted `echo_message` runs via `agentApi.listRunsForChat` once per `activeChatId` (`echoLoadedChatId`), normalizes via `normalizeEchoMessages`, and staggers new messages every 30s (`MESSAGE_INTERVAL_MS = 30_000`) beyond `baseline`, auto-scrolling `scrollRef`.
- Deterministic name color hash across 12 Tailwind colors.
- Clear button calls `agentApi.clearEchoMessages(activeChatId)`; desktop `CornerPicker` toggles `echoChamberSide` among 4 corners; Close sets `setEchoChamberOpen(false, activeChatId)`.

### 9. `SlashCommandFeedback.tsx`

- Export `SlashCommandFeedback({ feedback, onDismiss, className })`.
- Extracts first non-empty line (stripping trailing `:`) as header title (fallback `"Slash command"`), dismiss button `aria-label="Dismiss"`.
- Formats body lines: blank spacer, `"Tip:"` amber callout, heading lines ending with `:` (not starting with `/` or `{{`), command/macro lines starting with `/` or `{{` split on `\s(?:\u2014|-)\s` into `<code>` + detail, and regular text paragraphs.

### 10. `CreatorNotesCssInjector.tsx`

- Export `CreatorNotesCssInjector({ characterIds, allCharacters, mode, chatMode })`.
- Extracts `<style>` CSS from active characters' `creator_notes` via `extractCreatorNotesCss`, filters via `filterCssByMode(rawCss, chatMode)`, scopes via `scopeChatCss(css, scope)` (`".mari-card-css"` for `"chat"`, `".mari-card-css [data-card-css=\"${charId}\"]"` for `"exclusive"`), wraps in `@layer card-css { ... }`, and injects into `<style id="marinara-card-css">` in `document.head` (clearing on empty/disabled/unmount). Returns `null`.

### 11. `GenerationReplayDetailsModal.tsx`

- Export `hasGenerationReplayDetails(value: unknown): value is GenerationReplay` and `GenerationReplayDetailsModal({ open, replay, onClose })`.
- Strips guide wrapper instruction via `stripGenerationGuideInstruction` for `"narrator" | "guide" | "amend"`.
- Maps source labels: `narrator -> "/guided"`, `guide -> "Guided regenerate"`, `amend -> "/amend"`, `fanfic_chapter -> "Fanfic chapter"`, `fanfic_revise -> "Fanfic rewrite"`, default `"Stored guidance"`.
- Wraps `Modal` (`title="Stored guidance"`, `width="max-w-xl"`), shows copyable `/guided ...` or `/amend ...` blocks via `copyToClipboard` + toast, or `/impersonate` section with current guidance, optional prompt template, and preset/connection/agents-blocked metadata rows.

### 12. `SwipeJumpControl.tsx`

- Export `SwipeJumpControl({ activeSwipeIndex, swipeCount, onSetActiveSwipe, onCreateNextSwipe, className, buttonClassName, inputClassName, iconSize = "0.75rem" })`.
- Returns `null` when `swipeCount <= 1`.
- Renders Previous button, numeric text input (`1..swipeCount`, immediate jump on valid in-range integer, snaps back on blur, stops propagation on click/keydown, selects on focus), `/{swipeCount}`, `aria-live="polite"` status `"Swipe {activeSwipeIndex + 1} of {swipeCount}"`, and Next / `"Generate next swipe"` button (calling `onCreateNextSwipe` on last swipe when provided).

### 13. `QuickReplyMenu.tsx`

- Export `interface QuickReplyAction` and `QuickReplyMenu({ actions, disabled = false })`.
- If `actions.length === 1`, renders a single direct icon button.
- Otherwise renders `"Quick replies"` trigger (`aria-haspopup="menu"`, `aria-expanded={open}`) opening a vertical menu (`visibleActions = actions.slice().reverse()`) with full keyboard navigation (`ArrowDown`/`ArrowRight`, `ArrowUp`/`ArrowLeft`, `Home`, `End`, `Escape` returning focus to trigger) and outside `pointerdown` close.

### 14. `SaveMomentAction.tsx`

- Export `IllustrateMomentAction` (triggers `useGalleryStore.runIllustration(source.chatId, () => onIllustrateMoment(source))`, stops propagation, disables while illustrating) and `SaveMomentAction` (`"Remember this..."` trigger opening dropdown menu built via `buildSaveMomentMenuItems`, handling `"chat-summary"`, `"lore-draft"` via `openModal("save-moment-lore-draft", { source: { ...source } })`, `"clone-scene"`, and custom `destinations`).

### 15. `settings/ChatSettingsSections.tsx`

- Export `ChatSettingsSectionHeader`, `ChatSettingsSection`, `AgentCategorySection`, `PickerDropdown`, `SpriteRangeSlider`.
- `ChatSettingsSectionHeader` renders collapsible toggle button (`aria-expanded={expanded}`, `min-h-11`, count badge, rotating chevron) and optional `HelpTooltip` (`side="left"`).
- `ChatSettingsSection` manages local `open` state around `ChatSettingsSectionHeader` with optional `id` (`scroll-mt-3`).
- `AgentCategorySection` manages collapsible category card with description and optional count badge.
- `PickerDropdown` renders searchable dropdown closing on outside `mousedown`, with autoFocus search input, clear/close `X`, scrollable body, and optional `footer`.
- `SpriteRangeSlider` renders labeled `<input type="range">` with `{value}{suffix}` pill.

### 16. `settings/ChatPresetBar.tsx`

- Export `ChatPresetBar`.
- Renders hidden JSON file input, preset `<select>` (or inline rename `<input>` committing on Enter/blur and cancelling on Escape), Default Star toggle (`aria-pressed`), `HelpTooltip` (mode-specific copy for conversation vs roleplay), and action row: `Save`, `Rename`, `Save as`, divider, `Import`, `Export`, `Delete` (disabling Save/Rename/Delete when `selectedChatPresetIsDefault`). Labels default presets `"Default"`.

### 17. `settings/ChatBasicSettingsSections.tsx`

- Export `ChatBasicSettingsSections`.
- Renders `ChatSettingsSection` blocks for: `"Connection"` (with `"🎲 Random"` option + random hint), `"Prompt Preset"` (`id="chat-settings-prompt-preset"`, hidden if `isConversation || sceneSystemPrompt`, with optional edit-variables button and amber lorebook-marker warning), `"Vision / Image Input Connection"` (no random option, shows model and `(vision-capable)` suffix), and `"Chat Name"` (inline edit mode on click, Enter/Check saves).

### 18. `settings/AdvancedParametersSection.tsx`

- Export `AdvancedParametersSection`.
- Resolves recommended profile (`resolveRecommendedGenerationProfile`), inherited layers (`inheritedGenerationParameterLayers`), non-editable param retention (`EDITABLE_GENERATION_PARAMETER_KEYS`), `GenerationParametersFields` with `serviceTierOptionsForProvider` and `reasoningEffortSentAs`.
- Shows loading placeholder if `inheritedGenerationParametersPending`.
- Mode toggle (`"Recommended"` / `"Clear Chat Overrides"` vs `"Custom"`), profile rationale banner (noting skipped recommendation or inherited custom params), `"Save as Connection Default"` button for non-synthetic stored connections (`useSaveConnectionDefaults`), and reset button.

### 19. `settings/ModePromptSettingsSections.tsx`

- Export `ModePromptSettingsSections`.
- Uses `ExpandedTextarea` and `buildModePromptMetadataPatch`.
- When `isRoleplayMode`: `"Narrator Style"` section (`maxLength={2000}`, expand button, character counter, `"Clear"` button, `ExpandedTextarea`).
- When `sceneSystemPrompt`: `"Scene Instructions"` section (textarea, expand button, `ExpandedTextarea`).

### 20. `settings/ConversationNotesSection.tsx`

- Export `ConversationNotesSection({ chatId }: { chatId: string })`.
- Uses `useChatNotes(chatId)`, `useDeleteChatNote(chatId)`, `useClearChatNotes(chatId)`, `showConfirmDialog`, `formatMemoryDate`.
- Renders `"Conversation Notes"` section with note count + char total, clear-all button, loading/error/empty states (mentioning `<note>...</note>`), and note list with per-note delete confirmation.

### 21. `settings/ScopedRegexControls.tsx`

- Export `ScopedRegexModeSelector`, `ScopedRegexCharacterGroups`, `CardCssModeSelector`.
- `ScopedRegexModeSelector`: 3-way `"disabled" | "exclusive" | "chat"` selector with mode explanation.
- `ScopedRegexCharacterGroups`: groups `RegexScriptRow[]` by `regexScriptTargetCharacterIds`, shows empty notice if none, otherwise per-character cards with clickable toggle rows.
- `CardCssModeSelector`: 3-way `"disabled" | "exclusive" | "chat"` segmented control (`"Disabled"`, `"Exclusive"`, `"Chat"`).

### 22. `settings/SpriteDisplayControls.tsx`

- Export `SpriteDisplayModeToggle` (2-button `"Expressions"` / `"Full-body"` toggle preventing disabling the last active mode) and `SpriteToggleButton` (`"Enabled"` / `"Enable"` per-character toggle).

### 23. `settings/ScheduleEditor.tsx`

- Export `SelfiePromptControls` (local drafts for selfie prompt template, positive tags, negative prompt; commits on blur if changed, empty template -> `null`) and `ScheduleEditor` (renders `"Character Routines"` cards with social energy & availability badge when `characterRoutines` exist, and collapsible `"Legacy schedule details"` `<details>` wrapping `LegacyScheduleEditor` with availability overview, per-day badges, and `"Advanced time blocks"` editor for inactivity/delay thresholds and add/edit/remove `ScheduleBlock`s).

### 24. `settings/MemoryRecallMemoriesModal.tsx`

- Export `formatMemoryDate`, `type MemoryStatusFilter`, `type MemoryTypeFilter`, `type MemoryScopeFilter`, `type DisplayMemory`, `inheritedMemoryScopeNotice`, `displayLocalMemory`, `displayInheritedMemory`, `memoryStatus`, `memoryType`, `memoryScope`, `filterMemories`, and `MemoryRecallMemoriesModal`.
- Wraps `Modal` (`title="Memory Console"`, `width="max-w-6xl"`) + `<MemoryMaintenanceRecovery />`.
- Combines local chat memories (`useChatMemories`) and read-only inherited character memories (`useInheritedCharacterMemories`), showing scope notice when inherited > 0.
- Header toolbar: count / estimated tokens / embedding summary (`N semantic / M lexical / K inactive`), Export local memories, Import memories (`.json,.marinara`), Maintenance dropdown (`"Repair from chat history"` with confirmation dialog), Clear local memories (with confirmation), and `"New memory"` composer toggle.
- Includes `MemoryCaptureLogPanel`.
- Master-detail layout (`role="listbox"` / `role="option"`): search input + Scope/Type/Status selects on left; selected memory detail panel on right with status/type/embedding badges, Pin/Delete/Restore (or `"Open character memories"` for read-only inherited memories), provenance `<dl>` rows, `KnowledgeEdgeEditor` (for canonical memories) or local-row notice, editable `Memory Text` textarea + Save (active local only), and Correction box (`"Mark wrong"` / `"Correct"`).

## Integration Alignment (Merge with `main`)

- `src/features/modes/shared/chat-ui/components/settings/MemoryRecallMemoriesModal.tsx`: `useRepairChatMemories()` returns `RepairChatMemoriesResult` (`{ refresh: unknown; migrate: unknown; rebuild: unknown }`, not `{ rebuilt, reused }`). After `await repairMemories.mutateAsync()`, display a clean success toast (e.g. `"Repaired chat memories from history."`) without accessing `.rebuilt` or `.reused`.
