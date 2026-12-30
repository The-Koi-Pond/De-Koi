import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, Maximize2, Plus, Sparkles, ToggleLeft, ToggleRight } from "lucide-react";
import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { MagicRewritePanel } from "../../../../../shared/components/ui/MagicRewritePanel";
import { useEscapeOverlay } from "../../../../../shared/hooks/use-escape-overlay";
import { cn } from "../../../../../shared/lib/utils";

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function FieldGroup({
  label,
  icon: Icon,
  help,
  children,
}: {
  label: string;
  icon: ComponentType<{ size?: string | number; className?: string }>;
  help?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
        <Icon size="0.8125rem" className="shrink-0 text-amber-400" />
        <span>{label}</span>
        {help && <HelpTooltip text={help} />}
      </div>
      {children}
    </div>
  );
}

export function KeysEditor({ keys, onChange }: { keys: string[]; onChange: (keys: string[]) => void }) {
  const [draft, setDraft] = useState("");

  const addKey = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    if (!keys.includes(trimmed)) {
      onChange([...keys, trimmed]);
    }
    setDraft("");
  };

  const removeKey = (index: number) => {
    onChange(keys.filter((_, currentIndex) => currentIndex !== index));
  };

  return (
    <div className="space-y-2">
      {keys.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {keys.map((key, index) => (
            <span
              key={`${key}-${index}`}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[0.6875rem] font-medium text-amber-300 ring-1 ring-amber-400/30"
            >
              <span className="truncate">{key}</span>
              <button
                type="button"
                onClick={() => removeKey(index)}
                aria-label={`Remove ${key}`}
                title={`Remove ${key}`}
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-amber-200/80 transition-colors hover:bg-amber-400/20 hover:text-amber-100"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex min-w-0 items-center gap-1.5">
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addKey();
            }
          }}
          placeholder="Add keyword…"
          className="min-w-0 flex-1 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
        />
        <button
          type="button"
          onClick={addKey}
          disabled={!draft.trim()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] disabled:opacity-40"
        >
          <Plus size="0.75rem" />
          Add
        </button>
      </div>
    </div>
  );
}

export function ToggleButton({
  label,
  value,
  onChange,
  tooltip,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  tooltip?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      title={tooltip}
      aria-pressed={value}
      className={cn(
        "flex w-full min-w-0 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium ring-1 transition-colors",
        value
          ? "bg-amber-400/15 text-amber-300 ring-amber-400/30"
          : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
      )}
    >
      <span className="truncate">{label}</span>
      {value ? (
        <ToggleRight size="1.125rem" className="shrink-0 text-amber-400" aria-hidden="true" />
      ) : (
        <ToggleLeft size="1.125rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
      )}
    </button>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="truncate text-[0.6875rem] font-medium text-[var(--muted-foreground)]">{label}</span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(event) => onChange(parseInt(event.target.value, 10) || 0)}
        className="w-full min-w-0 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
      />
    </label>
  );
}

function insertTabAtCursor(
  event: KeyboardEvent<HTMLTextAreaElement>,
  currentValue: string,
  applyValue: (next: string) => void,
) {
  if (event.key !== "Tab") return;
  event.preventDefault();
  const target = event.currentTarget;
  const start = target.selectionStart;
  const end = target.selectionEnd;
  const next = `${currentValue.slice(0, start)}\t${currentValue.slice(end)}`;
  applyValue(next);
  requestAnimationFrame(() => {
    target.selectionStart = start + 1;
    target.selectionEnd = start + 1;
  });
}

function ExpandedContentModal({
  value,
  title,
  placeholder,
  onChange,
  onCommit,
  onClose,
}: {
  value: string;
  title?: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  onClose: () => void;
}) {
  const [local, setLocal] = useState(value);
  const [rewriteMode, setRewriteMode] = useState(false);
  const [rewriteResult, setRewriteResult] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const initialValueRef = useRef(value);
  const localRef = useRef(local);

  useEffect(() => {
    localRef.current = local;
  }, [local]);

  useEffect(() => {
    if (rewriteMode) return;
    const node = textareaRef.current;
    if (!node) return;
    node.focus();
    const length = node.value.length;
    node.setSelectionRange(length, length);
  }, [rewriteMode]);

  const handleSaveAndClose = useCallback(() => {
    const next = localRef.current;
    if (next !== initialValueRef.current) {
      onChange(next);
      onCommit?.(next);
    }
    onClose();
  }, [onChange, onClose, onCommit]);

  useEscapeOverlay(() => {
    handleSaveAndClose();
    return true;
  }, true);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || "Edit content"}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm max-md:pt-[max(1.5rem,env(safe-area-inset-top))] max-md:pb-[max(1rem,env(safe-area-inset-bottom))]"
      onClick={(event) => {
        if (event.target === event.currentTarget) handleSaveAndClose();
      }}
    >
      <div className="flex h-[min(85dvh,46rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold">{title || "Edit content"}</h3>
            <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
              ~{estimateTokens(local).toLocaleString()} tokens
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {rewriteMode ? (
              <>
                <button
                  type="button"
                  onClick={() => setRewriteMode(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <ArrowLeft size="0.75rem" />
                  Back
                </button>
                <button
                  type="button"
                  disabled={!rewriteResult}
                  onClick={() => {
                    if (!rewriteResult) return;
                    setLocal(rewriteResult);
                    setRewriteMode(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-violet-500 px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                >
                  <Check size="0.75rem" />
                  Apply
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setRewriteResult("");
                    setRewriteMode(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/35 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-300 transition-colors hover:bg-violet-500/20"
                >
                  <Sparkles size="0.75rem" />
                  Rewrite
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndClose}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                >
                  Done
                </button>
              </>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden p-4">
          {rewriteMode ? (
            <MagicRewritePanel value={local} onResultChange={setRewriteResult} />
          ) : (
            <textarea
              ref={textareaRef}
              value={local}
              placeholder={placeholder}
              onChange={(event) => setLocal(event.target.value)}
              onKeyDown={(event) => insertTabAtCursor(event, local, setLocal)}
              className="h-full w-full resize-none rounded-xl bg-[var(--secondary)] p-3.5 text-sm leading-relaxed ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            />
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ExpandableTextarea({
  value,
  onChange,
  onBlur,
  onCommit,
  rows = 4,
  placeholder,
  title,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  onCommit?: (value: string) => void;
  rows?: number;
  placeholder?: string;
  title?: string;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="relative">
      <textarea
        value={value}
        rows={rows}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        onKeyDown={(event) => insertTabAtCursor(event, value, onChange)}
        className="w-full min-w-0 resize-y rounded-xl bg-[var(--secondary)] px-3 py-2.5 pr-9 text-xs leading-relaxed ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
      />
      <button
        type="button"
        onClick={() => setExpanded(true)}
        aria-label={title ? `Expand: ${title}` : "Expand editor"}
        title="Expand editor"
        className="absolute right-2 top-2 rounded-md p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
      >
        <Maximize2 size="0.75rem" />
      </button>
      {expanded && (
        <ExpandedContentModal
          value={value}
          title={title}
          placeholder={placeholder}
          onChange={onChange}
          onCommit={onCommit}
          onClose={() => setExpanded(false)}
        />
      )}
    </div>
  );
}
