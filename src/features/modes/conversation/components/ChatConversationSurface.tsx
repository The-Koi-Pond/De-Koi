import { useCallback, useEffect, useState, type ComponentProps } from "react";
import type { SpriteSide } from "../../../../engine/contracts/types/chat";
import { AgentThoughtBubbles } from "../../../catalog/agents/activity";
import {
  buildSaveMomentSummaryDraft,
  ChatCommonOverlays,
  type PeekPromptData,
  type SaveMomentSource,
  type SaveMomentSummaryDraft,
} from "../../shared/chat-ui/index";
import { ConversationView } from "./conversation-view";
import type { ConversationViewProps } from "./conversation-view/types";

type ChatData = ComponentProps<typeof ChatCommonOverlays>["chat"];

interface ChatConversationSurfaceProps extends Omit<ConversationViewProps, "chatId" | "onSaveMomentSummary"> {
  activeChatId: string;
  chat: ChatData;
  enabledAgentTypes?: Set<string>;
  settingsOpen: boolean;
  settingsDestination?: string | null;
  filesOpen: boolean;
  galleryOpen: boolean;
  wizardOpen: boolean;
  spriteArrangeMode: boolean;
  peekPromptData: PeekPromptData | null;
  deleteDialogMessageId: string | null;
  deleteDialogCanDeleteSwipe: boolean;
  deleteDialogActiveSwipeIndex: number;
  deleteDialogSwipeCount: number;
  onCloseSettings: () => void;
  onCloseFiles: () => void;
  onCloseGallery: () => void;
  onWizardFinish: () => void;
  onWizardCancel?: () => void;
  onResumeSetup?: () => void;
  onClosePeekPrompt: () => void;
  onToggleSpriteArrange: () => void;
  onResetSpritePlacements: () => void;
  onSpriteSideChange: (side: SpriteSide) => void;
  onDeleteConfirm: () => void;
  onDeleteSwipe: () => void;
  onDeleteMore: () => void;
  onCloseDeleteDialog: () => void;
  onBulkDelete: () => void;
  onCancelMultiSelect: () => void;
  onUnselectAllMessages: () => void;
  onSelectAllAboveSelection: () => void;
  onSelectAllBelowSelection: () => void;
}

export function ChatConversationSurface({
  activeChatId,
  chat,
  enabledAgentTypes,
  settingsOpen,
  settingsDestination,
  filesOpen,
  galleryOpen,
  wizardOpen,
  spriteArrangeMode,
  peekPromptData,
  deleteDialogMessageId,
  deleteDialogCanDeleteSwipe,
  deleteDialogActiveSwipeIndex,
  deleteDialogSwipeCount,
  onCloseSettings,
  onCloseFiles,
  onCloseGallery,
  onWizardFinish,
  onWizardCancel,
  onResumeSetup,
  onClosePeekPrompt,
  onToggleSpriteArrange,
  onResetSpritePlacements,
  onSpriteSideChange,
  onDeleteConfirm,
  onDeleteSwipe,
  onDeleteMore,
  onCloseDeleteDialog,
  onBulkDelete,
  onCancelMultiSelect,
  onUnselectAllMessages,
  onSelectAllAboveSelection,
  onSelectAllBelowSelection,
  multiSelectMode = false,
  selectedMessageIds,
  onIllustrate,
  ...conversationViewProps
}: ChatConversationSurfaceProps) {
  const [summaryDraft, setSummaryDraft] = useState<SaveMomentSummaryDraft | null>(null);

  useEffect(() => {
    setSummaryDraft(null);
  }, [activeChatId]);

  const handleSaveMomentSummary = useCallback((source: SaveMomentSource) => {
    setSummaryDraft(buildSaveMomentSummaryDraft(source));
  }, []);

  const handleCloseSummaryDraft = useCallback(() => {
    setSummaryDraft(null);
  }, []);

  return (
    <div data-component="ChatArea.Conversation" className="flex flex-1 overflow-hidden">
      <ConversationView
        {...conversationViewProps}
        chatId={activeChatId}
        multiSelectMode={multiSelectMode}
        selectedMessageIds={selectedMessageIds}
        onSaveMomentSummary={handleSaveMomentSummary}
        onIllustrate={onIllustrate}
      />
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
        deleteDialogMessageId={deleteDialogMessageId}
        deleteDialogCanDeleteSwipe={deleteDialogCanDeleteSwipe}
        deleteDialogActiveSwipeIndex={deleteDialogActiveSwipeIndex}
        deleteDialogSwipeCount={deleteDialogSwipeCount}
        multiSelectMode={multiSelectMode}
        selectedMessageCount={selectedMessageIds?.size ?? 0}
        sceneSettings={{
          spriteArrangeMode,
          onToggleSpriteArrange,
          onResetSpritePlacements,
          onSpriteSideChange,
        }}
        onCloseSettings={onCloseSettings}
        onCloseFiles={onCloseFiles}
        onCloseGallery={onCloseGallery}
        onIllustrate={onIllustrate}
        onWizardFinish={onWizardFinish}
        onWizardCancel={onWizardCancel}
        onResumeSetup={onResumeSetup}
        onClosePeekPrompt={onClosePeekPrompt}
        onCloseSummaryDraft={handleCloseSummaryDraft}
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
      <AgentThoughtBubbles enabledAgentTypes={enabledAgentTypes} />
    </div>
  );
}
