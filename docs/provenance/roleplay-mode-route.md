# RoleplayModeRoute Behavior Specification

## Provenance Scope

- **Legacy source:** `src/features/modes/roleplay/components/RoleplayModeRoute.tsx` (270 not-yet-team-owned lines at `a6421bca89`).
- **Target replacement:** Focused modules under `src/features/modes/roleplay/components/roleplay-mode-route/`, exporting only `RoleplayModeRoute` from `src/features/modes/roleplay/components/roleplay-mode-route/index.ts`.
- **Callers and tests to update:**
  - `src/features/modes/roleplay/index.ts` (re-export `./components/roleplay-mode-route` instead of `./components/RoleplayModeRoute`).
  - `src/features/modes/roleplay/components/RoleplayModeRoute.spec.ts` (import `expressionAvatarOwnerKeysForRoleplay` from `./roleplay-mode-route/expression-avatars`).
  - `src/features/catalog/chat-presets/workflow-profile-entrypoints.spec.ts` (update source-text read path to `src/features/modes/roleplay/components/roleplay-mode-route/RoleplayModeRoute.tsx`; keep the JSX prop `settingsDestination={overlays.pendingDiscoverySection}`).

## Public Contract

- `RoleplayModeRoute({ activeChatId, fallbackChatMode = "roleplay" }: { activeChatId: string; fallbackChatMode?: "roleplay" })`.
- Must import `src/styles/globals/06-chat-mode-themes.css` as a side-effect stylesheet import.
- Helper `expressionAvatarOwnerKeysForRoleplay({ chatCharIds, personaId, spriteOverlayOwnerKeys })`:
  - Combines `chatCharIds`, optional `makeSpriteOwnerKey("persona", personaId)` when `personaId` is truthy, and `spriteOverlayOwnerKeys`.
  - Normalizes each string entry using `getSpriteOwnerId` and `getSpriteOwnerKind`: persona keys normalize to `makeSpriteOwnerKey("persona", ownerId)` and character keys normalize to `ownerId`.
  - Drops empty/invalid owner IDs and deduplicates while preserving order.

## Team-Owned Neighbors to Reuse

- Agent types: `BUILT_IN_AGENT_IDS`, `enabledChatAgentIds` from `src/engine/contracts/types/agent`.
- Music events & context: `dispatchMusicPlaybackEvent`, `handleMusicAiPickRequest`, `MUSIC_AI_PICK_REQUEST_EVENT` from `src/shared/lib/music-playback-events`; `buildRoleplayMusicContext`, `shouldDispatchRoleplayMusicContext` from `src/features/modes/roleplay/lib/music-dj-roleplay-context`.
- Stores: `useChatStore` from `src/shared/stores/chat.store`, `useRoleplayEncounterStore` from `src/shared/stores/roleplay-encounter.store`, `useUIStore` from `src/shared/stores/ui.store`.
- Sprites & visuals: `useQueries` from `@tanstack/react-query`, `spriteApi` from `src/shared/api/image-generation-api`, `spriteKeys` and `SpriteInfo` from `src/features/catalog/sprites/index`, `getSpriteOwnerId`/`getSpriteOwnerKind`/`makeSpriteOwnerKey` from `src/features/runtime/visuals/sprite-owner-keys`, `getSpriteExpressionForCharacter`/`getSpriteExpressionForOwnerKey`/`normalizeSpriteExpressionMap` from `src/features/runtime/visuals/sprite-expression-lookup`.
- Shared chat UI (`src/features/modes/shared/chat-ui/index`): `CreatorNotesCssInjector`, `NewChatConnectionGate`, `ExpressionAvatarResolver`, `MessageWithSwipes`, `isAbandonedChatDraft`, `useChatMetadataSync`, `useChatOverlays`, `useChatSurfaceData`, `useChatTimelineActions`, `useChatTranscriptShortcuts`, `useChatTtsAutoplay`, `useNewChatDraft`, `useSpriteMetadataState`.
- Roleplay hooks & components: `useRoleplayEncounter`, `useAgentInjectionReview`, `useRoleplaySceneBackgrounds`, `useRoleplaySceneSound`, `useRoleplayTranscriptScroll`, `useRoleplayScene`, `AgentInjectionReviewModal`, `ChatRoleplaySurface`, `RoleplaySceneControls`.
- Scene UI: `activeSceneOfOrigin` from `src/features/modes/shared/scene-ui/SceneInProgressCard`.

