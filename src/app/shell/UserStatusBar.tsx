import { Check, ChevronDown, Settings2, User } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { toast } from "sonner";

import {
  PersonaAvatarImage,
  useActivatePersona,
  useActivePersonaSummary,
  usePersonaSummaries,
} from "../../features/catalog/personas/index";
import { PondDiscoverIcon, PondHelpIcon, PondSettingsIcon } from "../../shared/components/pond-icons";
import { isShellPanelTabOpen } from "../../shared/components/shell-navigation";
import { useEscapeOverlay } from "../../shared/hooks/use-escape-overlay";
import { toUserMessage } from "../../shared/lib/error-message";
import { presenceDotClass } from "../../shared/lib/status-shapes";
import { cn } from "../../shared/lib/utils";
import { useUIStore, type UserStatus } from "../../shared/stores/ui.store";
import { preloadRightPanelPanel } from "./right-panel-loaders";

interface UserStatusBarProps {
  variant: "sidebar" | "strip";
  discover?: {
    open: boolean;
    onToggle: () => void;
  };
}

const STATUS_OPTIONS: ReadonlyArray<{
  id: UserStatus;
  label: string;
  dotStatus: "online" | "idle" | "dnd";
}> = [
  { id: "active", label: "Active", dotStatus: "online" },
  { id: "idle", label: "Idle", dotStatus: "idle" },
  { id: "dnd", label: "Do Not Disturb", dotStatus: "dnd" },
];

function getStatusOption(status: UserStatus) {
  return STATUS_OPTIONS.find((option) => option.id === status) ?? STATUS_OPTIONS[0];
}

function focusMenuItems(menuEl: HTMLElement | null): HTMLButtonElement[] {
  if (!menuEl) return [];
  return Array.from(menuEl.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)'));
}

function usePopupMenuBehavior(
  open: boolean,
  onClose: () => void,
  containerRef: RefObject<HTMLDivElement | null>,
  triggerRef: RefObject<HTMLButtonElement | null>,
  menuRef: RefObject<HTMLDivElement | null>,
) {
  const restoreFocusRef = useRef(false);

  const closeAndRestoreFocus = useCallback(() => {
    restoreFocusRef.current = true;
    onClose();
  }, [onClose]);

  useEscapeOverlay(
    useCallback(() => {
      closeAndRestoreFocus();
      return true;
    }, [closeAndRestoreFocus]),
    open,
  );

  useEffect(() => {
    if (!open) {
      if (restoreFocusRef.current) {
        restoreFocusRef.current = false;
        triggerRef.current?.focus();
      }
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      const items = focusMenuItems(menuRef.current);
      const checked = items.find((item) => item.getAttribute("aria-checked") === "true");
      (checked ?? items[0])?.focus();
    });

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target || containerRef.current?.contains(target)) return;
      onClose();
    };

    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [containerRef, menuRef, onClose, open, triggerRef]);

  const handleMenuKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Tab") {
        onClose();
        return;
      }

      const items = focusMenuItems(menuRef.current);
      if (items.length === 0) return;

      const currentIndex = items.findIndex((item) => item === document.activeElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(currentIndex + 1 + items.length) % items.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[(currentIndex - 1 + items.length) % items.length]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    },
    [menuRef, onClose],
  );

  return { closeAndRestoreFocus, handleMenuKeyDown };
}

