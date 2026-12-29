import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronUp, CircleUser, Link } from "lucide-react";
import { cn } from "../../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../../shared/stores/chat.store";
import { useChat, useUpdateChat } from "../../../../../catalog/chats/index";
import { useConnections, useUpdateConnection, type ConnectionSummary } from "../../../../../catalog/connections/index";
import { usePersonaGroups, usePersonaSummaries, type PersonaSummary } from "../../../../../catalog/personas/index";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
} from "../input-button-styles";
import { getVisibleConnections, organizePersonasAndGroups } from "./quick-switcher-helpers";
import { QuickSwitcherConnectionsTab } from "./QuickSwitcherConnectionsTab";
import { QuickSwitcherPersonasTab } from "./QuickSwitcherPersonasTab";

type SwitcherTab = "connections" | "personas";

interface PopoverCoords {
  left: number;
  top: number;
  width: number;
}

const EMPTY_CONNECTIONS: ConnectionSummary[] = [];
const EMPTY_PERSONAS: PersonaSummary[] = [];
const EMPTY_GROUPS: unknown[] = [];
const DEFAULT_MENU_HEIGHT = 400;
const VIEWPORT_TOP_MIN = 8;
const INPUT_BOX_GAP = 4;
const FALLBACK_GAP = 8;
const FALLBACK_LEFT = 8;
const FALLBACK_WIDTH = 300;
const POSITION_SETTLE_MS = 50;

export function QuickSwitcherMobile() {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<SwitcherTab>("connections");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [popoverCoords, setPopoverCoords] = useState<PopoverCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const { data: chat } = useChat(activeChatId);
  const { data: rawConnections = EMPTY_CONNECTIONS } = useConnections(open && tab === "connections");
  const { data: rawPersonas = EMPTY_PERSONAS } = usePersonaSummaries(open && tab === "personas");
  const { data: rawGroups = EMPTY_GROUPS } = usePersonaGroups(open && tab === "personas");

  const updateChat = useUpdateChat();
  const updateConnection = useUpdateConnection();

  const activeConnectionId = chat?.connectionId ?? null;
  const activePersonaId = chat?.personaId ?? null;
  const isRandom = activeConnectionId === "random";

  const visibleConnections = useMemo(() => getVisibleConnections(rawConnections, isRandom), [rawConnections, isRandom]);

  const { sortedPersonas, groups, ungrouped } = useMemo(
    () => organizePersonasAndGroups(rawPersonas, rawGroups),
    [rawPersonas, rawGroups],
  );

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setPopoverCoords(null);
      return;
    }

    const measureAndPosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;

      const menuHeight = menuRef.current?.offsetHeight || DEFAULT_MENU_HEIGHT;
      const inputBox = trigger.closest(".rounded-2xl");

      if (inputBox) {
        const rect = inputBox.getBoundingClientRect();
        setPopoverCoords({
          left: rect.left,
          top: Math.max(VIEWPORT_TOP_MIN, rect.top - menuHeight - INPUT_BOX_GAP),
          width: rect.width,
        });
      } else {
        const rect = trigger.getBoundingClientRect();
        setPopoverCoords({
          left: FALLBACK_LEFT,
          top: Math.max(VIEWPORT_TOP_MIN, rect.top - menuHeight - FALLBACK_GAP),
          width: FALLBACK_WIDTH,
        });
      }
    };

    const rafId = window.requestAnimationFrame(measureAndPosition);
    const timerId = window.setTimeout(measureAndPosition, POSITION_SETTLE_MS);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [open, tab, expandedGroups]);

  const handleToggleRandom = useCallback(() => {
    if (!activeChatId) return;
    updateChat.mutate({
      id: activeChatId,
      connectionId: isRandom ? null : "random",
    });
  }, [activeChatId, isRandom, updateChat]);

  const handleSelectConnection = useCallback(
    (connectionId: string) => {
      if (!activeChatId) return;
      updateChat.mutate({ id: activeChatId, connectionId });
      setOpen(false);
    },
    [activeChatId, updateChat],
  );

  const handleToggleRandomPool = useCallback(
    (connectionId: string, nextInPool: boolean) => {
      updateConnection.mutate({ id: connectionId, useForRandom: nextInPool });
    },
    [updateConnection],
  );

  const handleSelectPersona = useCallback(
    (personaId: string | null) => {
      if (!activeChatId) return;
      updateChat.mutate({ id: activeChatId, personaId });
      setOpen(false);
    },
    [activeChatId, updateChat],
  );

  const handleToggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      return next;
    });
  }, []);

  if (!activeChatId) return null;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        title="Quick Switcher"
        aria-label="Switch connection or persona"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          CHAT_INPUT_ICON_BUTTON_CLASS,
          open ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
        )}
      >
        <ChevronUp size="1rem" className={cn("transition-transform duration-200", open && "rotate-180")} />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed z-[9999] flex max-h-[min(400px,calc(100dvh-5rem))] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-2xl"
            style={
              popoverCoords
                ? { left: popoverCoords.left, top: popoverCoords.top, width: popoverCoords.width }
                : { visibility: "hidden", left: 0, top: 0 }
            }
          >
            <div className="grid grid-cols-2 border-b border-[var(--border)]">
              <button
                type="button"
                onClick={() => setTab("connections")}
                className={cn(
                  "flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium transition-colors",
                  tab === "connections"
                    ? "border-b-2 border-[var(--primary)] bg-[var(--accent)]/40 text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/30 hover:text-[var(--foreground)]",
                )}
              >
                <Link size="0.75rem" aria-hidden="true" />
                <span>Connections</span>
              </button>
              <button
                type="button"
                onClick={() => setTab("personas")}
                className={cn(
                  "flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium transition-colors",
                  tab === "personas"
                    ? "border-b-2 border-[var(--primary)] bg-[var(--accent)]/40 text-[var(--foreground)]"
                    : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/30 hover:text-[var(--foreground)]",
                )}
              >
                <CircleUser size="0.75rem" aria-hidden="true" />
                <span>Personas</span>
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {tab === "connections" ? (
                <QuickSwitcherConnectionsTab
                  connections={visibleConnections}
                  activeConnectionId={activeConnectionId}
                  isRandom={isRandom}
                  onToggleRandom={handleToggleRandom}
                  onSelectConnection={handleSelectConnection}
                  onToggleRandomPool={handleToggleRandomPool}
                />
              ) : (
                <QuickSwitcherPersonasTab
                  activePersonaId={activePersonaId}
                  sortedPersonas={sortedPersonas}
                  groups={groups}
                  ungrouped={ungrouped}
                  expandedGroups={expandedGroups}
                  onToggleGroup={handleToggleGroup}
                  onSelectPersona={handleSelectPersona}
                />
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
