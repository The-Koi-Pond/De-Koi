import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { formatTextQuotes, type QuoteFormat } from "../../../../../../shared/lib/dialogue-quotes";

interface EditTextareaProps {
  initialContent: string;
  quoteFormat: QuoteFormat;
  onSave: (nextContent: string) => void | Promise<void>;
  onCancel: () => void;
}

export function EditTextarea({ initialContent, quoteFormat, onSave, onCancel }: EditTextareaProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formattedInitial = formatTextQuotes(initialContent, quoteFormat);

  const autoResize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const scrollContainer = el.closest<HTMLElement>("[data-chat-scroll]");
    const prevScrollTop = scrollContainer?.scrollTop ?? null;

    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 60)}px`;

    if (scrollContainer && prevScrollTop !== null) {
      scrollContainer.scrollTop = prevScrollTop;
    }
  }, []);

  useLayoutEffect(() => {
    autoResize();
  }, [autoResize]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  const handleSave = useCallback(async () => {
    const el = textareaRef.current;
    if (!el || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(el.value);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to save message edit.");
    } finally {
      setSaving(false);
    }
  }, [onSave, saving]);

  return (
    <div className="w-full space-y-2" onClick={(e) => e.stopPropagation()}>
      <textarea
        ref={textareaRef}
        defaultValue={formattedInitial}
        disabled={saving}
        aria-label="Edit message"
        className="w-full resize-none overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--background)]/90 px-3 py-2 text-inherit leading-relaxed text-[var(--foreground)] outline-none focus:border-[var(--primary)] focus:ring-1 focus:ring-[var(--primary)]/40"
        onInput={(e) => {
          const el = e.currentTarget;
          const nextValue = formatTextQuotes(el.value, quoteFormat);
          if (nextValue !== el.value) {
            const start = el.selectionStart;
            const end = el.selectionEnd;
            el.value = nextValue;
            el.setSelectionRange(start, end);
          }
          autoResize();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !saving) {
            e.preventDefault();
            onCancel();
            return;
          }
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleSave();
          }
        }}
      />
      {error && <p className="text-xs text-red-500">{error}</p>}
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          aria-label="Cancel edit"
          title="Cancel (Esc)"
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] disabled:opacity-50"
        >
          <X size="0.75rem" aria-hidden="true" />
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          aria-label="Save edit"
          title="Save (Cmd+Enter)"
          className="inline-flex items-center gap-1 rounded-md bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--primary-foreground)] transition-colors hover:opacity-90 disabled:opacity-50"
        >
          {saving ? (
            <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
          ) : (
            <Check size="0.75rem" aria-hidden="true" />
          )}
          Save
        </button>
      </div>
    </div>
  );
}
