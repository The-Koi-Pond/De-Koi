import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  MoreVertical,
  Settings2,
  Sparkles,
} from "lucide-react";
import type { JsonRecord } from "../../../../../engine/generation/runtime-records";
import { countProposedContinuityDirectorBeats } from "../../../../../engine/modes/roleplay/continuity-director/continuity-director-state";
import {
  WORLD_TICK_METADATA_KEY,
  readWorldTickOffer,
} from "../../../../../engine/modes/roleplay/world-tick/world-tick-state";
import { useTopBarActions } from "../../../../../shared/components/mobile-shell-actions";
import { getConnectedChatDisplayName } from "../../../../../shared/lib/chat-display";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import {
  CharacterPublicProfilePopover,
  resolveCharacterPublicProfile,
  type CharacterPublicProfilePopoverAnchor,
} from "../../../../catalog/characters/index";
import { ActiveWorldInfoButton, ActiveWorldInfoModal } from "../../../../runtime/visuals/index";
import { useTrackerStateStore } from "../../../../runtime/world-state/index";
import {
  buildSaveMomentSummaryDraft,
  ChatBranchSelector,
  ChatCommonOverlays,
  MakeFromThisButton,
  MakeFromThisDialog,
  type ChatBranchSelectorHandle,
  type SaveMomentSource,
  type SaveMomentSummaryDraft,
} from "../../../shared/chat-ui/index";
import { LazyEncounterHost } from "../../encounter/components/EncounterLauncher";
import { RoleplayBackgroundLayer } from "./RoleplayBackgroundLayer";
import { RoleplayInputChrome } from "./RoleplayInputChrome";
import { RoleplayMobileMoreSheet, RoleplayMobileToolsSheet } from "./RoleplayMobileSheets";
import {
  AuthorNotesButton,
  CampaignChip,
  ContinuityDirectorReviewEntryPoint,
  MobileRoleplayAuthorNotesOverlay,
  MobileRoleplaySummaryOverlay,
  RP_TOOLBAR_BUTTON_ACTIVE_CLASS,
  RP_TOOLBAR_BUTTON_CLASS,
  RpToolbarButton,
  SummaryButton,
  ToolbarMenu,
  WorldTickEntryPoint,
  readRoleplayCampaignName,
} from "./RoleplayToolbarControls";
import { RoleplayTranscript } from "./RoleplayTranscript";
import type { RoleplaySurfaceProps } from "./roleplay-surface-types";

const WeatherEffects = lazy(async () => {
  const module = await import("../../../../runtime/visuals/index");
  return { default: module.WeatherEffects };
});

const SpriteOverlay = lazy(async () => {
  const module = await import("../../../../runtime/visuals/index");
  return { default: module.SpriteOverlay };
});

const EchoChamberPanel = lazy(async () => {
  const module = await import("../../../shared/chat-ui/index");
  return { default: module.EchoChamberPanel };
});

const RoleplayHUD = lazy(async () => {
  const module = await import("../roleplay-hud");
  return { default: module.RoleplayHUD };
});

const RoleplayContinuityDirectorModal = lazy(async () => {
  const module = await import("../RoleplayContinuityDirectorModal");
  return { default: module.RoleplayContinuityDirectorModal };
});

const RoleplayCampaignPanel = lazy(async () => {
  const module = await import("../RoleplayCampaignPanel");
  return { default: module.RoleplayCampaignPanel };
});

const RoleplayWorldTickModal = lazy(async () => {
  const module = await import("../RoleplayWorldTickModal");
  return { default: module.RoleplayWorldTickModal };
});

const ADDONS_READY_DELAY_MS = 180;