## Route Data, Continuity, and Lifecycle

1. **Surface data and metadata sync:**
   - Call `useChatOverlays(activeChatId)`, `useChatSurfaceData({ activeChatId, messagePageSize: messagesPerPage, fallbackChatMode, personaFallback: "active-persona" })`, and `useChatMetadataSync({ chat, chatMeta, messages, messagePageCount: pageCount })`.
   - Derive `enabledAgentTypes` as a `Set<string>` of trimmed non-empty IDs from `enabledChatAgentIds(data.chatMeta, fallbackChatMode)`.
   - Derive `agentsUiEnabled = enabledAgentTypes.size > 0`, `expressionAgentEnabled = enabledAgentTypes.has("expression")`, `encountersEnabled = enabledAgentTypes.has(BUILT_IN_AGENT_IDS.COMBAT)`.
   - Call `useChatTimelineActions({ activeChatId, messages: data.messages, messageIdByOrderIndex: data.messageIdByOrderIndex, enabledAgentTypes, refreshWorldStateOnTimelineChange: agentsUiEnabled })`.
2. **Cached message continuity:**
   - Keep a ref holding the last non-undefined `{ chatId, messages }` snapshot. If `data.messages` is temporarily `undefined` for the same `activeChatId`, render the cached messages and pass `isLoading={data.isLoading && !isRenderingCachedMessages}`.
3. **Initial message animation:**
   - Track a per-chat ref `hasAnimatedRef` reset to `false` when `activeChatId` changes; pass `shouldAnimateMessages = !hasAnimatedRef.current` and flip it to `true` once `renderMessages?.length` is non-zero.
4. **Summary context size:**
   - Default `summaryContextSize` to `(data.chatMeta.summaryContextSize as number) ?? 50`. Changing it mutates `{ id: data.chat.id, summaryContextSize: size }` via `updateMeta`.

## Shortcuts, Audio, Backgrounds, and Music DJ

- `encounterShown` is `useRoleplayEncounterStore((s) => s.encounter?.chatId === activeChatId)`.
- `shortcutsBlocked` is true when any of `overlays.settingsOpen`, `overlays.filesOpen`, `overlays.galleryOpen`, `overlays.wizardOpen`, `overlays.spriteArrangeMode`, `timeline.multiSelectMode`, `Boolean(timeline.deleteDialogMessageId)`, `Boolean(timeline.peekPromptData)`, or `encounterShown` is true.
- Wire `useRoleplayTranscriptScroll`, `useChatTranscriptShortcuts`, `useChatTtsAutoplay` (`mode: "roleplay"`), `useRoleplaySceneSound` (`sceneText` from `chatMeta.sceneDescription`), and `useRoleplaySceneBackgrounds` (`enabled: data.chatMode === "roleplay"`).
- **Music DJ context dispatch:** Collect character profiles for `data.chatCharIds` from `data.characterMap`, compute `musicDjContext` via `buildRoleplayMusicContext`, and dispatch `{ type: "context", query: musicDjContext?.query ?? null, intent: musicDjContext?.intent ?? null }` via `dispatchMusicPlaybackEvent` whenever `shouldDispatchRoleplayMusicContext(data.chatMode, musicDjContext, enabledAgentTypes)` returns true.
- **Music AI pick request listener:** When `data.chatMode === "roleplay"`, subscribe to `window` `MUSIC_AI_PICK_REQUEST_EVENT`. Guard against concurrent runs with an in-flight ref; treat requests as blocked when `(timeline.agentProcessing && !timeline.isStreaming) || inFlight`; otherwise invoke `handleMusicAiPickRequest` running `timeline.handleRetryAgent("music-dj", { allowDuringGeneration: true, requestedMusicVolume: detail.volume ?? undefined })` and clearing the in-flight ref in `finally`.

