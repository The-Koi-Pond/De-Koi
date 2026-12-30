import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";

import type { Chat, SpriteSide } from "../../../../../engine/contracts/types/chat";
import { useEscapeOverlay } from "../../../../../shared/hooks/use-escape-overlay";
import { recordClientDiagnostic } from "../../../../../shared/lib/client-diagnostics";
import { PinnedImageOverlay } from "../../../../runtime/visuals/index";
import type { SaveMomentSource, SaveMomentSummaryDraft } from "../lib/save-moment";
import type { PeekPromptData } from "../types";
import { ChatSetupResumeCard } from "./ChatSetupResumeCard";
import { PeekPromptModal } from "./peek-prompt/PeekPromptModal";

const ChatSettingsDrawer = lazy(() =>
  import("./chat-settings").then((module) => ({ default: module.ChatSettingsDrawer })),
);

const SummariesEditorModal = lazy(() =>
  import("./summaries-editor/SummariesEditorModal").then((module) => ({ default: module.SummariesEditorModal })),
);

const ChatFilesDrawer = lazy(() => import("./ChatFilesDrawer").then((module) => ({ default: module.ChatFilesDrawer })));

const ChatGalleryDrawer = lazy(() =>
  import("./ChatGalleryDrawer").then((module) => ({ default: module.ChatGalleryDrawer })),
);

const ChatSetupWizard = lazy(() => import("./ChatSetupWizard").then((module) => ({ default: module.ChatSetupWizard })));

interface LazyOverlayLoadErrorProps {
  overlayName: string;
  onClose: () => void;
}