export function ChatRoleplaySurface({
  activeChatId,
  chat,
  allChats,
  chatMeta,
  chatMode,
  isRoleplay,
  centerCompact,
  chatBackground,
  weatherEffects,
  agentsUiEnabled,
  expressionAgentEnabled,
  expressionAvatarsEnabled,
  expressionAvatarResolver,
  encountersEnabled,
  encounterShown,
  spritePosition,
  spriteCharacterIds,
  spriteDisplayModes,
  spriteExpressions,
  spritePlacements,
  spriteScale,
  spriteOpacity,
  spriteArrangeMode,
  enabledAgentTypes,
  chatCharIds,
  allCharacters,
  characterMap,
  characterNames,
  personaInfo,
  messages,
  msgPayload,
  isLoading,
  hasNextPage,
  isFetchingNextPage,
  isStreaming,
  regenerateMessageId,
  shouldAnimateMessages,
  summaryContextSize,
  totalMessageCount,
  lastAssistantMessageId,
  settingsOpen,
  settingsDestination,
  filesOpen,
  galleryOpen,
  wizardOpen,
  peekPromptData,
  deleteDialogMessageId,
  deleteDialogCanDeleteSwipe,
  deleteDialogActiveSwipeIndex,
  deleteDialogSwipeCount,
  multiSelectMode,
  selectedMessageIds,
  groupChatMode,
  scrollRef,
  messagesEndRef,
  onLoadMore,
  onDelete,
  onRegenerate,
  onEdit,
  onSetActiveSwipe,
  onToggleConversationStart,
  onToggleHiddenFromAI,
  onPeekPrompt,
  onBranch,
  onCloneSceneFromHere,
  isCloneSceneFromHereDisabled,
  onToggleSelectMessage,
  onSummaryContextSizeChange,
  onRerunTrackers,
  onRerunSingleTracker,
  onRetryFailedAgents,
  onRetryAgent,
  onOpenEncounterSetup,
  sceneControls,
  activeOriginScene,
  onGoToScene,
  onOpenSettings,
  onOpenFiles,
  onOpenGallery,
  onCloseSettings,
  onCloseFiles,
  onCloseGallery,
  onIllustrate,
  onWizardFinish,
  onWizardCancel,
  onResumeSetup,
  onClosePeekPrompt,
  onResetSpritePlacements,
  onSpriteSideChange,
  onToggleSpriteArrange,
  onExpressionChange,
  onSpritePlacementChange,
  onDeleteConfirm,
  onDeleteSwipe,
  onDeleteMore,
  onCloseDeleteDialog,
  onBulkDelete,
  onCancelMultiSelect,
  onUnselectAllMessages,
  onSelectAllAboveSelection,
  onSelectAllBelowSelection,
  isGrouped,
}: RoleplaySurfaceProps) {
  const topChromeRef = useRef<HTMLDivElement>(null);
  const inputChromeRef = useRef<HTMLDivElement>(null);
  const moreMenuBtnRef = useRef<HTMLButtonElement>(null);
  const branchSelectorRef = useRef<ChatBranchSelectorHandle>(null);

  const [addonsReady, setAddonsReady] = useState(false);
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [makeFromThisOpen, setMakeFromThisOpen] = useState(false);
  const [continuityDirectorOpen, setContinuityDirectorOpen] = useState(false);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [worldTickOpen, setWorldTickOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [authorNotesOpen, setAuthorNotesOpen] = useState(false);
  const [worldInfoModalOpen, setWorldInfoModalOpen] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState<SaveMomentSummaryDraft | null>(null);
  const [profilePopover, setProfilePopover] = useState<{
    characterId: string;
    anchorRect: CharacterPublicProfilePopoverAnchor;
  } | null>(null);

  const chatBackgroundBlur = useUIStore((state) => state.chatBackgroundBlur);
  const openCharacterDetail = useUIStore((state) => state.openCharacterDetail);
  const trackerState = useTrackerStateStore((state) => (state.current?.chatId === activeChatId ? state.current : null));
  const { setRightSlot } = useTopBarActions();

  // Defer secondary visual addons and reset transient overlays on chat switch.
  useEffect(() => {
    setAddonsReady(false);
    setToolsSheetOpen(false);
    setMoreMenuOpen(false);
    setMakeFromThisOpen(false);
    setContinuityDirectorOpen(false);
    setCampaignOpen(false);
    setWorldTickOpen(false);
    setSummaryOpen(false);
    setAuthorNotesOpen(false);
    setWorldInfoModalOpen(false);
    setSummaryDraft(null);
    setProfilePopover(null);
    const timer = window.setTimeout(() => setAddonsReady(true), ADDONS_READY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [activeChatId]);

  const isConcludedScene = chatMeta.sceneStatus === "concluded";
  const manualTrackers = chatMeta.manualTrackers === true;
  const campaignName = useMemo(() => readRoleplayCampaignName(chatMeta), [chatMeta]);
  const continuityDirectorReviewCount = useMemo(
    () => countProposedContinuityDirectorBeats(chatMeta.roleplayContinuityDirector),
    [chatMeta.roleplayContinuityDirector],
  );
  const worldTickOffer = useMemo(() => readWorldTickOffer(chatMeta[WORLD_TICK_METADATA_KEY]), [chatMeta]);
  const hasAuthorNotes = typeof chatMeta.authorNotes === "string" && chatMeta.authorNotes.trim().length > 0;

  const connectedChatId = chat?.connectedChatId ?? null;
  const connectedChatName = useMemo(() => {
    if (!connectedChatId) return null;
    const match = allChats?.find((entry) => entry.id === connectedChatId);
    return match ? getConnectedChatDisplayName(match) : null;
  }, [allChats, connectedChatId]);

  const overlaySpriteDisplayModes = useMemo(
    () => (expressionAvatarsEnabled ? spriteDisplayModes.filter((mode) => mode !== "expressions") : spriteDisplayModes),
    [expressionAvatarsEnabled, spriteDisplayModes],
  );
  const showSpriteOverlay =
    expressionAgentEnabled && spriteCharacterIds.length > 0 && overlaySpriteDisplayModes.length > 0;

  const handleSwitchConnectedChat = useCallback(() => {
    if (!connectedChatId) return;
    useChatStore.getState().setActiveChatId(connectedChatId);
  }, [connectedChatId]);

  const handleOpenCharacterProfile = useCallback((characterId: string, anchorRect: DOMRect) => {
    setProfilePopover({
      characterId,
      anchorRect: {
        top: anchorRect.top,
        right: anchorRect.right,
        bottom: anchorRect.bottom,
        left: anchorRect.left,
        width: anchorRect.width,
        height: anchorRect.height,
        x: anchorRect.x,
        y: anchorRect.y,
      },
    });
  }, []);

  const handleSaveMomentSummary = useCallback((source: SaveMomentSource) => {
    setSummaryDraft(buildSaveMomentSummaryDraft(source));
  }, []);

  const handleOpenContinuityDirectorFromSettings = useCallback(() => {
    onCloseSettings();
    setContinuityDirectorOpen(true);
  }, [onCloseSettings]);

  // Register mobile top-bar right-slot actions whenever a chat is active.
  useEffect(() => {
    if (!chat) {
      setRightSlot(null);
      return;
    }

    setRightSlot(
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setMakeFromThisOpen(true)}
          title="Make from this"
          aria-label="Make from this"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--primary)] transition-colors hover:bg-[var(--accent)]"
        >
          <Sparkles size="1rem" aria-hidden="true" />
        </button>
        <button
          ref={moreMenuBtnRef}
          type="button"
          onClick={() => {
            setToolsSheetOpen(false);
            setMoreMenuOpen((open) => !open);
          }}
          title="More options"
          aria-label="More options"
          aria-expanded={moreMenuOpen}
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-lg text-[var(--foreground)]/80 transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            moreMenuOpen && "bg-[var(--accent)] text-[var(--foreground)]",
          )}
        >
          <MoreVertical size="1rem" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => {
            setMoreMenuOpen(false);
            setToolsSheetOpen((open) => !open);
          }}
          title="Tools"
          aria-label="Tools"
          aria-expanded={toolsSheetOpen}
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-lg text-[var(--foreground)]/80 transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            toolsSheetOpen && "bg-[var(--accent)] text-[var(--foreground)]",
          )}
        >
          <LayoutGrid size="1rem" aria-hidden="true" />
        </button>
      </div>,
    );

    return () => setRightSlot(null);
  }, [chat, moreMenuOpen, setRightSlot, toolsSheetOpen]);

  const resolvedProfileEntry = useMemo(() => {
    if (!profilePopover) return null;
    const row = allCharacters?.find((item) => item.id === profilePopover.characterId);
    const mapped = characterMap.get(profilePopover.characterId);
    if (!row && !mapped) return null;
    const profile = resolveCharacterPublicProfile({
      id: profilePopover.characterId,
      data: row?.data ?? { name: mapped?.name },
      comment: row?.comment,
    });
    return {
      profile,
      avatarUrl: mapped?.avatarUrl ?? row?.avatarPath ?? null,
      avatarFilePath: row?.avatarFilePath ?? null,
      avatarFilename: row?.avatarFilename ?? null,
      avatarCrop: mapped?.avatarCrop,
    };
  }, [allCharacters, characterMap, profilePopover]);

  const latestMessageId = messages && messages.length > 0 ? messages[messages.length - 1]!.id : null;

  const hideEchoChamberOnMobile =
    toolsSheetOpen ||
    moreMenuOpen ||
    settingsOpen ||
    filesOpen ||
    galleryOpen ||
    wizardOpen ||
    makeFromThisOpen ||
    continuityDirectorOpen ||
    campaignOpen ||
    worldTickOpen;

  const toolbarItems = (
    <>
      {chat && (
        <ContinuityDirectorReviewEntryPoint
          count={continuityDirectorReviewCount}
          variant="desktop"
          onOpen={() => setContinuityDirectorOpen(true)}
        />
      )}
      {chat && !isConcludedScene && <WorldTickEntryPoint variant="desktop" onOpen={() => setWorldTickOpen(true)} />}
      <SummaryButton
        chatId={activeChatId}
        summary={typeof chatMeta.summary === "string" && chatMeta.summary.trim() ? chatMeta.summary : null}
        contextSize={summaryContextSize}
        totalMessageCount={totalMessageCount}
        onContextSizeChange={onSummaryContextSizeChange}
        open={summaryOpen}
        onOpenChange={setSummaryOpen}
      />
      <ActiveWorldInfoButton
        chatId={activeChatId}
        iconSize="0.875rem"
        buttonClassName={({ open, hasEntries }) =>
          cn(RP_TOOLBAR_BUTTON_CLASS, (open || hasEntries) && RP_TOOLBAR_BUTTON_ACTIVE_CLASS)
        }
      />
      <AuthorNotesButton
        chatId={activeChatId}
        chatMeta={chatMeta}
        open={authorNotesOpen}
        onOpenChange={setAuthorNotesOpen}
      />
      <RpToolbarButton onClick={onOpenFiles} title="Manage Chat Files">
        <FolderOpen size="0.875rem" aria-hidden="true" />
      </RpToolbarButton>
      <RpToolbarButton onClick={onOpenGallery} title="Gallery">
        <ImageIcon size="0.875rem" aria-hidden="true" />
      </RpToolbarButton>
      {connectedChatId && (
        <RpToolbarButton
          onClick={handleSwitchConnectedChat}
          title={connectedChatName ? `Switch to ${connectedChatName}` : "Switch to connected chat"}
        >
          <ArrowLeftRight size="0.875rem" aria-hidden="true" />
        </RpToolbarButton>
      )}
      <RpToolbarButton onClick={onOpenSettings} title="Chat Settings">
        <Settings2 size="0.875rem" aria-hidden="true" />
      </RpToolbarButton>
    </>
  );

  return (
    <div data-component="ChatArea.Roleplay" className="flex h-full min-h-0 flex-1 basis-0 overflow-clip">
      <div
        data-chat-mode="roleplay"
        className="rpg-chat-area mari-chat-area mari-card-css relative isolate flex h-full min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-clip"
      >
        <RoleplayBackgroundLayer
          activeChatId={activeChatId}
          chatBackground={chatBackground}
          blurPx={chatBackgroundBlur}
        />
        <div aria-hidden="true" className="rpg-overlay pointer-events-none absolute inset-0 z-0" />
        <div aria-hidden="true" className="rpg-vignette pointer-events-none absolute inset-0 z-0" />

        {weatherEffects && addonsReady && (
          <Suspense fallback={null}>
            <WeatherEffects weather={trackerState?.weather} timeOfDay={trackerState?.time} />
          </Suspense>
        )}

        {showSpriteOverlay && addonsReady && (
          <Suspense fallback={null}>
            <SpriteOverlay
              characterIds={spriteCharacterIds}
              messages={msgPayload}
              side={spritePosition}
              spriteDisplayModes={overlaySpriteDisplayModes}
              spriteExpressions={spriteExpressions}
              spritePlacements={spritePlacements}
              editing={spriteArrangeMode}
              onPlacementChange={onSpritePlacementChange}
              spriteScale={spriteScale}
              spriteOpacity={spriteOpacity}
            />
          </Suspense>
        )}

        <div ref={topChromeRef} className="pointer-events-none absolute inset-x-0 top-0 z-40">
          {!centerCompact && (
            <div
              data-tracker-panel-anchor="roleplay-hud"
              style={{
                paddingLeft: "calc(var(--tracker-panel-hud-clear-left, 0px) + 0.75rem)",
                paddingRight: "calc(var(--tracker-panel-hud-clear-right, 0px) + 0.75rem)",
              }}
              className="flex items-start gap-2 py-2 max-md:hidden"
            >
              {chat && agentsUiEnabled && addonsReady && (
                <div className="pointer-events-auto min-w-0">
                  <Suspense fallback={null}>
                    <RoleplayHUD
                      chatId={activeChatId}
                      characterCount={chatCharIds.length}
                      layout="top"
                      isStreaming={isStreaming}
                      onRetriggerTrackers={onRerunTrackers}
                      onRerunSingleTracker={onRerunSingleTracker}
                      onRetryFailedAgents={onRetryFailedAgents}
                      onRetryAgent={onRetryAgent}
                      manualTrackers={manualTrackers}
                      enabledAgentTypes={enabledAgentTypes}
                      injectionSourceMessages={messages}
                    />
                  </Suspense>
                </div>
              )}

              <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1.5">
                {chat && campaignName && <CampaignChip title={campaignName} onOpen={() => setCampaignOpen(true)} />}
                {chat && <MakeFromThisButton onClick={() => setMakeFromThisOpen(true)} />}
                <ChatBranchSelector
                  ref={branchSelectorRef}
                  activeChatId={activeChatId}
                  activeChatName={chat?.name}
                  groupId={chat?.groupId}
                  variant="roleplay"
                />
                <ToolbarMenu compact={false} mobilePortal={false}>
                  {toolbarItems}
                </ToolbarMenu>
              </div>
            </div>
          )}

          <div
            data-tracker-panel-anchor={centerCompact ? "roleplay-hud" : undefined}
            className={cn("flex items-center gap-1.5 px-2 py-1.5", !centerCompact && "md:hidden")}
          >
            {chat && agentsUiEnabled && addonsReady && (
              <div className="pointer-events-auto min-w-0 flex-1">
                <Suspense fallback={null}>
                  <RoleplayHUD
                    chatId={activeChatId}
                    characterCount={chatCharIds.length}
                    layout="top"
                    mobileCompact
                    isStreaming={isStreaming}
                    onRetriggerTrackers={onRerunTrackers}
                    onRerunSingleTracker={onRerunSingleTracker}
                    onRetryFailedAgents={onRetryFailedAgents}
                    onRetryAgent={onRetryAgent}
                    manualTrackers={manualTrackers}
                    enabledAgentTypes={enabledAgentTypes}
                    injectionSourceMessages={messages}
                  />
                </Suspense>
              </div>
            )}

            {centerCompact && (
              <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1.5 max-md:hidden">
                {chat && campaignName && <CampaignChip title={campaignName} onOpen={() => setCampaignOpen(true)} />}
                {chat && <MakeFromThisButton onClick={() => setMakeFromThisOpen(true)} />}
                <ChatBranchSelector
                  ref={branchSelectorRef}
                  activeChatId={activeChatId}
                  activeChatName={chat?.name}
                  groupId={chat?.groupId}
                  variant="roleplay"
                  compact
                />
                <ToolbarMenu compact mobilePortal={false}>
                  {toolbarItems}
                </ToolbarMenu>
              </div>
            )}
          </div>

          {encounterShown && (
            <div className="pointer-events-auto">
              <LazyEncounterHost chatId={activeChatId} />
            </div>
          )}
        </div>

        <RoleplayTranscript
          activeChatId={activeChatId}
          chatMode={chatMode}
          isConcludedScene={isConcludedScene}
          topChromeRef={topChromeRef}
          inputChromeRef={inputChromeRef}
          scrollRef={scrollRef}
          messagesEndRef={messagesEndRef}
          messages={messages}
          isLoading={isLoading}
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          isStreaming={isStreaming}
          regenerateMessageId={regenerateMessageId}
          shouldAnimateMessages={shouldAnimateMessages}
          totalMessageCount={totalMessageCount}
          lastAssistantMessageId={lastAssistantMessageId}
          chatCharIds={chatCharIds}
          characterMap={characterMap}
          characterNames={characterNames}
          personaInfo={personaInfo}
          groupChatMode={groupChatMode}
          expressionAvatarResolver={expressionAvatarResolver}
          multiSelectMode={multiSelectMode}
          selectedMessageIds={selectedMessageIds}
          activeOriginScene={activeOriginScene}
          onGoToScene={onGoToScene}
          onLoadMore={onLoadMore}
          onDelete={onDelete}
          onRegenerate={onRegenerate}
          onEdit={onEdit}
          onSetActiveSwipe={onSetActiveSwipe}
          onToggleConversationStart={onToggleConversationStart}
          onToggleHiddenFromAI={onToggleHiddenFromAI}
          onPeekPrompt={onPeekPrompt}
          onBranch={onBranch}
          onCloneSceneFromHere={onCloneSceneFromHere}
          isCloneSceneFromHereDisabled={isCloneSceneFromHereDisabled}
          onToggleSelectMessage={onToggleSelectMessage}
          onOpenCharacterProfile={handleOpenCharacterProfile}
          onSaveMomentSummary={handleSaveMomentSummary}
          onIllustrate={onIllustrate}
          isGrouped={isGrouped}
        />

        <RoleplayInputChrome
          inputChromeRef={inputChromeRef}
          activeChatId={activeChatId}
          hasChat={Boolean(chat)}
          chatMeta={chatMeta}
          isRoleplay={isRoleplay}
          isConcludedScene={isConcludedScene}
          isStreaming={isStreaming}
          encountersEnabled={encountersEnabled}
          worldTickOffer={worldTickOffer}
          worldTickOpen={worldTickOpen}
          onOpenWorldTick={() => setWorldTickOpen(true)}
          onOpenEncounterSetup={onOpenEncounterSetup}
          sceneControls={sceneControls}
          chatCharIds={chatCharIds}
          characterMap={characterMap}
          characterNames={characterNames}
          groupChatMode={groupChatMode}
          onExpressionChange={onExpressionChange}
          onPeekPrompt={onPeekPrompt}
        />

        {addonsReady && (
          <Suspense fallback={null}>
            <EchoChamberPanel hiddenOnMobile={hideEchoChamberOnMobile} />
          </Suspense>
        )}

        <RoleplayMobileToolsSheet open={toolsSheetOpen} onClose={() => setToolsSheetOpen(false)} />

        <RoleplayMobileMoreSheet
          open={moreMenuOpen}
          onClose={() => setMoreMenuOpen(false)}
          moreMenuBtnRef={moreMenuBtnRef}
          activeChatId={activeChatId}
          activeChatName={chat?.name}
          groupId={chat?.groupId}
          campaignName={campaignName}
          hasBranches={Boolean(chat?.groupId)}
          connectedChatId={connectedChatId}
          connectedChatName={connectedChatName}
          continuityDirectorReviewCount={continuityDirectorReviewCount}
          isConcludedScene={isConcludedScene}
          hasAuthorNotes={hasAuthorNotes}
          onOpenCampaign={() => setCampaignOpen(true)}
          onOpenMakeFromThis={() => setMakeFromThisOpen(true)}
          onToggleBranches={() => branchSelectorRef.current?.toggle()}
          onSwitchConnectedChat={handleSwitchConnectedChat}
          onOpenContinuityDirector={() => setContinuityDirectorOpen(true)}
          onOpenWorldTick={() => setWorldTickOpen(true)}
          onOpenSummary={() => setSummaryOpen(true)}
          onOpenWorldInfo={() => setWorldInfoModalOpen(true)}
          onOpenAuthorNotes={() => setAuthorNotesOpen(true)}
          onOpenGallery={onOpenGallery}
          onOpenFiles={onOpenFiles}
          onOpenSettings={onOpenSettings}
        />

        <MobileRoleplaySummaryOverlay
          open={summaryOpen}
          chatId={activeChatId}
          summary={typeof chatMeta.summary === "string" && chatMeta.summary.trim() ? chatMeta.summary : null}
          contextSize={summaryContextSize}
          totalMessageCount={totalMessageCount}
          onContextSizeChange={onSummaryContextSizeChange}
          onClose={() => setSummaryOpen(false)}
        />

        <MobileRoleplayAuthorNotesOverlay
          open={authorNotesOpen}
          chatId={activeChatId}
          chatMeta={chatMeta}
          onClose={() => setAuthorNotesOpen(false)}
        />

        <ActiveWorldInfoModal
          chatId={activeChatId}
          open={worldInfoModalOpen}
          onClose={() => setWorldInfoModalOpen(false)}
        />

        {resolvedProfileEntry && profilePopover && (
          <CharacterPublicProfilePopover
            profile={resolvedProfileEntry.profile}
            avatarUrl={resolvedProfileEntry.avatarUrl}
            avatarFilePath={resolvedProfileEntry.avatarFilePath}
            avatarFilename={resolvedProfileEntry.avatarFilename}
            avatarCrop={resolvedProfileEntry.avatarCrop}
            anchorRect={profilePopover.anchorRect}
            onClose={() => setProfilePopover(null)}
            onOpenFullProfile={() => {
              const targetId = profilePopover.characterId;
              setProfilePopover(null);
              openCharacterDetail(targetId);
            }}
          />
        )}

        <ChatCommonOverlays
          chat={chat}
          activeChatId={activeChatId}
          settingsOpen={settingsOpen}
          settingsDestination={settingsDestination}
          filesOpen={filesOpen}
          galleryOpen={galleryOpen}
          wizardOpen={wizardOpen}
          peekPromptData={peekPromptData}
          summaryDraft={summaryDraft}
          deleteDialogMessageId={isConcludedScene ? null : deleteDialogMessageId}
          deleteDialogCanDeleteSwipe={deleteDialogCanDeleteSwipe}
          deleteDialogActiveSwipeIndex={deleteDialogActiveSwipeIndex}
          deleteDialogSwipeCount={deleteDialogSwipeCount}
          multiSelectMode={isConcludedScene ? false : multiSelectMode}
          selectedMessageCount={selectedMessageIds.size}
          sceneSettings={{
            spriteArrangeMode,
            onToggleSpriteArrange,
            onResetSpritePlacements,
            onSpriteSideChange,
          }}
          onCloseSettings={onCloseSettings}
          onCloseFiles={onCloseFiles}
          onCloseGallery={onCloseGallery}
          onOpenContinuityDirector={handleOpenContinuityDirectorFromSettings}
          onIllustrate={onIllustrate}
          onWizardFinish={onWizardFinish}
          onWizardCancel={onWizardCancel}
          onResumeSetup={onResumeSetup}
          onClosePeekPrompt={onClosePeekPrompt}
          onCloseSummaryDraft={() => setSummaryDraft(null)}
          onDeleteConfirm={onDeleteConfirm}
          onDeleteSwipe={onDeleteSwipe}
          onDeleteMore={onDeleteMore}
          onCloseDeleteDialog={onCloseDeleteDialog}
          onBulkDelete={onBulkDelete}
          onCancelMultiSelect={onCancelMultiSelect}
          onUnselectAllMessages={onUnselectAllMessages}
          onSelectAllAboveSelection={onSelectAllAboveSelection}
          onSelectAllBelowSelection={onSelectAllBelowSelection}
        />

        {chat && (
          <MakeFromThisDialog
            open={makeFromThisOpen}
            onClose={() => setMakeFromThisOpen(false)}
            source={{
              id: chat.id,
              mode: chatMode,
              characterIds: chatCharIds,
              linked: Boolean(chat.connectedChatId),
            }}
          />
        )}

        {chat && continuityDirectorOpen && (
          <Suspense fallback={null}>
            <RoleplayContinuityDirectorModal
              chatId={activeChatId}
              open={continuityDirectorOpen}
              onClose={() => setContinuityDirectorOpen(false)}
            />
          </Suspense>
        )}

        {chat && campaignOpen && (
          <Suspense fallback={null}>
            <RoleplayCampaignPanel
              chatId={activeChatId}
              metadata={chatMeta}
              messages={(messages ?? []) as unknown as readonly JsonRecord[]}
              open={campaignOpen}
              onClose={() => setCampaignOpen(false)}
            />
          </Suspense>
        )}

        {chat && worldTickOpen && (
          <Suspense fallback={null}>
            <RoleplayWorldTickModal
              chatId={activeChatId}
              open={worldTickOpen}
              onClose={() => setWorldTickOpen(false)}
              latestMessageId={latestMessageId}
              replyInProgress={isStreaming}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
