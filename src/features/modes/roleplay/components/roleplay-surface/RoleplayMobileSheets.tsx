import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeftRight,
  FolderOpen,
  GitBranch,
  Globe,
  Image as ImageIcon,
  PenLine,
  ScrollText,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { SHELL_ACCENT_STYLES, TOOLS_PANELS } from "../../../../../shared/components/mobile-shell-actions";
import { cn } from "../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { ChatBranchSelector, type ChatBranchSelectorHandle } from "../../../shared/chat-ui/index";
import { ContinuityDirectorReviewEntryPoint, WorldTickEntryPoint } from "./RoleplayToolbarControls";

function MobileOptionRow({
  icon,
  iconClassName,
  label,
  detail,
  onClick,
}: {
  icon: ReactNode;
  iconClassName?: string;
  label: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
    >
      <span
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--secondary)] text-[var(--muted-foreground)]",
          iconClassName,
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {detail && <span className="max-w-[8rem] truncate text-[0.625rem] text-[var(--muted-foreground)]">{detail}</span>}
    </button>
  );
}

export function RoleplayMobileToolsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const openRightPanel = useUIStore((state) => state.openRightPanel);
  const setSidebarOpen = useUIStore((state) => state.setSidebarOpen);
  const closeAllDetails = useUIStore((state) => state.closeAllDetails);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9980] md:hidden">
      <div className="absolute inset-0 bg-black/45" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Tools"
        className="relative mx-3 mt-[max(3.5rem,env(safe-area-inset-top))] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 p-3 shadow-2xl backdrop-blur-md"
      >
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-xs font-semibold text-[var(--foreground)]">Tools</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tools"
            className="rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.875rem" aria-hidden="true" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {TOOLS_PANELS.map((item) => {
            const Icon = item.icon;
            const accent = SHELL_ACCENT_STYLES[item.accentRole];
            return (
              <button
                key={item.panel}
                type="button"
                onClick={() => {
                  onClose();
                  setSidebarOpen(false);
                  closeAllDetails();
                  openRightPanel(item.panel);
                }}
                className="flex items-center gap-2.5 rounded-xl border border-[var(--border)]/70 bg-[var(--secondary)]/40 px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", accent.icon)}>
                  <Icon size="0.875rem" aria-hidden="true" />
                </span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export interface RoleplayMobileMoreSheetProps {
  open: boolean;
  onClose: () => void;
  moreMenuBtnRef: RefObject<HTMLButtonElement | null>;
  activeChatId: string;
  activeChatName?: string | null;
  groupId?: string | null;
  campaignName: string | null;
  hasBranches: boolean;
  connectedChatId: string | null;
  connectedChatName: string | null;
  continuityDirectorReviewCount: number;
  isConcludedScene: boolean;
  hasAuthorNotes: boolean;
  onOpenCampaign: () => void;
  onOpenMakeFromThis: () => void;
  onToggleBranches: () => void;
  onSwitchConnectedChat: () => void;
  onOpenContinuityDirector: () => void;
  onOpenWorldTick: () => void;
  onOpenSummary: () => void;
  onOpenWorldInfo: () => void;
  onOpenAuthorNotes: () => void;
  onOpenGallery: () => void;
  onOpenFiles: () => void;
  onOpenSettings: () => void;
}

export function RoleplayMobileMoreSheet({
  open,
  onClose,
  moreMenuBtnRef,
  activeChatId,
  activeChatName,
  groupId,
  campaignName,
  hasBranches,
  connectedChatId,
  connectedChatName,
  continuityDirectorReviewCount,
  isConcludedScene,
  hasAuthorNotes,
  onOpenCampaign,
  onOpenMakeFromThis,
  onToggleBranches,
  onSwitchConnectedChat,
  onOpenContinuityDirector,
  onOpenWorldTick,
  onOpenSummary,
  onOpenWorldInfo,
  onOpenAuthorNotes,
  onOpenGallery,
  onOpenFiles,
  onOpenSettings,
}: RoleplayMobileMoreSheetProps) {
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const mobileBranchSelectorRef = useRef<ChatBranchSelectorHandle>(null);

  useEffect(() => {
    if (!open) return;

    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        moreMenuRef.current?.contains(target) ||
        moreMenuBtnRef.current?.contains(target) ||
        target.closest("[data-chat-branch-popover]")
      ) {
        return;
      }
      onClose();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuBtnRef, onClose, open]);

  if (!open) return null;

  const runAndClose = (action: () => void) => {
    onClose();
    action();
  };

  return createPortal(
    <div className="fixed inset-0 z-[9980] md:hidden">
      <div className="absolute inset-0 bg-black/45" onPointerDown={onClose} />
      <div
        ref={moreMenuRef}
        role="dialog"
        aria-label="Chat Options"
        className="relative mx-3 mt-[max(3.5rem,env(safe-area-inset-top))] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 p-2 shadow-2xl backdrop-blur-md"
      >
        <div className="mb-1 flex items-center justify-between px-3 py-1.5">
          <span className="text-xs font-semibold text-[var(--foreground)]">Chat Options</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat options"
            className="rounded-lg p-1 text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.875rem" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col gap-0.5">
          {campaignName && (
            <MobileOptionRow
              icon={<ScrollText size="0.875rem" aria-hidden="true" />}
              iconClassName="bg-[var(--primary)]/15 text-[var(--primary)]"
              label={campaignName}
              onClick={() => runAndClose(onOpenCampaign)}
            />
          )}
          <MobileOptionRow
            icon={<Sparkles size="0.875rem" aria-hidden="true" />}
            iconClassName="bg-[var(--primary)]/15 text-[var(--primary)]"
            label="Make a fic, script & more"
            onClick={() => runAndClose(onOpenMakeFromThis)}
          />
          {hasBranches && (
            <div className="relative">
              <MobileOptionRow
                icon={<GitBranch size="0.875rem" aria-hidden="true" />}
                label="Branches"
                onClick={() => {
                  if (mobileBranchSelectorRef.current) {
                    mobileBranchSelectorRef.current.toggle();
                  } else {
                    onToggleBranches();
                  }
                }}
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0 overflow-visible">
                <ChatBranchSelector
                  ref={mobileBranchSelectorRef}
                  activeChatId={activeChatId}
                  activeChatName={activeChatName}
                  groupId={groupId}
                  variant="roleplay"
                  compact
                  triggerAriaHidden
                  triggerTabIndex={-1}
                  className="opacity-0"
                />
              </div>
            </div>
          )}
          {connectedChatId && (
            <MobileOptionRow
              icon={<ArrowLeftRight size="0.875rem" aria-hidden="true" />}
              label="Connected Chat"
              detail={connectedChatName ?? undefined}
              onClick={() => runAndClose(onSwitchConnectedChat)}
            />
          )}

          <ContinuityDirectorReviewEntryPoint
            count={continuityDirectorReviewCount}
            variant="mobile"
            onOpen={() => runAndClose(onOpenContinuityDirector)}
          />

          {!isConcludedScene && <WorldTickEntryPoint variant="mobile" onOpen={() => runAndClose(onOpenWorldTick)} />}

          <MobileOptionRow
            icon={<ScrollText size="0.875rem" aria-hidden="true" />}
            label="Summary"
            onClick={() => runAndClose(onOpenSummary)}
          />
          <MobileOptionRow
            icon={<Globe size="0.875rem" aria-hidden="true" />}
            label="World Info"
            onClick={() => runAndClose(onOpenWorldInfo)}
          />
          <MobileOptionRow
            icon={<PenLine size="0.875rem" aria-hidden="true" />}
            iconClassName={hasAuthorNotes ? "bg-[var(--primary)]/15 text-[var(--primary)]" : undefined}
            label="Author Notes"
            onClick={() => runAndClose(onOpenAuthorNotes)}
          />
          <MobileOptionRow
            icon={<ImageIcon size="0.875rem" aria-hidden="true" />}
            label="Gallery"
            onClick={() => runAndClose(onOpenGallery)}
          />
          <MobileOptionRow
            icon={<FolderOpen size="0.875rem" aria-hidden="true" />}
            label="Chat Files"
            onClick={() => runAndClose(onOpenFiles)}
          />

          <div className="my-1 border-t border-[var(--border)]" />

          <MobileOptionRow
            icon={<Settings2 size="0.875rem" aria-hidden="true" />}
            label="Chat Settings"
            onClick={() => runAndClose(onOpenSettings)}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