function LazyOverlayLoadError({ overlayName, onClose }: LazyOverlayLoadErrorProps) {
  useEscapeOverlay(() => {
    onClose();
    return true;
  }, true);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={`Could not open ${overlayName}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm space-y-4 rounded-xl border border-[var(--border)] bg-[var(--card)] p-5 text-[var(--card-foreground)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <AlertTriangle size="1.125rem" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">Could not open {overlayName}</h3>
            <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
              De-Koi could not load this panel. Reloading usually fixes this after an update.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
          >
            Reload De-Koi
          </button>
        </div>
      </div>
    </div>
  );
}

interface LazyOverlayBoundaryProps {
  overlayName: string;
  resetKey: string;
  onClose: () => void;
  children: ReactNode;
}

interface LazyOverlayBoundaryState {
  hasError: boolean;
}

class LazyOverlayBoundary extends Component<LazyOverlayBoundaryProps, LazyOverlayBoundaryState> {
  state: LazyOverlayBoundaryState = { hasError: false };

  static getDerivedStateFromError(): LazyOverlayBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, errorInfo: ErrorInfo) {
    recordClientDiagnostic({
      level: "error",
      source: "ChatCommonOverlays",
      message: `Failed to load ${this.props.overlayName} overlay`,
      details: {
        error: error instanceof Error ? error.message : String(error),
        componentStack: errorInfo.componentStack,
      },
    });
  }

  componentDidUpdate(prevProps: LazyOverlayBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <LazyOverlayLoadError
          overlayName={this.props.overlayName}
          onClose={() => {
            this.setState({ hasError: false });
            this.props.onClose();
          }}
        />
      );
    }
    return this.props.children;
  }
}

interface DeleteConfirmationDialogProps {
  canDeleteSwipe: boolean;
  activeSwipeIndex: number;
  swipeCount: number;
  onDeleteSwipe: () => void;
  onDeleteConfirm: () => void;
  onDeleteMore: () => void;
  onClose: () => void;
}

function DeleteConfirmationDialog({
  canDeleteSwipe,
  activeSwipeIndex,
  swipeCount,
  onDeleteSwipe,
  onDeleteConfirm,
  onDeleteMore,
  onClose,
}: DeleteConfirmationDialogProps) {
  useEscapeOverlay(() => {
    onClose();
    return true;
  }, true);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Delete message"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xs space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-[var(--card-foreground)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--foreground)]">Delete message</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.875rem" aria-hidden="true" />
          </button>
        </div>

        <p className="text-xs text-[var(--muted-foreground)]">Choose what you want to remove from this chat.</p>

        <div className="flex flex-col gap-2">
          {canDeleteSwipe && (
            <button
              type="button"
              onClick={onDeleteSwipe}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              Delete only this swipe ({activeSwipeIndex + 1}/{swipeCount})
            </button>
          )}
          <button
            type="button"
            onClick={onDeleteConfirm}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-red-500"
          >
            <Trash2 size="0.8125rem" aria-hidden="true" />
            <span>Delete this message</span>
          </button>
          <button
            type="button"
            onClick={onDeleteMore}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Delete more
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

interface MultiSelectBarProps {
  selectedCount: number;
  onBulkDelete: () => void;
  onCancel: () => void;
  onSelectAllAbove: () => void;
  onUnselectAll: () => void;
  onSelectAllBelow: () => void;
}

function MultiSelectBar({
  selectedCount,
  onBulkDelete,
  onCancel,
  onSelectAllAbove,
  onUnselectAll,
  onSelectAllBelow,
}: MultiSelectBarProps) {
  useEscapeOverlay(() => {
    onCancel();
    return true;
  }, true);

  return (
    <div
      role="region"
      aria-label="Multi-select messages"
      className="fixed bottom-6 left-1/2 z-50 flex w-[min(calc(100vw-1.5rem),34rem)] -translate-x-1/2 flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 p-3 text-[var(--card-foreground)] shadow-2xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--foreground)]">{selectedCount} selected</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={selectedCount === 0}
            onClick={onBulkDelete}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Trash2 size="0.8125rem" aria-hidden="true" />
            <span>Delete selected</span>
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Cancel
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)]/60 pt-2">
        <button
          type="button"
          disabled={selectedCount === 0}
          onClick={onSelectAllAbove}
          className="rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          Select all messages above
        </button>
        <button
          type="button"
          disabled={selectedCount === 0}
          onClick={onUnselectAll}
          className="rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          Unselect all
        </button>
        <button
          type="button"
          disabled={selectedCount === 0}
          onClick={onSelectAllBelow}
          className="rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          Select all messages below
        </button>
      </div>
    </div>
  );
}

interface ChatCommonOverlaysProps {
  chat: Chat | null | undefined;
  activeChatId: string;
  settingsOpen: boolean;
  settingsDestination?: string | null;
  filesOpen: boolean;
  galleryOpen: boolean;
  wizardOpen: boolean;
  peekPromptData: PeekPromptData | null;
  summaryDraft?: SaveMomentSummaryDraft | null;
  deleteDialogMessageId: string | null;
  deleteDialogCanDeleteSwipe: boolean;
  deleteDialogActiveSwipeIndex: number;
  deleteDialogSwipeCount: number;
  multiSelectMode: boolean;
  selectedMessageCount: number;
  sceneSettings: {
    spriteArrangeMode: boolean;
    onToggleSpriteArrange: () => void;
    onResetSpritePlacements: () => void;
    onSpriteSideChange: (side: SpriteSide) => void;
  };
  onCloseSettings: () => void;
  onCloseFiles: () => void;
  onCloseGallery: () => void;
  onOpenContinuityDirector?: () => void;
  onIllustrate?: (source?: SaveMomentSource) => void | Promise<void>;
  onWizardFinish: () => void;
  onWizardCancel?: () => void;
  onResumeSetup?: () => void;
  onClosePeekPrompt: () => void;
  onCloseSummaryDraft?: () => void;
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

export function ChatCommonOverlays({
  chat,
  activeChatId,
  settingsOpen,
  settingsDestination,
  filesOpen,
  galleryOpen,
  wizardOpen,
  peekPromptData,
  summaryDraft = null,
  deleteDialogMessageId,
  deleteDialogCanDeleteSwipe,
  deleteDialogActiveSwipeIndex,
  deleteDialogSwipeCount,
  multiSelectMode,
  selectedMessageCount,
  sceneSettings,
  onCloseSettings,
  onCloseFiles,
  onCloseGallery,
  onOpenContinuityDirector,
  onIllustrate,
  onWizardFinish,
  onWizardCancel,
  onResumeSetup,
  onClosePeekPrompt,
  onCloseSummaryDraft,
  onDeleteConfirm,
  onDeleteSwipe,
  onDeleteMore,
  onCloseDeleteDialog,
  onBulkDelete,
  onCancelMultiSelect,
  onUnselectAllMessages,
  onSelectAllAboveSelection,
  onSelectAllBelowSelection,
}: ChatCommonOverlaysProps) {
  return (
    <>
      {chat && settingsOpen && (
        <LazyOverlayBoundary
          overlayName="chat settings"
          resetKey={`settings:${activeChatId}:${settingsOpen}`}
          onClose={onCloseSettings}
        >
          <Suspense fallback={null}>
            <ChatSettingsDrawer
              chat={chat}
              open={settingsOpen}
              onClose={onCloseSettings}
              spriteArrangeMode={sceneSettings.spriteArrangeMode}
              onToggleSpriteArrange={sceneSettings.onToggleSpriteArrange}
              onResetSpritePlacements={sceneSettings.onResetSpritePlacements}
              onSpriteSideChange={sceneSettings.onSpriteSideChange}
              onOpenContinuityDirector={onOpenContinuityDirector}
              settingsDestination={settingsDestination}
            />
          </Suspense>
        </LazyOverlayBoundary>
      )}

      {chat && summaryDraft && onCloseSummaryDraft && (
        <LazyOverlayBoundary
          overlayName="summaries"
          resetKey={`summaries:${activeChatId}:${summaryDraft.dateKey}`}
          onClose={onCloseSummaryDraft}
        >
          <Suspense fallback={null}>
            <SummariesEditorModal
              chat={chat}
              open={Boolean(summaryDraft)}
              onClose={onCloseSummaryDraft}
              saveMomentDraft={summaryDraft}
            />
          </Suspense>
        </LazyOverlayBoundary>
      )}

      {chat && filesOpen && (
        <LazyOverlayBoundary
          overlayName="chat files"
          resetKey={`files:${activeChatId}:${filesOpen}`}
          onClose={onCloseFiles}
        >
          <Suspense fallback={null}>
            <ChatFilesDrawer chat={chat} open={filesOpen} onClose={onCloseFiles} />
          </Suspense>
        </LazyOverlayBoundary>
      )}

      {chat && galleryOpen && (
        <LazyOverlayBoundary
          overlayName="gallery"
          resetKey={`gallery:${activeChatId}:${galleryOpen}`}
          onClose={onCloseGallery}
        >
          <Suspense fallback={null}>
            <ChatGalleryDrawer chat={chat} open={galleryOpen} onClose={onCloseGallery} onIllustrate={onIllustrate} />
          </Suspense>
        </LazyOverlayBoundary>
      )}

      {chat && wizardOpen && (
        <LazyOverlayBoundary
          overlayName="setup"
          resetKey={`wizard:${activeChatId}:${wizardOpen}`}
          onClose={onWizardCancel ?? onWizardFinish}
        >
          <Suspense fallback={null}>
            <ChatSetupWizard chat={chat} onFinish={onWizardFinish} onCancel={onWizardCancel} />
          </Suspense>
        </LazyOverlayBoundary>
      )}

      {chat && !wizardOpen && onResumeSetup && <ChatSetupResumeCard onResume={onResumeSetup} />}

      <PinnedImageOverlay activeChatId={activeChatId} />

      {peekPromptData && <PeekPromptModal data={peekPromptData} onClose={onClosePeekPrompt} />}

      {deleteDialogMessageId && (
        <DeleteConfirmationDialog
          canDeleteSwipe={deleteDialogCanDeleteSwipe}
          activeSwipeIndex={deleteDialogActiveSwipeIndex}
          swipeCount={deleteDialogSwipeCount}
          onDeleteSwipe={onDeleteSwipe}
          onDeleteConfirm={onDeleteConfirm}
          onDeleteMore={onDeleteMore}
          onClose={onCloseDeleteDialog}
        />
      )}

      {multiSelectMode && (
        <MultiSelectBar
          selectedCount={selectedMessageCount}
          onBulkDelete={onBulkDelete}
          onCancel={onCancelMultiSelect}
          onSelectAllAbove={onSelectAllAboveSelection}
          onUnselectAll={onUnselectAllMessages}
          onSelectAllBelow={onSelectAllBelowSelection}
        />
      )}
    </>
  );
}
