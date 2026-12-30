# Runtime Tracker Sidebar, Cards, and Hooks — Clean-Room Specification

This document specifies the behavioral, UI, portal, z-index, and mobile (`390x844`) contracts for the 29 runtime tracker modules rebuilt under issue `#1580`.

## Scope (29 files)

### Hooks & Helpers (9 files)

1. `src/features/runtime/tracker/hooks/use-tracker-panel-model.ts`
2. `src/features/runtime/tracker/hooks/use-tracker-mutations.ts`
3. `src/features/runtime/tracker/hooks/use-featured-character-cards.ts`
4. `src/features/runtime/tracker/hooks/use-tracker-rerun.ts`
5. `src/features/runtime/tracker/components/tracker-metadata.helpers.ts`
6. `src/features/runtime/tracker/components/tracker-profile-colors.ts`
7. `src/features/runtime/tracker/components/tracker-profile-style-vars.ts`
8. `src/features/runtime/tracker/components/tracker-character-profile-style.ts`
9. `src/features/runtime/tracker/components/tracker-persona-profile-style.ts`

### Controls, Styles & Primitives (6 files)

10. `src/features/runtime/tracker/components/CharacterThoughtBubble.styles.ts`
11. `src/features/runtime/tracker/components/tracker-data-sidebar.controls.tsx`
12. `src/features/runtime/tracker/components/tracker-data-sidebar.stats.tsx`
13. `src/features/runtime/tracker/components/TrackerProfileNameplate.tsx`
14. `src/features/runtime/tracker/components/TrackerPortraitStage.tsx`
15. `src/features/runtime/tracker/components/CharacterThoughtBubbles.tsx`

### Cards, Sections & Panels (14 files)

16. `src/features/runtime/tracker/components/CharacterTrackerField.tsx`
17. `src/features/runtime/tracker/components/CharacterTrackerCard.tsx`
18. `src/features/runtime/tracker/components/FeaturedCharacterFields.tsx`
19. `src/features/runtime/tracker/components/FeaturedCharacterTrackerCard.tsx`
20. `src/features/runtime/tracker/components/CharacterTrackerPanel.tsx`
21. `src/features/runtime/tracker/components/PersonaTrackerPanel.tsx`
22. `src/features/runtime/tracker/components/quest-tracker/QuestObjectiveRow.tsx`
23. `src/features/runtime/tracker/components/quest-tracker/QuestRow.tsx`
24. `src/features/runtime/tracker/components/quest-tracker/QuestBoard.tsx`
25. `src/features/runtime/tracker/components/QuestTrackerPanel.tsx`
26. `src/features/runtime/tracker/components/CustomTrackerPanel.tsx`
27. `src/features/runtime/tracker/components/TrackerSidebarHeader.tsx`
28. `src/features/runtime/tracker/components/TrackerSectionList.tsx`
29. `src/features/runtime/tracker/components/TrackerDataSidebar.tsx`

## Cross-Cutting Contracts

### Portals, Z-Index, CSS Classes, and Mobile (`390x844`) Contract

- Existing CSS stylesheets under `src/features/runtime/tracker/styles/` (`profile-chrome.css`, `profile-fields.css`, `profile-stats.css`, `thought-bubble.css`, `quest-row.css`, `sidebar-header.css`) are already team-owned and MUST remain imported and matched by their exact class names.
- `ExternalThoughtBubble`: portals into `document.body` via `createPortal` with `data-component="ExternalThoughtBubble"`, `fixed z-[60] pointer-events-auto`, clamped within `6px` viewport margin, positioned outside the anchored card (`panelSide === "left"` -> `"right"`, else `"left"`), updating on `ResizeObserver`, `resize`, and capture `scroll`.
- `TrackerDataSidebar`: root `<section>` carries `data-component="TrackerDataSidebar"` and `data-tracker-size-profile={model.trackerPanelSizeProfile}` with `@container` for responsive container queries (`@min-[220px]`, `@min-[240px]`, `@min-[300px]`, `@min-[380px]`, `@min-[420px]`).
- No CSS font sizes below `0.5625rem`.
- Never import `useMutation` directly from `@tanstack/react-query` (use project hooks like `useUpdateChatMetadata`, `useUpdatePersona`).

---

## Module Specifications

### 1. `src/features/runtime/tracker/hooks/use-tracker-panel-model.ts`

