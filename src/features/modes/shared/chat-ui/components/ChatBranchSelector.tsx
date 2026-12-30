import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, GitBranch } from "lucide-react";

import type { Chat } from "../../../../../engine/contracts/types/chat";
import { getChatDisplayName } from "../../../../../shared/lib/chat-display";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useChatGroup } from "../../../../catalog/chats/index";

export interface ChatBranchSelectorHandle {
  open: () => void;
  toggle: () => void;
  close: () => void;
}

interface ChatBranchSelectorProps {
  activeChatId: string;
  activeChatName?: string | null;
  groupId?: string | null;
  variant?: "conversation" | "roleplay";
  compact?: boolean;
  triggerAriaHidden?: boolean;
  triggerTabIndex?: number;
  className?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
}

const POPOVER_WIDTH_PX = 256;
const VIEWPORT_PADDING_PX = 12;
const POPOVER_GAP_PX = 6;

function readBranchLabel(branch: Chat, fallbackName?: string | null): string {
  return getChatDisplayName(branch).trim() || fallbackName?.trim() || "Untitled branch";
}

function updatedAtMs(chat: Chat): number {
  const parsed = Date.parse(chat.updatedAt ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

export const ChatBranchSelector = forwardRef<ChatBranchSelectorHandle, ChatBranchSelectorProps>(
  function ChatBranchSelector(
    {
      activeChatId,
      activeChatName,
      groupId,
      variant = "conversation",
      compact = false,
      triggerAriaHidden,
      triggerTabIndex,
      className,
    },
    ref,
  ) {
    const [open, setOpen] = useState(false);
    const [coords, setCoords] = useState<PopoverCoords | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const setActiveChatId = useChatStore((s) => s.setActiveChatId);

    const { data: groupChats, isLoading } = useChatGroup(groupId ?? null);

    const branches = useMemo(() => {
      const list = [...(groupChats ?? [])];
      list.sort((a, b) => {
        if (a.id === activeChatId && b.id !== activeChatId) return -1;
        if (b.id === activeChatId && a.id !== activeChatId) return 1;
        return updatedAtMs(b) - updatedAtMs(a);
      });
      return list;
    }, [activeChatId, groupChats]);

    const openMenu = useCallback(() => setOpen(true), []);
    const closeMenu = useCallback(() => setOpen(false), []);
    const toggleMenu = useCallback(() => setOpen((prev) => !prev), []);

    useImperativeHandle(
      ref,
      () => ({
        open: openMenu,
        toggle: toggleMenu,
        close: closeMenu,
      }),
      [closeMenu, openMenu, toggleMenu],
    );

    const updatePosition = useCallback(() => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const width = popoverRef.current?.offsetWidth || POPOVER_WIDTH_PX;
      const maxLeft = Math.max(VIEWPORT_PADDING_PX, window.innerWidth - width - VIEWPORT_PADDING_PX);
      const preferredLeft = rect.right - width;
      const left = Math.min(Math.max(VIEWPORT_PADDING_PX, preferredLeft), maxLeft);
      const top = Math.max(VIEWPORT_PADDING_PX, rect.bottom + POPOVER_GAP_PX);
      setCoords({ top, left });
    }, []);

    useLayoutEffect(() => {
      if (!open) return;
      updatePosition();
    }, [open, branches.length, updatePosition]);

    useEffect(() => {
      if (!open) return;

      const handleMouseDown = (event: MouseEvent) => {
        const target = event.target as Node | null;
        if (!target) return;
        if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
        setOpen(false);
      };

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
        }
      };

      const handleResize = () => setOpen(false);

      const handleScroll = (event: Event) => {
        const target = event.target as Node | null;
        if (target && popoverRef.current?.contains(target)) return;
        setOpen(false);
      };

      document.addEventListener("mousedown", handleMouseDown);
      document.addEventListener("keydown", handleKeyDown);
      window.addEventListener("resize", handleResize);
      window.addEventListener("scroll", handleScroll, true);
      return () => {
        document.removeEventListener("mousedown", handleMouseDown);
        document.removeEventListener("keydown", handleKeyDown);
        window.removeEventListener("resize", handleResize);
        window.removeEventListener("scroll", handleScroll, true);
      };
    }, [open]);

    if (!groupId || (!isLoading && branches.length <= 1)) return null;

    const activeBranch = branches.find((b) => b.id === activeChatId);
    const activeLabel = activeBranch ? readBranchLabel(activeBranch, activeChatName) : (activeChatName ?? "Branches");

    const triggerClass =
      variant === "roleplay"
        ? "flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-black/45 px-2.5 text-xs font-medium text-white/90 backdrop-blur-md transition-colors hover:bg-black/65"
        : "flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/80 px-2.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]";

    return (
      <>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-hidden={triggerAriaHidden}
          tabIndex={triggerTabIndex}
          aria-label={`Branches (${branches.length})`}
          title={`Switch branch (${activeLabel})`}
          onClick={(event) => {
            if (compact) event.stopPropagation();
            toggleMenu();
          }}
          className={cn(triggerClass, compact && "px-2", className)}
        >
          <GitBranch size="0.8125rem" className="shrink-0" aria-hidden="true" />
          {!compact && <span className="max-w-[8rem] truncate">{activeLabel}</span>}
          <span className="rounded bg-current/10 px-1 text-[0.6875rem] leading-4">{branches.length}</span>
          <ChevronDown
            size="0.75rem"
            className={cn("shrink-0 transition-transform", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>

        {open &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={popoverRef}
              data-chat-branch-popover=""
              role="listbox"
              aria-label="Chat branches"
              style={coords ? { top: coords.top, left: coords.left } : { visibility: "hidden", top: 0, left: 0 }}
              className="fixed z-[9999] flex max-h-72 w-64 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
                  <GitBranch size="0.8125rem" aria-hidden="true" />
                  Branches
                </span>
                <span className="text-[0.6875rem] text-[var(--muted-foreground)]">{branches.length}</span>
              </div>

              <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
                {branches.map((branch) => {
                  const isActive = branch.id === activeChatId;
                  const label = readBranchLabel(branch);
                  return (
                    <button
                      key={branch.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onClick={() => {
                        setActiveChatId(branch.id);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--accent)]",
                        isActive
                          ? "bg-[var(--accent)]/60 font-semibold text-[var(--foreground)]"
                          : "text-[var(--foreground)]",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {isActive && (
                        <Check size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body,
          )}
      </>
    );
  },
);
