import { ArrowLeft, Check, Minimize2, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useEscapeOverlay } from "../../hooks/use-escape-overlay";
import { MagicRewritePanel } from "./MagicRewritePanel";

interface ExpandedTextareaProps {
  open: boolean;
  onClose: () => void;
  title: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function ExpandedTextarea({ open, onClose, title, value, onChange, placeholder }: ExpandedTextareaProps) {
  const [local, setLocal] = useState(value);
  const [magicRewriteMode, setMagicRewriteMode] = useState(false);
  const [magicRewriteResult, setMagicRewriteResult] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const localRef = useRef(local);
  const onChangeRef = useRef(onChange);
  const onCloseRef = useRef(onClose);
  const magicRewriteModeRef = useRef(magicRewriteMode);

  localRef.current = local;
  onChangeRef.current = onChange;
  onCloseRef.current = onClose;
  magicRewriteModeRef.current = magicRewriteMode;

  useEffect(() => {
    if (!open) {
      setMagicRewriteMode(false);
      setMagicRewriteResult("");
      return;
    }
    setLocal(value);
  }, [open, value]);

  useEffect(() => {
    if (open && !magicRewriteMode) {
      textareaRef.current?.focus();
    }
  }, [open, magicRewriteMode]);

  const commitAndClose = useCallback(() => {
    onChangeRef.current(localRef.current);
    onCloseRef.current();
  }, []);

  const handleEscape = useCallback(() => {
    if (magicRewriteModeRef.current) {
      return true;
    }
    commitAndClose();
    return true;
  }, [commitAndClose]);

  useEscapeOverlay(handleEscape, open);

  const handleApplyRewrite = () => {
    if (!magicRewriteResult) return;
    setLocal(magicRewriteResult);
    onChange(magicRewriteResult);
    setMagicRewriteMode(false);
    setMagicRewriteResult("");
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={magicRewriteMode ? "Magic Rewrite" : title}
      className="fixed inset-0 z-[100] flex flex-col bg-[var(--background)]/95 backdrop-blur-sm max-md:pt-[env(safe-area-inset-top)]"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3 sm:px-6">
        <h2 className="min-w-0 truncate text-sm font-semibold text-[var(--foreground)]">
          {magicRewriteMode ? "Magic Rewrite" : title}
        </h2>

        <div className="flex shrink-0 items-center gap-2">
          {magicRewriteMode ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setMagicRewriteMode(false);
                  setMagicRewriteResult("");
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                <ArrowLeft size="0.875rem" aria-hidden="true" />
                Back
              </button>
              <button
                type="button"
                onClick={handleApplyRewrite}
                disabled={!magicRewriteResult}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Check size="0.875rem" aria-hidden="true" />
                Apply
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setMagicRewriteResult("");
                  setMagicRewriteMode(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-200 transition-colors hover:bg-violet-500/20"
              >
                <Sparkles size="0.875rem" aria-hidden="true" />
                Rewrite
              </button>
              <button
                type="button"
                onClick={commitAndClose}
                aria-label="Collapse"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                <Minimize2 size="0.875rem" aria-hidden="true" />
                <span className="max-md:hidden">Collapse</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden p-4 sm:p-6">
        {magicRewriteMode ? (
          <MagicRewritePanel value={local} onResultChange={setMagicRewriteResult} />
        ) : (
          <textarea
            ref={textareaRef}
            value={local}
            onChange={(event) => setLocal(event.target.value)}
            placeholder={placeholder}
            className="h-full w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-sm leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end border-t border-[var(--border)] px-4 py-2 text-xs text-[var(--muted-foreground)] sm:px-6">
        {local.length} characters
      </div>
    </div>,
    document.body,
  );
}