- Exports `TrackerPanelModel` interface (extending `TrackerStateController`) and `useTrackerPanelModel()`.
- Reads `activeChatId` from `useChatStore`, UI prefs (`trackerPanelSide`, `trackerPanelCollapsedSections`, `trackerPanelSectionOrder`, `trackerPanelUseExpressionSprites`, `trackerPanelThoughtBubbleDisplay`, `trackerPanelDockedThoughtsAlwaysVisible`, `trackerPanelSizeProfile`, `trackerTemperatureUnit`, and setters) from `useUIStore`, and `useChat(activeChatId)`.
- Computes `enabledAgentTypes` via `enabledChatAgentIds(chatMeta, chat?.mode ?? chat?.chatMode ?? "roleplay")`.
- Filters `orderedTrackerSections` by `TRACKER_SECTION_AGENT_TYPES[section]` membership in `enabledAgentTypes`.
- Conditionally queries:
  - Last 20 chat messages via `storageApi.listChatMessages` (query key `[...chatKeys.messages(chatId ?? ""), "tracker-sprite-expressions", 20]`, applying `withoutPendingMessageDeletes` + `preserveRecentMessageContentEdit`) when `activeChatId && trackerPanelUseExpressionSprites && enabledAgentTypes.has("expression") && (personaEnabled || characterEnabled)`.
  - `useCharacterSummaries(!!activeChatId && characterTrackerEnabled)`.
  - `usePersonas(!!activeChatId && personaTrackerEnabled)`.
- Builds `characterSpriteLookup` (`{ knownIds, idByName, pictureById, profileColorsById }`): prioritizes chat's own `characterIds` for exact name & alias lookups before fallback characters; computes `characterAvatarUrl` and `getCharacterProfileColors(character.data)`.
- `resolveSpriteCharacterId(character)`: checks `knownIds`, `idByName` by raw id, `idByName` by name, else `isSpriteLookupCharacterId(rawId) ? rawId : null`.
- `spriteExpressions`: `getLatestSpriteExpressionsFromMessages(cachedMessages) ?? normalizeSpriteExpressionMap(chatMeta.spriteExpressions)`.
- `activePersona`: chat's `personaId` match, else `persona.isActive`, else `null`.
- Composes `useFeaturedCharacterCards({ activeChatId, chatMeta })` and `useTrackerStateController(activeChatId, "tracker-data-sidebar", orderedTrackerSections.length > 0)`.
- `showTrackerSections = !!activeChatId && !trackerState.isLoadingTrackerState && !!trackerState.gameState && hasFixedTrackerPanel`.

### 2. `src/features/runtime/tracker/hooks/use-tracker-mutations.ts`

- Exports `useTrackerMutations(options)`.
- Wraps `useTrackerCharacterAvatarActions` and provides `avatarFileInputRef`, `openAvatarUpload(index)`, `handleAvatarFileInputChange(event)`.
- Uses `getSnapshot()` and 3-way merge helpers from `../../world-state/index` so concurrent agent updates are preserved on edit/delete/add:
  - Characters: `updateCharacter(index, char)`, `removeCharacter(index)` (also calls `removeFeaturedCharacterCard(getCharacterFeatureKey(removed, index))`), `addCharacter()`.
  - Inventory: `updateInventoryItem(index, item)`, `removeInventoryItem(index)`, `addInventoryItem()`.
  - Quests (keyed by `questEntryId`): `updateQuest(questEntryId, quest)`, `removeQuest(questEntryId)`, `addQuest()`.
  - Persona stats: `addPersonaStat()`, `updatePersonaStats(stats)`, `savePersonaStatus(status)`.
  - Custom fields: `updateCustomFields(fields)`.

### 3. `src/features/runtime/tracker/hooks/use-featured-character-cards.ts`

- Exports `useFeaturedCharacterCards({ activeChatId, chatMeta })`.
- Stores optimistic `Set<string>` synced from `normalizeStringArray(chatMeta[TRACKER_FEATURED_CHARACTER_META_KEY])`.
- Ignores stale server snapshots while a matching `pendingPersistRef` (`{ chatId, signature }`) is in flight; serializes `updateChatMetadata.mutateAsync({ id: activeChatId, [TRACKER_FEATURED_CHARACTER_META_KEY]: values })` through a promise chain, showing `toast.error(toUserMessage(error, "featuredCardsSave"))` on failure while preserving optimistic local set.
- Returns `{ featuredCharacterCards, removeFeaturedCharacterCard, toggleFeaturedCharacterCard }`.

