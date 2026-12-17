import { Loader2, WandSparkles } from "lucide-react";

import { cn } from "../../../../shared/lib/utils";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
} from "../../shared/chat-ui/index";

/** Turns the roleplay message box's quick sketch into a fuller reply, beside the other input buttons. */
export function RoleplayFleshOutButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  const label = busy ? "Fleshing out your reply" : "Flesh it out";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy}
      aria-label={label}
      title={busy ? label : "Flesh it out: turn a quick sketch into a fuller reply"}
      className={cn(
        CHAT_INPUT_ICON_BUTTON_CLASS,
        busy ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
      )}
    >
      {busy ? <Loader2 size="1rem" className="animate-spin" /> : <WandSparkles size="1rem" />}
    </button>
  );
}
