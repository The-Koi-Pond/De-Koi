import { lazy, Suspense, useCallback, useEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  FolderOpen,
  GitBranch,
  Globe,
  Image,
  LayoutGrid,
  MoreVertical,
  Phone,
  ScrollText,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import {
  SHELL_ACCENT_STYLES,
  TOOLS_PANELS,
  useTopBarActions,
} from "../../../../../shared/components/mobile-shell-actions";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { cn } from "../../../../../shared/lib/utils";
import { ChatBranchSelector, type ChatBranchSelectorHandle } from "../../../shared/chat-ui/index";
import type { ResolvedConversationCharacter } from "./types";

const SummaryPopover = lazy(() =>
  import("../../../shared/chat-ui/index").then((module) => ({ default: module.SummaryPopover })),
);

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ConversationMobileSheetsProps {
  chatId: string;
  chatName?: string;
  chatGroupId?: string | null;
  callCharacter: ResolvedConversationCharacter | null;
  summary: string | null;
  summaryContextSize: number;
  totalMessageCount: number;
  isMobile: boolean;
  toolsSheetOpen: boolean;
  moreMenuOpen: boolean;
  summaryOpen: boolean;
  sheetContentRef: RefObject<HTMLDivElement | null>;
  onSetToolsSheetOpen: (open: boolean) => void;
  onSetMoreMenuOpen: (open: boolean) => void;
  onSetSummaryOpen: (open: boolean) => void;
  onSummaryContextSizeChange: (size: number) => void;
  onOpenWorldInfo: () => void;
  onStartVoiceCall: () => void;
  onOpenMakeFrom: () => void;
  onOpenGallery: () => void;
  onOpenFiles: () => void;
  onOpenSettings: () => void;
}

export function ConversationMobileSheets({
  chatId,
  chatName,
  chatGroupId,
  callCharacter,
  summary,
  summaryContextSize,
  totalMessageCount,
  isMobile,
  toolsSheetOpen,
  moreMenuOpen,
  summaryOpen,
  sheetContentRef,
  onSetToolsSheetOpen,
  onSetMoreMenuOpen,
  onSetSummaryOpen,
  onSummaryContextSizeChange,
  onOpenWorldInfo,
  onStartVoiceCall,
  onOpenMakeFrom,
  onOpenGallery,
  onOpenFiles,
  onOpenSettings,
}: ConversationMobileSheetsProps) {
  const { setRightSlot } = useTopBarActions();
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen);
  const closeAllDetails = useUIStore((s) => s.closeAllDetails);

  const toolsSheetRef = useRef<HTMLDivElement>(null);
  const moreSheetRef = useRef<HTMLDivElement>(null);
  const mobileBranchSelectorRef = useRef<ChatBranchSelectorHandle>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const skipSheetFocusRestoreRef = useRef(false);

  const anySheetOpen = toolsSheetOpen || moreMenuOpen;

  const closeAllSheets = useCallback(
    (skipRestore = false) => {
      skipSheetFocusRestoreRef.current = skipRestore;
      onSetToolsSheetOpen(false);
      onSetMoreMenuOpen(false);
    },
    [onSetMoreMenuOpen, onSetToolsSheetOpen],
  );

  // Register mobile top bar right-slot actions.
  useEffect(() => {
    setRightSlot(
      <div className="flex items-center gap-1 md:hidden">
        {callCharacter && (
          <button
            type="button"
            aria-label={`Voice call with ${callCharacter.name}`}
            title={`Voice call with ${callCharacter.name}`}
            onClick={onStartVoiceCall}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <Phone size="1rem" />
          </button>
        )}
        <button
          type="button"
          aria-label="Make from this"
          title="Make a fic, script and more from this"
          onClick={onOpenMakeFrom}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--primary)] transition-colors hover:bg-[var(--accent)]"
        >
          <Sparkles size="1rem" />
        </button>
        <button
          type="button"
          aria-label="More options"
          aria-expanded={moreMenuOpen}
          title="More options"
          onClick={() => {
            onSetToolsSheetOpen(false);
            onSetMoreMenuOpen(!moreMenuOpen);
          }}
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            moreMenuOpen && "bg-[var(--accent)] text-[var(--foreground)]",
          )}
        >
          <MoreVertical size="1rem" />
        </button>
        <button
          type="button"
          aria-label="Tools"
          aria-expanded={toolsSheetOpen}
          title="Tools"
          onClick={() => {
            onSetMoreMenuOpen(false);
            onSetToolsSheetOpen(!toolsSheetOpen);
          }}
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            toolsSheetOpen && "bg-[var(--accent)] text-[var(--foreground)]",
          )}
        >
          <LayoutGrid size="1rem" />
        </button>
      </div>,
    );

    return () => {
      setRightSlot(null);
    };
  }, [
    callCharacter,
    moreMenuOpen,
    onOpenMakeFrom,
    onSetMoreMenuOpen,
    onSetToolsSheetOpen,
    onStartVoiceCall,
    setRightSlot,
    toolsSheetOpen,
  ]);

  // Accessible focus-trap, Escape close, inert background, and focus restoration.
  useEffect(() => {
    const contentEl = sheetContentRef.current;
    if (!anySheetOpen) return;

    skipSheetFocusRestoreRef.current = false;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (contentEl) {
      contentEl.setAttribute("inert", "");
      contentEl.setAttribute("aria-hidden", "true");
    }

    const activeSheet = toolsSheetOpen ? toolsSheetRef.current : moreSheetRef.current;
    const focusFrame = window.requestAnimationFrame(() => {
      const firstFocusable = activeSheet?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      firstFocusable?.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAllSheets(false);
        return;
      }

      if (event.key !== "Tab" || !activeSheet) return;
      const focusables = Array.from(activeSheet.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null,
      );
      if (focusables.length === 0) return;

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      if (contentEl) {
        contentEl.removeAttribute("inert");
        contentEl.removeAttribute("aria-hidden");
      }
      if (!skipSheetFocusRestoreRef.current) {
        previousFocusRef.current?.focus();
      }
      skipSheetFocusRestoreRef.current = false;
    };
  }, [anySheetOpen, closeAllSheets, moreMenuOpen, sheetContentRef, toolsSheetOpen]);

  return (
    <>
      {chatGroupId && (
        <div className="pointer-events-none fixed left-2 top-12 z-0 opacity-0 md:hidden">
          <ChatBranchSelector
            ref={mobileBranchSelectorRef}
            activeChatId={chatId}
            activeChatName={chatName}
            groupId={chatGroupId}
            variant="conversation"
            compact
            triggerAriaHidden
            triggerTabIndex={-1}
          />
        </div>
      )}

      {toolsSheetOpen &&
        createPortal(
          <div className="fixed inset-0 z-[9980] md:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => closeAllSheets(false)} />
            <div
              ref={toolsSheetRef}
              role="dialog"
              aria-modal="true"
              aria-label="Tools"
              className="relative z-10 max-h-[85dvh] overflow-y-auto border-b border-[var(--border)] bg-[var(--card)] p-4 pt-[max(1rem,env(safe-area-inset-top))] shadow-2xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--foreground)]">Tools</span>
                <button
                  type="button"
                  aria-label="Close Tools"
                  onClick={() => closeAllSheets(false)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <X size="1rem" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {TOOLS_PANELS.map((item) => {
                  const Icon = item.icon;
                  const accent = SHELL_ACCENT_STYLES[item.accentRole];
                  return (
                    <button
                      key={item.panel}
                      type="button"
                      onClick={() => {
                        closeAllSheets(true);
                        closeAllDetails();
                        setSidebarOpen(false);
                        openRightPanel(item.panel);
                      }}
                      className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--background)]/70 px-3 py-2.5 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                    >
                      <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg", accent.icon)}>
                        <Icon size="1rem" />
                      </span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {moreMenuOpen &&
        createPortal(
          <div className="fixed inset-0 z-[9980] md:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => closeAllSheets(false)} />
            <div
              ref={moreSheetRef}
              role="dialog"
              aria-modal="true"
              aria-label="More options"
              className="relative z-10 max-h-[85dvh] overflow-y-auto border-b border-[var(--border)] bg-[var(--card)] p-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-2xl"
            >
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-sm font-semibold text-[var(--foreground)]">More options</span>
                <button
                  type="button"
                  aria-label="Close More options"
                  onClick={() => closeAllSheets(false)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <X size="1rem" />
                </button>
              </div>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => {
                    closeAllSheets(true);
                    onOpenMakeFrom();
                  }}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--accent)]"
                >
                  <Sparkles size="1rem" className="text-[var(--primary)]" />
                  <span>Make a fic, script &amp; more</span>
                </button>

                {chatGroupId && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAllSheets(true);
                      mobileBranchSelectorRef.current?.open();
                    }}
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--accent)]"
                  >
                    <GitBranch size="1rem" className="text-[var(--muted-foreground)]" />
                    <span>Branches</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    closeAllSheets(true);
                    onSetSummaryOpen(true);
                  }}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--accent)]"
                >
                  <ScrollText size="1rem" className="text-[var(--muted-foreground)]" />
                  <span>Summary</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    closeAllSheets(true);
                    onOpenWorldInfo();
                  }}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--accent)]"
                >
                  <Globe size="1rem" className="text-[var(--muted-foreground)]" />
                  <span>World Info</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    closeAllSheets(true);
                    onOpenGallery();
                  }}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--accent)]"
                >
                  <Image size="1rem" className="text-[var(--muted-foreground)]" />
                  <span>Gallery</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    closeAllSheets(true);
                    onOpenFiles();
                  }}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--accent)]"
                >
                  <FolderOpen size="1rem" className="text-[var(--muted-foreground)]" />
                  <span>Chat Files</span>
                </button>

                <div className="my-1 border-t border-[var(--border)]" />

                <button
                  type="button"
                  onClick={() => {
                    closeAllSheets(true);
                    onOpenSettings();
                  }}
                  className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--accent)]"
                >
                  <Settings size="1rem" className="text-[var(--muted-foreground)]" />
                  <span>Chat Settings</span>
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {summaryOpen && isMobile && (
        <Suspense fallback={null}>
          <SummaryPopover
            chatId={chatId}
            summary={summary}
            contextSize={summaryContextSize}
            totalMessageCount={totalMessageCount}
            onContextSizeChange={onSummaryContextSizeChange}
            onClose={() => onSetSummaryOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}