### 4. `src/features/runtime/tracker/hooks/use-tracker-rerun.ts`

- Exports `useTrackerRerun({ activeChatId, enabledAgentTypes, flushPatch, gameStateRefreshing })`.
- Computes `trackerRetryBusy = isAgentProcessing || (isStreamingGlobal && streamingChatId === activeChatId) || gameStateRefreshing`.
- `rerunTracker(agentType)`: guards active chat, not busy, `TRACKER_AGENT_TYPE_IDS.has(agentType)`, `enabledAgentTypes.has(agentType)`; awaits `flushPatch?.()`, calls `retryAgents(activeChatId, [agentType])`, shows `toast.error(toUserMessage(error, "trackerRerun"))` on error.

### 5. `src/features/runtime/tracker/components/tracker-metadata.helpers.ts`

- `parseMetadataRecord(raw)`: parses JSON string or returns object record, else `{}`.
- `normalizeLookupText(value)`: `(value ?? "").trim().toLowerCase()`.
- `normalizeSpriteExpressionMap(value)`: copies non-empty trimmed string values keyed by non-empty keys.
- `getLatestSpriteExpressionsFromMessages(messages)`: scans backward for last `"assistant"` message whose `extra.spriteExpressions` normalizes to non-empty map, else `null`.

### 6. `src/features/runtime/tracker/components/tracker-profile-colors.ts`

- Exports `TrackerProfileColors`, `TrackerProfilePalette = TrackerCardStylePalette`, `getTrackerProfilePalette(profileColors, fallbackAccent = DEFAULT_TRACKER_CARD_ACCENT)`.
- Delegates to `shared/lib/tracker-card-colors` helpers (`normalizeTrackerCardColorMode`, `getTrackerCardFinish`, `getTrackerCardPaintEnabled`, `getTrackerCardPaintOpacity`, `getTrackerCardPortraitStageBackground`, `getTrackerCardStylePalette`). When mode is `"default"` uses `null` colors; `"custom"` uses `trackerCardColors`; `"chat"` uses `profileColors` and `fallbackAccent`.

### 7. `src/features/runtime/tracker/components/tracker-profile-style-vars.ts`

- Exports `withTrackerProfileStyle(palette, background?)`: builds CSS variable map via `getTrackerCardStyleVars` + `getTrackerCardCssVariableStyle({ vars, prefix: "--tracker-profile" })`, adds `--tracker-profile-dialogue`, `--tracker-inline-foreground`, `--tracker-inline-muted`, `--tracker-inline-number`, `--tracker-inline-rule`, and overrides `--primary` when `palette.accent !== DEFAULT_TRACKER_CARD_ACCENT`.

### 8. `src/features/runtime/tracker/components/tracker-character-profile-style.ts`

- Exports `getCharacterProfileColors(rawData)` (extracts `dialogueColor`, `nameColor`, `boxColor`, `trackerCardColors` from `data?.extensions` or root `extensions`; returns `null` if none present or parse fails) and `getCharacterAmbienceStyle(character, profileColors?)` (computes strength-adjusted material gradient and passes to `withTrackerProfileStyle`).

### 9. `src/features/runtime/tracker/components/tracker-persona-profile-style.ts`

- Exports `getPersonaAmbienceStyle(persona, options?: { paintBackground?: boolean })` (deletes `background` and `backgroundBlendMode` when `paintBackground === false`) and `getPersonaInitial(persona)` (first grapheme uppercased, fallback `"P"`).

### 10. `src/features/runtime/tracker/components/CharacterThoughtBubble.styles.ts`

- Imports `../styles/thought-bubble.css` and exports the 18 exact CSS class constants (`TRACKER_PROFILE_THOUGHT_BUBBLE_*`, `TRACKER_FLOATING_THOUGHT_*`, `TRACKER_INLINE_THOUGHT_*`).

### 11. `src/features/runtime/tracker/components/tracker-data-sidebar.controls.tsx`

