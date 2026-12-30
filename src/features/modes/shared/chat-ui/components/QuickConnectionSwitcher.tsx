import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Dices, Plug } from "lucide-react";

import { boolish } from "../../../../../engine/generation/runtime-records";
import { filterLanguageGenerationConnections } from "../../../../../shared/lib/connection-filters";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useChat, useUpdateChat } from "../../../../catalog/chats/index";
import { isSyntheticConnection, useConnections, useUpdateConnection } from "../../../../catalog/connections/index";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
} from "./input-button-styles";

interface QuickConnectionSwitcherProps {
  className?: string;
}

interface FloatingPosition {
  top: number;
  left: number;
}

const MENU_WIDTH_PX = 256;
const VIEWPORT_MARGIN_PX = 8;
const MENU_GAP_PX = 4;

export function QuickConnectionSwitcher({ className }: QuickConnectionSwitcherProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<FloatingPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const { data: chat } = useChat(activeChatId);
  const { data: connectionsData } = useConnections(open);
  const updateChat = useUpdateChat();
  const updateConnection = useUpdateConnection();

  const activeConnectionId = chat?.connectionId ?? null;
  const isRandom = activeConnectionId === "random";

  const visibleConnections = useMemo(() => {
    const languageConnections = filterLanguageGenerationConnections(connectionsData);
    const eligible = isRandom
      ? languageConnections.filter((conn) => !isSyntheticConnection(conn))
      : languageConnections;
    return [...eligible].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  }, [connectionsData, isRandom]);

  const activeConnection = useMemo(
    () => (activeConnectionId && !isRandom ? (connectionsData ?? []).find((c) => c.id === activeConnectionId) : null),
    [activeConnectionId, connectionsData, isRandom],
  );

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuEl = menuRef.current;
    const menuWidth = menuEl?.offsetWidth || MENU_WIDTH_PX;
    const menuHeight = menuEl?.offsetHeight || 280;
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - menuWidth - VIEWPORT_MARGIN_PX);
    const left = Math.min(Math.max(VIEWPORT_MARGIN_PX, rect.left), maxLeft);
    const preferredTop = rect.top - menuHeight - MENU_GAP_PX;
    const top = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(preferredTop, window.innerHeight - menuHeight - VIEWPORT_MARGIN_PX),
    );
    setMenuPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, visibleConnections.length, isRandom, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleViewportChange = () => updateMenuPosition();

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open, updateMenuPosition]);

  if (!activeChatId) return null;

  const handleToggleRandom = () => {
    updateChat.mutate({ id: activeChatId, connectionId: isRandom ? null : "random" });
  };

  const handleRowClick = (connectionId: string, currentlyInRandomPool: boolean) => {
    if (isRandom) {
      updateConnection.mutate({ id: connectionId, useForRandom: !currentlyInRandomPool });
      return;
    }
    updateChat.mutate({ id: activeChatId, connectionId });
    setOpen(false);
  };

  return (
    <div ref={containerRef} className={cn("relative inline-flex", className)}>
      <button
        ref={triggerRef}
        type="button"
        title={isRandom ? "Quick Connection Switcher (Random pool)" : "Quick Connection Switcher"}
        aria-label={
          isRandom
            ? "Connection: Random pool"
            : activeConnection?.name
              ? `Connection: ${activeConnection.name}`
              : "Choose connection"
        }
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          CHAT_INPUT_ICON_BUTTON_CLASS,
          isRandom
            ? "bg-amber-500/15 text-amber-400 hover:bg-amber-500/20 hover:text-amber-300"
            : open || activeConnectionId
              ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS
              : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
        )}
      >
        {isRandom ? <Dices size="1rem" aria-hidden="true" /> : <Plug size="1rem" aria-hidden="true" />}
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Quick Connection Switcher"
          style={menuPos ? { top: menuPos.top, left: menuPos.left } : { visibility: "hidden", top: 0, left: 0 }}
          className="fixed z-[9999] flex max-h-80 w-64 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
            <span className="text-xs font-semibold text-[var(--foreground)]">Connections</span>
            <button
              type="button"
              onClick={handleToggleRandom}
              aria-pressed={isRandom}
              title={isRandom ? "Random pool active — click to disable" : "Use random connection from pool"}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[0.6875rem] font-medium transition-colors",
                isRandom
                  ? "bg-amber-500/20 text-amber-400 hover:bg-amber-500/30"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
              )}
            >
              <Dices size="0.8125rem" aria-hidden="true" />
              <span>Random</span>
            </button>
          </div>

          {isRandom && (
            <div className="border-b border-[var(--border)]/60 bg-amber-500/5 px-3 py-1.5 text-[0.6875rem] text-amber-300/90">
              Toggle connections included in the random pool.
            </div>
          )}

          <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
            {visibleConnections.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-xs text-[var(--muted-foreground)]">
                No connections found.
              </div>
            ) : (
              visibleConnections.map((conn) => {
                const inPool = boolish(conn.useForRandom);
                const isActive = conn.id === activeConnectionId;

                if (isRandom) {
                  return (
                    <button
                      key={conn.id}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={inPool}
                      onClick={() => handleRowClick(conn.id, inPool)}
                      title={inPool ? "In random pool — click to remove" : "Click to add to random pool"}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--accent)]",
                        inPool ? "text-[var(--foreground)]" : "text-[var(--muted-foreground)]",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                          inPool
                            ? "border-amber-500 bg-amber-500 text-amber-950"
                            : "border-[var(--border)] bg-transparent",
                        )}
                      >
                        {inPool && <Check size="0.6875rem" strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{conn.name}</span>
                        {conn.model && (
                          <span className="block truncate text-[0.6875rem] text-[var(--muted-foreground)]">
                            {conn.model}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                }

                return (
                  <button
                    key={conn.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => handleRowClick(conn.id, inPool)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--accent)]",
                      isActive
                        ? "bg-[var(--accent)]/60 font-semibold text-[var(--foreground)]"
                        : "text-[var(--foreground)]",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{conn.name}</span>
                      {conn.model && (
                        <span className="block truncate text-[0.6875rem] font-normal text-[var(--muted-foreground)]">
                          {conn.model}
                        </span>
                      )}
                    </span>
                    {isActive && (
                      <Check size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
