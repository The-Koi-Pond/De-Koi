import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { Check, Trash2 } from "lucide-react";
import { cn } from "../../../../../../shared/lib/utils";

interface SystemMessageViewProps {
  messageId: string;
  content: string;
  multiSelectMode: boolean;
  isSelected: boolean;
  onSelectClick?: (e: MouseEvent<HTMLDivElement>) => void;
  onDelete?: () => void;
}

export function SystemMessageView({
  messageId,
  content,
  multiSelectMode,
  isSelected,
  onSelectClick,
  onDelete,
}: SystemMessageViewProps) {
  return (
    <div
      data-message-id={messageId}
      data-message-role="system"
      onClick={multiSelectMode ? onSelectClick : undefined}
      className={cn(
        "mari-system-message group/sys relative my-2 flex items-center justify-center px-4",
        multiSelectMode && "cursor-pointer",
        multiSelectMode && isSelected && "rounded-lg bg-[var(--primary)]/10 py-1",
      )}
    >
      <div className="mari-system-message-content inline-flex max-w-2xl items-center gap-2 rounded-full border border-[var(--border)]/60 bg-[var(--secondary)]/70 px-3.5 py-1 text-center text-xs text-[var(--muted-foreground)]">
        <span>{content}</span>
        {!multiSelectMode && onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            aria-label="Delete message"
            title="Delete message"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground)] opacity-0 transition-opacity hover:bg-red-500/15 hover:text-red-400 group-hover/sys:opacity-100 focus:opacity-100"
          >
            <Trash2 size="0.75rem" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

interface RoleplayNarratorViewProps {
  messageId: string;
  renderedContent: ReactNode;
  isHtmlContent: boolean;
  contentStyle: CSSProperties;
  genLabel: string | null;
  hiddenFromAIHeader: ReactNode;
  isHiddenCollapsed: boolean;
  multiSelectMode: boolean;
  isSelected: boolean;
  onSelectClick?: (e: MouseEvent<HTMLDivElement>) => void;
  onToggleCheckbox?: (e: MouseEvent<HTMLButtonElement>) => void;
  onDelete?: () => void;
}

export function RoleplayNarratorView({
  messageId,
  renderedContent,
  isHtmlContent,
  contentStyle,
  genLabel,
  hiddenFromAIHeader,
  isHiddenCollapsed,
  multiSelectMode,
  isSelected,
  onSelectClick,
  onToggleCheckbox,
  onDelete,
}: RoleplayNarratorViewProps) {
  return (
    <div
      data-message-id={messageId}
      data-message-role="narrator"
      data-card-css="true"
      onClick={multiSelectMode ? onSelectClick : undefined}
      className={cn(
        "mari-message mari-message-narrator rpg-narrator-msg group/msg relative my-2 flex items-start gap-2 px-3 py-1",
        multiSelectMode && "cursor-pointer",
        multiSelectMode && isSelected && "rounded-xl bg-[var(--primary)]/10",
      )}
    >
      {multiSelectMode && (
        <button
          type="button"
          role="checkbox"
          aria-checked={isSelected}
          aria-label={isSelected ? "Deselect message" : "Select message"}
          onClick={onToggleCheckbox}
          className={cn(
            "mt-2 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors",
            isSelected
              ? "border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]"
              : "border-[var(--border)] bg-[var(--background)]",
          )}
        >
          {isSelected && <Check size="0.75rem" aria-hidden="true" />}
        </button>
      )}

      <div className="relative mx-auto w-full max-w-3xl rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-100/95 shadow-sm">
        <div className="mb-1.5 flex flex-wrap items-center gap-2 border-b border-amber-500/20 pb-1 text-xs">
          <span className="font-semibold tracking-wide text-amber-300 uppercase">Narrator</span>
          {hiddenFromAIHeader}
          {genLabel && <span className="text-[0.6875rem] text-amber-200/70">{genLabel}</span>}
          {!multiSelectMode && onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              aria-label="Delete message"
              title="Delete message"
              className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-md text-amber-200/70 opacity-0 transition-opacity hover:bg-red-500/20 hover:text-red-300 group-hover/msg:opacity-100 focus:opacity-100"
            >
              <Trash2 size="0.75rem" aria-hidden="true" />
            </button>
          )}
        </div>

        {!isHiddenCollapsed && (
          <div
            className={cn("mari-message-content break-words italic", !isHtmlContent && "whitespace-pre-wrap")}
            style={contentStyle}
          >
            {renderedContent}
          </div>
        )}
      </div>
    </div>
  );
}