## Sprites and Expression Avatars

- `msgPayload`: last 40 messages of `renderMessages` mapped to `{ role, characterId, content }`.
- `spriteOverlayOwnerKeys`: filter `spriteState.spriteCharacterIds` to owners belonging to this chat (`persona` matches `data.chat?.personaId`; character matches `data.chatCharIds`), deduplicated by `${ownerKind}:${ownerId}`.
- `expressionAvatarsEnabled`: `isRoleplay && data.chatMeta.expressionAvatarsEnabled === true && expressionAgentEnabled && (data.chatCharIds.length > 0 || Boolean(data.personaInfo?.id))`.
- Compute `expressionAvatarOwnerKeys` via `expressionAvatarOwnerKeysForRoleplay`, then fetch each owner's sprites via `useQueries` (`spriteKeys.list(ownerId, ownerKind)`, `spriteApi.list<SpriteInfo[]>(ownerId, { ownerType: ownerKind })`, `enabled: expressionAvatarsEnabled`, `staleTime: 5 * 60_000`).
- Build an expression map per owner (lowercased `sprite.expression` → `sprite.url`, skipping `full_*` expressions) and return an `ExpressionAvatarResolver` (or `undefined` when disabled) that parses `message.extra` (JSON string or object), normalizes `extra.spriteExpressions`, looks up the expression for persona or character with fallback to `spriteState.spriteExpressions`, and returns the matching sprite URL or `null`.

## Scene Controls, New-Chat Draft, and Rendered Tree

- `groupChatMode`: `data.chatCharIds.length > 1 ? metadataString(data.chatMeta.groupChatMode, "merged") : undefined`.
- `isSceneChat`: `chatMeta.sceneStatus === "active" || Boolean(chatMeta.sceneOriginChatId)`; `isActiveScene`: `chatMeta.sceneStatus === "active"`; `sceneOriginChatId`: trimmed string.
- `sceneControls` (defined only when `isSceneChat`): `onBackToOrigin` (when `sceneOriginChatId` is non-empty, calls `setActiveChatId(sceneOriginChatId)`), `onConclude`, `onDiscard`, `onConvert` (`forkScene(activeChatId, "convert")`), `onReopen`, and `isForking`.
- `onBranch`: `isSceneChat ? undefined : timeline.handleBranch`.
- `onCloneSceneFromHere`: `isActiveScene ? handleCloneSceneFromHere : undefined`, where `handleCloneSceneFromHere(messageId)` returns early if `isForking || timeline.isStreaming` and otherwise calls `forkScene(activeChatId, "clone", { upToMessageId: messageId })`.
- `activeOriginScene = activeSceneOfOrigin(data.chatMeta, data.chatList)`.
- `newChatDraft = useNewChatDraft(...)`, with `onResumeSetup` passed only when `isAbandonedChatDraft(...)` is true.
- `cardCssMode`: `"disabled"` or `"exclusive"` if `chatMeta.cardCssMode` matches, otherwise `"chat"`.
- Render:
  1. `<CreatorNotesCssInjector allCharacters={data.allCharacters} characterIds={data.chatCharIds} mode={cardCssMode} chatMode="roleplay" />`
  2. `<ChatRoleplaySurface ... settingsDestination={overlays.pendingDiscoverySection} ... />` with all surface props wired
  3. `{request && <AgentInjectionReviewModal request={request} drafts={drafts} onDraftChange={onDraftChange} onContinue={onContinue} onClose={onClose} />}`
  4. `{pendingNewChatMode && <NewChatConnectionGate mode={pendingNewChatMode} onClose={() => useChatStore.getState().setPendingNewChatMode(null)} />}`

## Implementation Notes

- Split cleanly into focused files (for example: `index.ts`, `RoleplayModeRoute.tsx`, `expression-avatars.ts`, `use-roleplay-music-dj.ts`).
- Keep `settingsDestination={overlays.pendingDiscoverySection}` verbatim in `RoleplayModeRoute.tsx` so `workflow-profile-entrypoints.spec.ts` remains accurate.
- Export only `RoleplayModeRoute` from `roleplay-mode-route/index.ts`.