- Imports `../styles/profile-chrome.css` and exports:
  - 10 profile class constants (`TRACKER_PROFILE_CARD_FRAME_CLASS`, `TRACKER_PROFILE_CARD_SURFACE_CLASS`, `TRACKER_PROFILE_BODY_TONE_OVERLAY_CLASS`, `TRACKER_PROFILE_BODY_BOTTOM_RULE_CLASS`, `TRACKER_PROFILE_SURFACE_TEXTURE_CLASS`, `TRACKER_PROFILE_SURFACE_TOP_RULE_CLASS`, `TRACKER_PROFILE_FIELD_TILE_CLASS`, `TRACKER_PROFILE_MATERIAL_PANEL_CLASS`, `TRACKER_PROFILE_STATUS_STRIP_CLASS`, `TRACKER_PROFILE_EMPTY_SURFACE_CLASS`).
  - `FittedText`: measures natural vs available width via `ResizeObserver` (fallback `window.resize`) and applies `fontSize: calc(1em * scale)` clamped to `[minScale, 1]`.
  - `InlineEdit`: click-to-edit input (`Enter`/`onBlur` commits once via `committedRef`, `Escape` restores & cancels) supporting `fitPreview`, `scrollOnHover` (with overflow measurement on mouseenter/focus), `previewLineCount` (`2 | 3 | 4 | "full"`), `twoLinePreview`, `threeLinePreview`, `fullPreview`, `showEditHint`, `editHintMode`.
  - `InlineNumber`: auto-width numeric input (`getNumberValueWidth(value)`), updating via `getFiniteNumberInputValue(valueAsNumber, 0, { min })`.
  - `AddRowButton`, `SectionIconButton` (`tone?: "utility" | "feature"`, `pressed` -> `aria-pressed`), `InlineAddRow`, `SectionHeader` (optional collapsible button role, keyboard `Enter`/`Space`, badge, `action`, `addAction`), `TrackerReadabilityVeil`, `TrackerProfileDisplayWash`, `TrackerProfileEdgeHighlight`, `TrackerPortraitStageBackdrop`, `EmptySection`.

### 12. `src/features/runtime/tracker/components/tracker-data-sidebar.stats.tsx`

- Imports `../styles/profile-stats.css` and exports `StatList`.
- Renders `InlineAddRow("Add stat")` or `EmptySection("No stats tracked.")` when empty.
- Renders `StatBar` rows (`scaleX(percent / 100)` progress fill, editable name/value/max, optional delete button in `deleteMode`, `density`: `"normal" | "compact" | "tight"`, `visualTone`: `"plain" | "instrument"`, `wideColumns` responsive 2-col grid at `@min-[240px]`, optional `StatBarGhost` placeholder for odd counts in wide mode, and bottom `InlineAddRow` when `addMode`).

### 13. `src/features/runtime/tracker/components/TrackerProfileNameplate.tsx`

- Exports `TRACKER_PROFILE_NAMEPLATE_ICON_BUTTON_CLASS`, `TRACKER_PROFILE_NAMEPLATE_ICON_BUTTON_ACTIVE_CLASS`, `TRACKER_PROFILE_NAMEPLATE_HEADER_BUTTON_CLASS`, and `TrackerProfileNameplate`.
- Renders ornamental clasps, side control washes, `primaryControl` / `secondaryControls` slots (default opposite side via `getOppositeTrackerProfileSide`), and either centered `InlineEdit` (with `fitPreview`) or `FittedText`.

### 14. `src/features/runtime/tracker/components/TrackerPortraitStage.tsx`

- Exports `TrackerPortraitStageMediaKind = "expression" | "art"` and `TrackerPortraitStage`.
- Supports portrait drag repositioning (pointer capture, `objectPosition` + `transformOrigin` `${focusX}% ${visualFocusY}%`, expression overdrag `translate3d`, `scale(zoom)`), zoom in/out (`±TRACKER_PORTRAIT_ZOOM_STEP`) and reset buttons (`Zoom portrait out`, `Zoom portrait in`, `Reset portrait view`, sr-only `Portrait zoom N%`), empty avatar/initial placeholder with `EMPTY_AVATAR_STAGE_STYLE`, and upload button / hit target.

### 15. `src/features/runtime/tracker/components/CharacterThoughtBubbles.tsx`

- Exports `InlineThoughtBubble` (`data-component="InlineThoughtBubble"`, supports `variant="default" | "featured"`, `tailSide="left" | "right"`, `motionStyle` blur entrance, editable `InlineEdit` or static `<p>`) and `ExternalThoughtBubble` (`data-component="ExternalThoughtBubble"`, fixed `z-[60]` portal into `document.body`, adaptive width by text length `12 / 24 / 132 / 240`, tail dots and rounded cloud surface).

### 16–29. Cards, Sections, Panels, Header & Sidebar Shell