export function UserStatusBar({ variant, discover }: UserStatusBarProps) {
  const userStatus = useUIStore((s) => s.userStatus);
  const setUserStatusManual = useUIStore((s) => s.setUserStatusManual);
  const userActivity = useUIStore((s) => s.userActivity);
  const setUserActivity = useUIStore((s) => s.setUserActivity);
  const rightPanel = useUIStore((s) => s.rightPanel);
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const openRightPanel = useUIStore((s) => s.openRightPanel);
  const closeRightPanel = useUIStore((s) => s.closeRightPanel);

  const isStrip = variant === "strip";
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [personaMenuOpen, setPersonaMenuOpen] = useState(false);

  const statusContainerRef = useRef<HTMLDivElement>(null);
  const statusTriggerRef = useRef<HTMLButtonElement>(null);
  const statusMenuRef = useRef<HTMLDivElement>(null);

  const personaContainerRef = useRef<HTMLDivElement>(null);
  const personaTriggerRef = useRef<HTMLButtonElement>(null);
  const personaMenuRef = useRef<HTMLDivElement>(null);

  const { data: activePersona } = useActivePersonaSummary(isStrip);
  const { data: personaSummaries, isLoading: personasLoading } = usePersonaSummaries(isStrip && personaMenuOpen);
  const activatePersona = useActivatePersona();

  const closeStatusMenu = useCallback(() => setStatusMenuOpen(false), []);
  const closePersonaMenu = useCallback(() => setPersonaMenuOpen(false), []);

  const statusMenuBehavior = usePopupMenuBehavior(
    statusMenuOpen,
    closeStatusMenu,
    statusContainerRef,
    statusTriggerRef,
    statusMenuRef,
  );

  const personaMenuBehavior = usePopupMenuBehavior(
    personaMenuOpen,
    closePersonaMenu,
    personaContainerRef,
    personaTriggerRef,
    personaMenuRef,
  );

  const currentStatus = getStatusOption(userStatus);

  const handleSelectStatus = (nextStatus: UserStatus) => {
    setUserStatusManual(nextStatus);
    statusMenuBehavior.closeAndRestoreFocus();
  };

  const handleSelectPersona = (personaId: string) => {
    personaMenuBehavior.closeAndRestoreFocus();
    if (activePersona?.id === personaId) return;
    activatePersona.mutate(personaId, {
      onError: (error) => {
        toast.error(toUserMessage(error, { fallback: "Couldn't switch persona. Try again." }));
      },
    });
  };

  const handleManagePersonas = () => {
    personaMenuBehavior.closeAndRestoreFocus();
    preloadRightPanelPanel("personas");
    openRightPanel("personas");
  };

  const toggleCornerPanel = (panel: "settings" | "help") => {
    preloadRightPanelPanel(panel);
    if (isShellPanelTabOpen(panel, rightPanel, rightPanelOpen)) {
      closeRightPanel();
    } else {
      openRightPanel(panel);
    }
  };

  const statusMenu = statusMenuOpen ? (
    <div
      ref={statusMenuRef}
      role="menu"
      aria-label="Activity status"
      onKeyDown={statusMenuBehavior.handleMenuKeyDown}
      className="absolute bottom-full left-0 z-50 mb-1 min-w-[11rem] rounded-xl border border-[var(--border)] bg-[var(--popover)] p-1 text-xs text-[var(--popover-foreground)] shadow-xl"
    >
      {STATUS_OPTIONS.map((option) => {
        const selected = userStatus === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="menuitemradio"
            aria-checked={selected}
            onClick={() => handleSelectStatus(option.id)}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]",
              selected
                ? "bg-[var(--accent)] font-medium text-[var(--foreground)]"
                : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/60 hover:text-[var(--foreground)]",
            )}
          >
            <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", presenceDotClass(option.dotStatus))} aria-hidden />
            <span className="flex-1 truncate">{option.label}</span>
            {selected && <Check size="0.75rem" className="shrink-0 text-[var(--primary)]" aria-hidden />}
          </button>
        );
      })}
    </div>
  ) : null;

  if (!isStrip) {
    return (
      <div
        data-component="UserStatusBar"
        className="mari-sidebar-footer flex shrink-0 items-center gap-2 border-t border-[var(--sidebar-border)] px-3 py-2"
      >
        <div ref={statusContainerRef} className="relative shrink-0">
          {statusMenu}
          <button
            ref={statusTriggerRef}
            type="button"
            title="Change activity status"
            aria-label={`Change activity status (${currentStatus.label})`}
            aria-haspopup="menu"
            aria-expanded={statusMenuOpen}
            onClick={() => setStatusMenuOpen((open) => !open)}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)]/70 bg-[var(--secondary)]/60 px-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--primary)]/40 hover:bg-[var(--accent)]/60"
          >
            <span
              className={cn("h-2.5 w-2.5 shrink-0 rounded-full", presenceDotClass(currentStatus.dotStatus))}
              aria-hidden
            />
            <span className="sr-only">{currentStatus.label}</span>
            <ChevronDown size="0.75rem" className="text-[var(--muted-foreground)]" aria-hidden />
          </button>
        </div>

        <input
          type="text"
          value={userActivity}
          onChange={(event) => setUserActivity(event.target.value)}
          maxLength={120}
          placeholder="What are you doing?"
          aria-label="Custom activity"
          className="h-8 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)]/50 focus:border-[var(--border)] focus:bg-[var(--secondary)]/70 focus:outline-none"
        />
      </div>
    );
  }

  const settingsActive = isShellPanelTabOpen("settings", rightPanel, rightPanelOpen);
  const helpActive = isShellPanelTabOpen("help", rightPanel, rightPanelOpen);
  const activityDisplayWidth = `${Math.min(36, Math.max(18, (userActivity || "What are you doing?").length + 2))}ch`;

  return (
    <div
      data-component="UserStatusStrip"
      className="mari-sidebar-footer hidden h-10 shrink-0 items-center justify-between gap-3 border-t border-[var(--sidebar-border)] bg-[var(--sidebar)] px-2.5 md:flex"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div ref={personaContainerRef} className="relative shrink-0">
          {personaMenuOpen && (
            <div
              ref={personaMenuRef}
              role="menu"
              aria-label="Switch persona"
              onKeyDown={personaMenuBehavior.handleMenuKeyDown}
              className="absolute bottom-full left-0 z-50 mb-1 max-h-72 w-56 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--popover)] p-1 text-xs text-[var(--popover-foreground)] shadow-xl"
            >
              {personasLoading ? (
                <div className="px-2.5 py-2 text-[var(--muted-foreground)]">Loading personas…</div>
              ) : personaSummaries && personaSummaries.length > 0 ? (
                personaSummaries.map((persona) => {
                  const selected = activePersona?.id === persona.id;
                  const personaName = persona.name?.trim() || "Unnamed persona";
                  return (
                    <button
                      key={persona.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => handleSelectPersona(persona.id)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]",
                        selected
                          ? "bg-[var(--accent)] font-medium text-[var(--foreground)]"
                          : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/60 hover:text-[var(--foreground)]",
                      )}
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[var(--secondary)]">
                        {persona.avatarPath || persona.avatarFilePath || persona.avatarFilename ? (
                          <PersonaAvatarImage
                            persona={persona}
                            thumbnailSize={64}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <User size="0.75rem" aria-hidden />
                        )}
                      </span>
                      <span className="flex-1 truncate">{personaName}</span>
                      {selected && <Check size="0.75rem" className="shrink-0 text-[var(--primary)]" aria-hidden />}
                    </button>
                  );
                })
              ) : (
                <div className="px-2.5 py-2 text-[var(--muted-foreground)]">No personas yet.</div>
              )}

              <div className="my-1 h-px bg-[var(--border)]" role="separator" />
              <button
                type="button"
                role="menuitem"
                onClick={handleManagePersonas}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]/60 hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)]"
              >
                <Settings2 size="0.75rem" className="shrink-0" aria-hidden />
                <span>Manage personas…</span>
              </button>
            </div>
          )}

          <button
            ref={personaTriggerRef}
            type="button"
            title="Switch persona"
            aria-label={activePersona?.name ? `Switch persona (${activePersona.name})` : "Switch persona"}
            aria-haspopup="menu"
            aria-expanded={personaMenuOpen}
            onClick={() => {
              setStatusMenuOpen(false);
              setPersonaMenuOpen((open) => !open);
            }}
            className="flex h-7 items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]/60"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[var(--secondary)]">
              {activePersona &&
              (activePersona.avatarPath || activePersona.avatarFilePath || activePersona.avatarFilename) ? (
                <PersonaAvatarImage persona={activePersona} thumbnailSize={64} className="h-full w-full object-cover" />
              ) : (
                <User size="0.75rem" className="text-[var(--muted-foreground)]" aria-hidden />
              )}
            </span>
            <span className="max-w-[9rem] truncate">{activePersona?.name?.trim() || "Persona"}</span>
          </button>
        </div>

        <span className="h-4 w-px shrink-0 bg-[var(--border)]" aria-hidden />

        <div ref={statusContainerRef} className="relative shrink-0">
          {statusMenu}
          <button
            ref={statusTriggerRef}
            type="button"
            title="Change activity status"
            aria-label={`Change activity status (${currentStatus.label})`}
            aria-haspopup="menu"
            aria-expanded={statusMenuOpen}
            onClick={() => {
              setPersonaMenuOpen(false);
              setStatusMenuOpen((open) => !open);
            }}
            className="flex h-7 items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]/60 hover:text-[var(--foreground)]"
          >
            <span
              className={cn("h-2.5 w-2.5 shrink-0 rounded-full", presenceDotClass(currentStatus.dotStatus))}
              aria-hidden
            />
            <span>{currentStatus.label}</span>
          </button>
        </div>

        <input
          type="text"
          value={userActivity}
          onChange={(event) => setUserActivity(event.target.value)}
          maxLength={120}
          placeholder="What are you doing?"
          aria-label="Custom activity"
          style={{ width: activityDisplayWidth }}
          className="h-7 min-w-[8rem] max-w-full rounded-lg border border-transparent bg-transparent px-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)]/50 focus:border-[var(--border)] focus:bg-[var(--secondary)]/70 focus:outline-none"
        />
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {discover && (
          <button
            type="button"
            onClick={discover.onToggle}
            title="Discover"
            aria-label="Discover"
            aria-pressed={discover.open}
            className={cn(
              "de-koi-icon-target flex h-7 w-7 items-center justify-center rounded-lg transition-colors",
              discover.open
                ? "bg-[var(--accent)] text-[var(--foreground)]"
                : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/60 hover:text-[var(--foreground)]",
            )}
          >
            <PondDiscoverIcon size="1.05rem" aria-hidden />
          </button>
        )}

        <button
          type="button"
          onFocus={() => preloadRightPanelPanel("settings")}
          onPointerEnter={() => preloadRightPanelPanel("settings")}
          onMouseDown={() => preloadRightPanelPanel("settings")}
          onClick={() => toggleCornerPanel("settings")}
          title="Settings"
          aria-label="Settings"
          aria-pressed={settingsActive}
          className={cn(
            "de-koi-icon-target flex h-7 w-7 items-center justify-center rounded-lg transition-colors",
            settingsActive
              ? "bg-[var(--accent)] text-[var(--foreground)]"
              : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/60 hover:text-[var(--foreground)]",
          )}
        >
          <PondSettingsIcon size="1.05rem" aria-hidden />
        </button>

        <button
          type="button"
          onFocus={() => preloadRightPanelPanel("help")}
          onPointerEnter={() => preloadRightPanelPanel("help")}
          onMouseDown={() => preloadRightPanelPanel("help")}
          onClick={() => toggleCornerPanel("help")}
          title="Help"
          aria-label="Help"
          aria-pressed={helpActive}
          className={cn(
            "de-koi-icon-target flex h-7 w-7 items-center justify-center rounded-lg transition-colors",
            helpActive
              ? "bg-[var(--accent)] text-[var(--foreground)]"
              : "text-[var(--muted-foreground)] hover:bg-[var(--accent)]/60 hover:text-[var(--foreground)]",
          )}
        >
          <PondHelpIcon size="1.05rem" aria-hidden />
        </button>
      </div>
    </div>
  );
}
