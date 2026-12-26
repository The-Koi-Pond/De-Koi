# Chat Roleplay Surface: Behavior Spec

Status: draft 2026-12-26. Part of the code provenance plan (`docs/code-provenance-plan.md`, tracked in #1580).

This spec describes the Roleplay chat surface (`ChatRoleplaySurface`, `RoleplayBackgroundLayer`, `ContinuityDirectorReviewEntryPoint`, and `type RoleplaySceneControls`) previously implemented in `src/features/modes/roleplay/components/ChatRoleplaySurface.tsx`. It is the only input the builder uses. It describes behavior, layout, lazy mounts, contracts, neighbor reuse, and edge cases — never copy code from the old file.

## Rules for the builder

Build strictly from this spec and the team-owned neighbors below. Do **not** open, search, or inspect the git history of:

- `src/features/modes/roleplay/components/ChatRoleplaySurface.tsx`

Do **not** read anything under `D:\dev\Marinara-Engine`. Work exclusively inside the worktree.

Place the rebuilt module into focused files under `src/features/modes/roleplay/components/roleplay-surface/` (for example: `index.ts`, `ChatRoleplaySurface.tsx`, `RoleplayBackgroundLayer.tsx`, `RoleplayToolbarControls.tsx`, `RoleplayMobileSheets.tsx`, `RoleplayTranscript.tsx`, `RoleplayInputChrome.tsx`, `roleplay-surface-types.ts`).

Update:

- `src/features/modes/roleplay/index.ts` to re-export from `./components/roleplay-surface`
- `src/features/modes/roleplay/components/RoleplayModeRoute.tsx` to import `ChatRoleplaySurface` and `type RoleplaySceneControls` from `./roleplay-surface`
- `src/features/modes/roleplay/components/ChatRoleplaySurface.spec.tsx` to import `ContinuityDirectorReviewEntryPoint` and `RoleplayBackgroundLayer` from `./roleplay-surface`
- `src/features/catalog/chat-presets/workflow-profile-entrypoints.spec.ts` line 56 to read `src/features/modes/roleplay/components/roleplay-surface/ChatRoleplaySurface.tsx`

Verify `node scripts/code-provenance.mjs --fast src/features/modes/roleplay/components/roleplay-surface` reports **0 not-owned lines**.

## Scope

Lines not yet team-owned at `8f5187e282` (`--fast`):

| File                                                             | Not owned | Of lines |
| ---------------------------------------------------------------- | --------: | -------: |
| `src/features/modes/roleplay/components/ChatRoleplaySurface.tsx` |     1,168 |    1,674 |

## Neighbors (team-owned; import and reuse, do not reimplement)

- Sibling roleplay components & hooks:
  - `src/features/modes/roleplay/components/CyoaChoices` (`CyoaChoices`)
  - `src/features/modes/roleplay/components/ContinuityDirectorReviewBadge` (`ContinuityDirectorReviewBadge`, `continuityDirectorReviewLabel`)
  - `src/features/modes/roleplay/components/RoleplaySceneSoundBar` (`RoleplaySceneSoundBar`)
  - `src/features/modes/roleplay/components/RoleplayCoachCard` (`RoleplayCoachButton`, `RoleplayCoachCard`)
  - `src/features/modes/roleplay/components/RoleplayFleshOutButton` (`RoleplayFleshOutButton`)
  - `src/features/modes/roleplay/hooks/use-roleplay-coach` (`useRoleplayCoach`)
  - `src/features/modes/roleplay/hooks/use-roleplay-flesh-out` (`useRoleplayFleshOut`)
  - `src/features/modes/roleplay/encounter/components/EncounterLauncher` (`EncounterLauncher`, `LazyEncounterHost`)
  - Lazy-loaded sibling components: `./RoleplayHUD` (`RoleplayHUD`), `./ChatRoleplayPanels` (`AuthorNotesPanel`), `./RoleplayContinuityDirectorModal` (`RoleplayContinuityDirectorModal`), `./RoleplayCampaignPanel` (`RoleplayCampaignPanel`), `./RoleplayWorldTickModal` (`RoleplayWorldTickModal`), `./RoleplayWorldTickOfferBar` (`RoleplayWorldTickOfferBar`)
- Shared chat-ui & scene-ui:
  - `src/features/modes/shared/chat-ui/index` (`buildSaveMomentSummaryDraft`, `ChatMessage`, `ChatInput`, `ChatBranchSelector`, type `ChatBranchSelectorHandle`, `ChatCommonOverlays`, `MakeFromThisButton`, `MakeFromThisDialog`, `useJumpToMessage`, `getTranscriptRenderWindow`, `readTranscriptScrollMetrics`, `TRANSCRIPT_RENDER_WINDOW_STEP`, `transcriptScrollTopAfterBottomInsetGrowth`, type `SaveMomentSource`, type `SaveMomentSummaryDraft`, lazy `EchoChamberPanel`, lazy `SummaryPopover`)
  - `src/features/modes/shared/chat-ui/types` (`CharacterMap`, `ExpressionAvatarResolver`, `MessageSelectionToggle`, `MessageWithSwipes`, `PeekPromptData`, `PeekPromptOptions`, `PersonaInfo`, `RegenerateOptions`)
  - `src/features/modes/shared/scene-ui/ConcludedSceneCard` (`ConcludedSceneCard`)
  - `src/features/modes/shared/scene-ui/EndSceneBar` (`EndSceneBar`)
  - `src/features/modes/shared/scene-ui/SceneInProgressCard` (`SceneInProgressCard`)
- Runtime, catalog & shared utilities:
  - `src/features/runtime/world-state/index` (`useTrackerStateStore`)
  - `src/features/runtime/visuals/index` (`ActiveWorldInfoButton`, lazy `WeatherEffects`, lazy `SpriteOverlay`)
  - `src/features/runtime/visuals/sprite-display-modes` (type `SpriteDisplayMode`)
  - `src/features/catalog/characters/index` (`CharacterPublicProfilePopover`, `resolveCharacterPublicProfile`, type `CharacterPublicProfilePopoverAnchor`)
  - `src/engine/contracts/types/chat` (type `SpritePlacement`, type `SpriteSide`)
  - `src/engine/generation/runtime-records` (type `JsonRecord`)
  - `src/engine/modes/roleplay/continuity-director/continuity-director-state` (`countProposedContinuityDirectorBeats`)
  - `src/engine/modes/roleplay/world-tick/world-tick-state` (`readWorldTickOffer`)
  - `src/engine/modes/roleplay/coach/coach-prompt` (`readCoachBrief`)
  - `src/shared/components/mobile-shell-actions` (`SHELL_ACCENT_STYLES`, `TOOLS_PANELS`, `useTopBarActions`)
  - `src/shared/lib/chat-display` (`getConnectedChatDisplayName`)
  - `src/shared/api/local-file-api` (`resolveManagedLocalAssetUrl`)
  - `src/shared/stores/ui.store` (`useUIStore`)
  - `src/shared/stores/chat.store` (`useChatStore`)
  - `src/shared/hooks/use-is-mobile` (`useIsMobile`)
  - `src/shared/lib/utils` (`cn`)
  - `react-dom` (`createPortal`), `lucide-react` icons

## Public Contract

Export from `src/features/modes/roleplay/components/roleplay-surface/index.ts`:

- `ChatRoleplaySurface`
- `RoleplayBackgroundLayer`
- `ContinuityDirectorReviewEntryPoint`
- `type RoleplaySceneControls`

Do not export unused symbols (keep `WorldTickEntryPoint` internal so `knip` stays clean).

### `RoleplaySceneControls`

- `onBackToOrigin?: () => void`
- `onConclude: () => Promise<unknown>`
- `onDiscard: () => Promise<unknown>`
- `onConvert: () => Promise<unknown>`
- `onReopen: () => Promise<unknown>`
- `isForking: boolean`

### `RoleplaySurfaceProps` (for `ChatRoleplaySurface`)

Matches every prop passed by `RoleplayModeRoute.tsx`: `activeChatId`, `chat`, `allChats`, `chatMeta`, `chatMode`, `isRoleplay`, `centerCompact`, `chatBackground`, `weatherEffects`, `agentsUiEnabled`, `expressionAgentEnabled`, `expressionAvatarsEnabled`, `expressionAvatarResolver`, `encountersEnabled`, `encounterShown`, `spritePosition`, `spriteCharacterIds`, `spriteDisplayModes`, `spriteExpressions`, `spritePlacements`, `spriteScale`, `spriteOpacity`, `spriteArrangeMode`, `enabledAgentTypes`, `chatCharIds`, `allCharacters`, `characterMap`, `characterNames`, `personaInfo`, `messages`, `msgPayload`, `isLoading`, `hasNextPage`, `isFetchingNextPage`, `isStreaming`, `regenerateMessageId`, `shouldAnimateMessages`, `summaryContextSize`, `totalMessageCount`, `lastAssistantMessageId`, `settingsOpen`, `settingsDestination`, `filesOpen`, `galleryOpen`, `wizardOpen`, `peekPromptData`, `deleteDialogMessageId`, `deleteDialogCanDeleteSwipe`, `deleteDialogActiveSwipeIndex`, `deleteDialogSwipeCount`, `multiSelectMode`, `selectedMessageIds`, `groupChatMode`, `scrollRef`, `messagesEndRef`, `onLoadMore`, `onDelete`, `onRegenerate`, `onEdit`, `onSetActiveSwipe`, `onToggleConversationStart`, `onToggleHiddenFromAI`, `onPeekPrompt`, `onBranch`, `onCloneSceneFromHere`, `isCloneSceneFromHereDisabled`, `onToggleSelectMessage`, `onSummaryContextSizeChange`, `onRerunTrackers`, `onRerunSingleTracker`, `onRetryFailedAgents`, `onRetryAgent`, `onOpenEncounterSetup`, `sceneControls`, `activeOriginScene`, `onGoToScene`, `onOpenSettings`, `onOpenFiles`, `onOpenGallery`, `onCloseSettings`, `onCloseFiles`, `onCloseGallery`, `onIllustrate`, `onWizardFinish`, `onWizardCancel`, `onResumeSetup`, `onClosePeekPrompt`, `onResetSpritePlacements`, `onSpriteSideChange`, `onToggleSpriteArrange`, `onExpressionChange`, `onSpritePlacementChange`, `onDeleteConfirm`, `onDeleteSwipe`, `onDeleteMore`, `onCloseDeleteDialog`, `onBulkDelete`, `onCancelMultiSelect`, `onUnselectAllMessages`, `onSelectAllAboveSelection`, `onSelectAllBelowSelection`, `isGrouped`.

## Exported Helper Components

### 1. `RoleplayBackgroundLayer`

- Props: `{ activeChatId: string; chatBackground: string | null; blurPx?: number }`.
- Renders a crossfade background component keyed by `activeChatId` (`key={activeChatId}`) so switching chats immediately drops the previous chat's background instead of lingering across chats.
- Crossfade implementation:
  - Two stacked `.mari-background` absolute full-bleed layers (`z-0`, `pointer-events-none`, `bg-cover bg-center bg-no-repeat transition-opacity duration-700 ease-in-out`) alternating between slot `a` and slot `b`.
  - Resolves `url` asynchronously via `resolveManagedLocalAssetUrl(url)` (cancels on unmount/change; resets to `null` before resolving).
  - Applies safe blur clamping (`0..24` px): when `> 0`, sets `filter: blur(${safeBlurPx}px)` and `transform: scale(${1 + safeBlurPx / 120})`.

### 2. `ContinuityDirectorReviewEntryPoint`

- Props: `{ count: number; onOpen: () => void; variant: "desktop" | "mobile" }`.
- Title: `"Continuity Director"`.
- Accessible label: when `count > 0`, `"Continuity Director, " + continuityDirectorReviewLabel(count)`; else `"Continuity Director"`.
- `desktop`: renders `RpToolbarButton` with `<Sparkles size="0.875rem" />`, `title`, `ariaLabel`, and `badge={<ContinuityDirectorReviewBadge count={count} compact decorative />}`.
- `mobile`: full-width menu row `<button type="button" aria-label={ariaLabel}>` with teal-to-emerald icon badge (`Sparkles`), `"Continuity Director"` label, and `<ContinuityDirectorReviewBadge count={count} decorative />`.

## Internal Toolbar & Surface Controls

1. **`WorldTickEntryPoint`:** `"Let time pass"` with `<Hourglass>` icon (`desktop` toolbar button or `mobile` lime-to-green menu row).
2. **`CampaignChip`:** Shown when `chatMeta.roleplayCampaign` is an object; title is `plan.title.trim()` or `"Campaign"`; pill button with `ScrollText` icon opening `RoleplayCampaignPanel`.
3. **`ToolbarMenu`:**
   - Desktop (`!centerCompact`): renders children inline (`flex items-center gap-1.5 max-md:hidden`).
   - Compact desktop (`centerCompact`): shows `"More options"` trigger button (`MoreHorizontal`) opening a fixed-positioned vertical popover portaled to `document.body` anchored below/right of the trigger.
   - Mobile (`variant="fab"` / `mobilePortal`): controlled by `useUIStore.mobileChatToolsOpen`, rendering a bottom sheet portaled to `document.body`.
4. **`SummaryButton`:** Toggle button (`title="Chat Summary"`, `aria-label="Chat Summary"`) opening lazy `<SummaryPopover>` with `chatId`, `summary`, `contextSize`, `totalMessageCount`, `onContextSizeChange`, `onClose`.
5. **`AuthorNotesButton`:** Toggle button (`title="Author's Notes"`, `aria-label="Author's Notes"`, highlighted when `chatMeta.authorNotes` is non-empty) opening lazy `<AuthorNotesPanel>` in a desktop popover (closes on outside `mousedown` or `Escape`) or a mobile portal modal backdrop (closes on backdrop click or `Escape`).

## Main Surface Layout & Behavior (`ChatRoleplaySurface`)

### Root & Visual Layers

- Outer wrapper: `data-component="ChatArea.Roleplay"`, `flex h-full min-h-0 flex-1 basis-0 overflow-clip`.
- Inner stage: `.rpg-chat-area.mari-chat-area.mari-card-css`, `data-chat-mode="roleplay"`, `relative isolate flex h-full min-h-0 flex-1 basis-0 flex-col overflow-clip min-w-0`.
- Background stack:
  1. `<RoleplayBackgroundLayer activeChatId={activeChatId} chatBackground={chatBackground} blurPx={chatBackgroundBlur} />`
  2. `.rpg-overlay` and `.rpg-vignette` pointer-events-none overlays (`z-0`).
  3. Weather effects (`weatherEffects && addonsReady`): lazy `<WeatherEffects>` connected to `useTrackerStateStore` for `activeChatId`.
  4. Sprite overlay (`showSpriteOverlay && addonsReady`, where `overlaySpriteDisplayModes` filters out `"expressions"` when `expressionAvatarsEnabled` is true, and `showSpriteOverlay = expressionAgentEnabled && spriteCharacterIds.length > 0 && overlaySpriteDisplayModes.length > 0`): lazy `<SpriteOverlay>`.
- Deferred addons (`addonsReady`): resets to `false` on `activeChatId` change (also resets `transcriptWindowStart`, `pendingLoadMoreRevealRef`, `toolsSheetOpen`, `moreMenuOpen`) and sets `true` after 180 ms timer.

### Top Chrome & HUD (`topChromeRef`)

- Positioned `pointer-events-none absolute inset-x-0 top-0 z-40`.
- Desktop row (`data-tracker-panel-anchor="roleplay-hud"`, hidden when `centerCompact` or `< md`, padded with `--tracker-panel-hud-clear-left/right`):
  - Left: when `chat && agentsUiEnabled && addonsReady`, lazy `<RoleplayHUD layout="top" ... />`.
  - Right (`ml-auto`): `CampaignChip` (when `chat && campaignName`), `MakeFromThisButton` (when `chat`), `ChatBranchSelector` (`variant="roleplay"`), and `ToolbarMenu` (`mobilePortal={false}`) containing:
    - `ContinuityDirectorReviewEntryPoint` (`chat`)
    - `WorldTickEntryPoint` (`chat && !isConcludedScene`)
    - `SummaryButton`
    - `ActiveWorldInfoButton`
    - `AuthorNotesButton`
    - `Manage Chat Files` (`onOpenFiles`)
    - `Gallery` (`onOpenGallery`)
    - Connected chat switch (`chat?.connectedChatId` -> `useChatStore.getState().setActiveChatId(...)`)
    - `Chat Settings` (`onOpenSettings`)
- Compact / mobile HUD row (`data-tracker-panel-anchor={centerCompact ? "roleplay-hud" : undefined}`, shown when `centerCompact` or `< md`): renders `<RoleplayHUD mobileCompact ... />` when `chat && agentsUiEnabled && addonsReady`.
- Encounter host: when `encounterShown`, renders `<LazyEncounterHost chatId={activeChatId} />`.

### Mobile Top Bar Integration (`useTopBarActions`)

- Registers three right-slot buttons via `setRightSlot` whenever `chat` is present (clears on unmount or `!chat`):
  1. `"Make from this"` (`Sparkles`) -> opens `MakeFromThisDialog`.
  2. `"More options"` (`MoreVertical`, `ref={moreMenuBtnRef}`) -> toggles `moreMenuOpen` top sheet.
  3. `"Tools"` (`LayoutGrid`) -> toggles `toolsSheetOpen` top sheet.
- `toolsSheetOpen`: mobile-only top sheet listing `TOOLS_PANELS` (2-column grid); closes on backdrop click or `Escape`; clicking a panel closes sheet + sidebar + details and calls `openRightPanel(panel)`.
- `moreMenuOpen`: portaled mobile-only top sheet (`Chat Options`) with Campaign (if present), Make a fic/trance/more, Branches (when `chat?.groupId`, delegating to `branchSelectorRef.current?.toggle()`), Connected Chat (when `chat?.connectedChatId`), Continuity Director, Let time pass (when `!isConcludedScene`), Summary, World Info, Author Notes, Gallery, Chat Files, divider, and Chat Settings. Closes on outside `mousedown` (ignoring `moreMenuBtnRef`, `moreMenuRef`, and `[data-chat-branch-popover]`), backdrop `pointerDown`, or `Escape`.

### Transcript Scroller, Windowing & Chrome Height Tracking

- Measures `topChromeRef` and `inputChromeRef` via `ResizeObserver` (`chromeHeights: { top, bottom }`).
- Applies top chrome fade mask (`linear-gradient(to bottom, transparent ${top}px, black ${top + 10}px)`) and dynamic `paddingTop`/`paddingBottom`/`scrollPaddingTop`/`scrollPaddingBottom` to the `data-chat-scroll` container.
- Preserves bottom scroll pin when bottom chrome grows (e.g. coach card opening) using `transcriptScrollTopAfterBottomInsetGrowth(readTranscriptScrollMetrics(el), growth)`.
- Transcript windowing:
  - Uses `getTranscriptRenderWindow(messages, { startIndex: transcriptWindowStart })` and `useJumpToMessage(...)`.
  - Resets `transcriptWindowStart` to `null` when a new tail message arrives or streaming starts.
  - Reveals prepended older slice (`setTranscriptWindowStart(0)`) after `isFetchingNextPage` finishes with more messages.
  - `"Older Messages"` / `"Load More"` button at top when `hasNextPage || transcriptWindow.hiddenBeforeCount > 0`.
  - Loading spinner when `isLoading`.
  - `RoleplayStartHint` when `!isLoading && !isStreaming && totalMessageCount === 0`, listing active character names (joined with `, ` and `&`, or `"your characters"` when empty).
  - Filters out messages where `extra.hiddenFromUser === true`.
  - When `isConcludedScene` (`chatMeta.sceneStatus === "concluded"`), disables destructive/mutating message actions (`onDelete`, `onRegenerate`, `onEdit`, `onSetActiveSwipe`, `onToggleConversationStart`, `onToggleHiddenFromAI`, `onBranch`, `onCloneSceneFromHere`, `multiSelectMode`).
  - Renders `<RegeneratingMessageContent>` (reads `streamBuffer`/`thinkingBuffer` from `useChatStore` and strips `attachments: null`) when `isStreaming && regenerateMessageId === msg.id`, else `<ChatMessage>`.
  - After messages: `<CyoaChoices>` (`!isConcludedScene && !isStreaming`), `<SceneInProgressCard>` (`activeOriginScene && onGoToScene`), `"Newer Messages"` button (`transcriptWindow.hiddenAfterCount > 0`), `<StreamingIndicator>` (`isStreaming && !regenerateMessageId`), and `<div ref={messagesEndRef} />`.

### Bottom Input Chrome (`inputChromeRef`)

- Positioned `pointer-events-none absolute inset-x-0 bottom-0 z-30 min-w-0` with tracker foreground avoidance padding.
- Stack inside (top to bottom):
  1. `<RoleplaySceneSoundBar />`
  2. Lazy `<RoleplayWorldTickOfferBar>` (`chat && worldTickOffer && !worldTickOpen`)
  3. `<EncounterLauncher onStart={onOpenEncounterSetup} />` (`encountersEnabled && !isConcludedScene`)
  4. `<EndSceneBar>` (`sceneControls && chatMeta.sceneStatus === "active"`)
  5. `<ConcludedSceneCard>` (`sceneControls && isConcludedScene`)
  6. `<ChatInput>` (`!isConcludedScene`), passing active characters, `groupResponseOrder` (when `activeChatCharIds.length > 1 && groupChatMode === "individual"`), `onExpressionChange`, `onPeekPrompt`, and for `isRoleplay`: `renderAboveInput` (`<RoleplayCoachCard>`) and `renderInputAction` (`<RoleplayFleshOutButton>` + `<RoleplayCoachButton>`).

### Popovers, Overlays & Modals

- Lazy `<EchoChamberPanel hiddenOnMobile={hideEchoChamberOnMobile} />` (`addonsReady`).
- `<CharacterPublicProfilePopover>` when a character name is clicked in a message (`onOpenCharacterProfile`), with `"Open full profile"` calling `openCharacterDetail`.
- `<ChatCommonOverlays>` passing `settingsDestination={settingsDestination}`, concluded-scene guards on delete/multi-select, `summaryDraft` from `handleSaveMomentSummary`, and `onOpenContinuityDirector` (closes settings drawer and opens Continuity Director modal).
- `<MakeFromThisDialog>` (`chat`).
- Lazy `<RoleplayContinuityDirectorModal>` (`chat`).
- Lazy `<RoleplayCampaignPanel>` (`chat && campaignOpen`).
- Lazy `<RoleplayWorldTickModal>` (`chat && worldTickOpen`, passing `latestMessageId` and `replyInProgress={isStreaming}`).

## Intentional Improvements Over Old Code

- Split the 2,072-line monolith into focused files under `src/features/modes/roleplay/components/roleplay-surface/`.
- Add explicit `type="button"` on all non-submit buttons (`AuthorNotesButton`, Older/Newer Messages buttons).
- Keep `WorldTickEntryPoint` internal rather than exporting an unused symbol.