- `CharacterTrackerField.tsx`: exports `CompactCharacterFieldTone`, `COMPACT_CHARACTER_MOOD_EDIT_CLASS`, `COMPACT_CHARACTER_MOOD_STATIC_CLASS`, `CompactCharacterField` (returns `null` when `!onSave && !value`).
- `CharacterTrackerCard.tsx`: delegates to `FeaturedCharacterTrackerCard` when `featured` is true; otherwise renders compact card with `getCharacterAmbienceStyle`, `CompactCharacterNameplate`, feature toggle button (`title="Feature character card"`), `CharacterTrackerAvatar`, `CompactThoughtBubble`, `CompactCharacterField` rows (`Mood`, `Look`, `Outfit`), `StatList`, and editable custom fields.
- `FeaturedCharacterFields.tsx`: exports `FeaturedFieldList` (Mood/Look/Outfit tiles sized by `TrackerPanelSizeProfile`) and `FeaturedStatGrid` (wraps `StatList` with `visualTone="instrument"`).
- `FeaturedCharacterTrackerCard.tsx`: full featured card with `FeaturedCharacterNameplate`, `FeaturedCharacterPortrait` (with `onPortraitFocusChange`), docked `InlineThoughtBubble` OR floating `ExternalThoughtBubble` (outside-click, focusout, and `Escape` dismissal), `FeaturedFieldList`, `FeaturedStatGrid`, custom fields, and `deleteMode` remove button.
- `CharacterTrackerPanel.tsx`: `SectionHeader("Present Characters")`, splits featured vs compact cards, responsive 1/2/3-col grid (`@min-[220px]:grid-cols-2`, `@min-[420px]:grid-cols-3`, ghost card when `expanded` + 1 compact card).
- `PersonaTrackerPanel.tsx`: exports `PersonaInventoryPanel` — `SectionHeader("Persona")`, `TrackerProfileNameplate`, `PersonaPortraitStage` with `180ms` debounced + unmount-flushed `useUpdatePersona` portrait focus persistence (preserving preview base config via `TRACKER_CARD_COLOR_PREVIEW_BASE_FIELD`), `StatList` (or inline inventory shelf when no persona stats exist), `InlineEdit` status strip, and responsive `PersonaInventoryRow` grid.
- `quest-tracker/QuestObjectiveRow.tsx`: checkbox toggle (`Mark objective complete/incomplete`), editable/static objective text, `deleteMode` remove button.
- `quest-tracker/QuestRow.tsx`: quest complete toggle (`Mark quest complete/incomplete`), title, `${completed}/${total}` or `done`/`open` badge, `scaleX` progress bar, objective connector + `QuestObjectiveRow` list, `addMode` add-objective button.
- `quest-tracker/QuestBoard.tsx`: `SectionHeader("Quest Board")` with `${completedQuests}/${quests.length}` badge, empty text `"Quest board empty."`, responsive 2-col grid at `@min-[380px]`.
- `QuestTrackerPanel.tsx`: wraps `QuestBoard` with `TrackerReadabilityVeil` and subtle dot backdrop.
- `CustomTrackerPanel.tsx`: `SectionHeader("Custom Stats")`, empty `"No custom fields tracked."`, 2-col layout at `@min-[300px]` when `sizeProfile !== "compact"` and `>= 4` short fields, editable name/value rows and `deleteMode` remove button.
- `TrackerSidebarHeader.tsx`: close button (`Close tracker panel`), add-mode toggle (mutually exclusive with delete-mode), delete-mode toggle, size profile cycler (`compact` -> `standard` -> `expanded`), and left/right dock side switch (`role="switch"`, `aria-checked={trackerPanelSide === "right"}`). Reverses control placement when docked on `"left"`.
- `TrackerSectionList.tsx`: connects `useTrackerRerun` + `useTrackerMutations`, renders hidden avatar `<input type="file" accept="image/*" />`, and maps `orderedTrackerSections` (`world`, `persona`, `characters`, `quests`, `custom`) to their panels with per-section rerun actions and character auto-avatar toggle.
- `TrackerDataSidebar.tsx`: top-level `<section data-component="TrackerDataSidebar" data-tracker-size-profile={...}>` composing `TrackerSidebarHeader`, `TrackerSectionList`, `TrackerSkeleton`, and empty states (`"Select a chat to view tracker data."`, `"No tracker data yet."`, `"No enabled tracker panels."`).
