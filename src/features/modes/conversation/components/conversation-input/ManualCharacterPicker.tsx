import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Users } from "lucide-react";
import { AvatarImage } from "../../../../../shared/components/ui/AvatarImage";
import { presenceDotClass } from "../../../../../shared/lib/status-shapes";
import { cn } from "../../../../../shared/lib/utils";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
} from "../../../shared/chat-ui/index";
import { getConversationCharacterStatusDetail, getConversationCharacterStatusTitle } from "../../status-display";
import type { ConversationInputCharacter } from "./conversation-input-helpers";

interface ManualCharacterPickerProps {
  characters: readonly ConversationInputCharacter[];
  disabled: boolean;
  guidedMode: boolean;
  onSelect: (characterId: string) => void;
}

const GAP_PX = 8;
const MENU_WIDTH_PX = 240;

export function ManualCharacterPicker({ characters, disabled, guidedMode, onSelect }: ManualCharacterPickerProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({ bottom: 0, right: GAP_PX });

  const updatePosition = useCallback(() => {
    const button = buttonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const bottom = Math.max(GAP_PX, window.innerHeight - rect.top + GAP_PX);
    const right = Math.max(GAP_PX, window.innerWidth - rect.right);
    const maxWidth = Math.min(MENU_WIDTH_PX, window.innerWidth - GAP_PX * 2);
    setMenuStyle({ bottom, right, width: maxWidth });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, updatePosition]);

  const tooltip = guidedMode ? "Trigger character response (guided)" : "Trigger character response";

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        aria-label={tooltip}
        aria-haspopup="menu"
        aria-expanded={open}
        title={tooltip}
        className={cn(
          CHAT_INPUT_ICON_BUTTON_CLASS,
          open ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
          guidedMode && "ring-1 ring-foreground/20",
        )}
      >
        <Users size="1rem" />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="Trigger Response"
            style={menuStyle}
            className="fixed z-[9999] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] shadow-xl"
          >
            <div className="border-b border-[var(--border)]/70 px-3 py-2 text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
              Trigger Response
            </div>
            <div className="max-h-64 overflow-y-auto p-1">
              {characters.map((char) => {
                const statusDetail = getConversationCharacterStatusDetail(char);
                const statusTitle = getConversationCharacterStatusTitle(char, char.name);
                const isDimmed = char.conversationStatus === "dnd" || char.conversationStatus === "offline";
                const initial = char.name.trim().charAt(0).toUpperCase() || "?";

                return (
                  <button
                    key={char.id}
                    type="button"
                    role="menuitem"
                    aria-label={`Trigger response from ${char.name}`}
                    title={statusTitle}
                    onClick={() => {
                      setOpen(false);
                      onSelect(char.id);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--accent)]",
                      isDimmed && "opacity-60",
                    )}
                  >
                    <div className="relative h-7 w-7 shrink-0">
                      {char.avatarUrl ? (
                        <AvatarImage
                          src={char.avatarUrl}
                          alt={char.name}
                          crop={char.avatarCrop}
                          thumbnailSize={64}
                          className="h-7 w-7 rounded-full"
                        />
                      ) : (
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--secondary)] text-xs font-semibold text-[var(--foreground)]">
                          {initial}
                        </span>
                      )}
                      <span
                        className={cn(
                          "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--card)]",
                          presenceDotClass(char.conversationStatus),
                        )}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-[var(--foreground)]">{char.name}</div>
                      {statusDetail && (
                        <div className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{statusDetail}</div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
