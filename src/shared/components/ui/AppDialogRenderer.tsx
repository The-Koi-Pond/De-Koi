import { useEffect, useRef, useState } from "react";

import { dismissActiveDialog, resolveActiveDialog } from "../../lib/app-dialogs";
import { cn } from "../../lib/utils";
import { useDialogStore, type AppDialogState } from "../../stores/dialog.store";
import { Modal } from "./Modal";

function getDialogTitle(dialog: AppDialogState): string {
  if (dialog.title) return dialog.title;
  if (dialog.kind === "alert") return "Notice";
  if (dialog.kind === "prompt") return "Input Required";
  return "Confirm Action";
}

function ActiveAppDialog({ dialog }: { dialog: AppDialogState }) {
  const [promptValue, setPromptValue] = useState(dialog.kind === "prompt" ? (dialog.defaultValue ?? "") : "");
  const [optionChecked, setOptionChecked] = useState(
    dialog.kind === "confirm-option" ? (dialog.defaultChecked ?? false) : false,
  );
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPromptValue(dialog.kind === "prompt" ? (dialog.defaultValue ?? "") : "");
    setOptionChecked(dialog.kind === "confirm-option" ? (dialog.defaultChecked ?? false) : false);
  }, [dialog]);

  useEffect(() => {
    if (dialog.kind !== "prompt") return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [dialog]);

  const confirmButtonClass = cn(
    "rounded-lg px-3.5 py-2 text-xs font-medium transition-opacity hover:opacity-90",
    dialog.tone === "destructive"
      ? "bg-[var(--destructive)] text-[var(--destructive-foreground)]"
      : "bg-[var(--primary)] text-[var(--primary-foreground)]",
  );

  const cancelButtonClass =
    "rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]";

  return (
    <Modal open onClose={dismissActiveDialog} title={getDialogTitle(dialog)} width="max-w-sm">
      {dialog.kind === "prompt" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            resolveActiveDialog(promptValue);
          }}
          className="space-y-4"
        >
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--muted-foreground)]">{dialog.message}</p>
          <input
            ref={inputRef}
            type="text"
            value={promptValue}
            placeholder={dialog.placeholder}
            onChange={(event) => setPromptValue(event.target.value)}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={dismissActiveDialog} className={cancelButtonClass}>
              {dialog.cancelLabel ?? "Cancel"}
            </button>
            <button type="submit" className={confirmButtonClass}>
              {dialog.confirmLabel ?? "Confirm"}
            </button>
          </div>
        </form>
      ) : dialog.kind === "confirm" ? (
        <div className="space-y-4">
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--muted-foreground)]">{dialog.message}</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={dismissActiveDialog} className={cancelButtonClass}>
              {dialog.cancelLabel ?? "Cancel"}
            </button>
            <button type="button" onClick={() => resolveActiveDialog(true)} className={confirmButtonClass}>
              {dialog.confirmLabel ?? "Confirm"}
            </button>
          </div>
        </div>
      ) : dialog.kind === "confirm-option" ? (
        <div className="space-y-4">
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--muted-foreground)]">{dialog.message}</p>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 p-3">
            <input
              type="checkbox"
              checked={optionChecked}
              onChange={(event) => setOptionChecked(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
            />
            <span className="min-w-0 space-y-0.5">
              <span className="block text-xs font-medium text-[var(--foreground)]">{dialog.optionLabel}</span>
              {dialog.optionDescription && (
                <span className="block text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
                  {dialog.optionDescription}
                </span>
              )}
            </span>
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={dismissActiveDialog} className={cancelButtonClass}>
              {dialog.cancelLabel ?? "Cancel"}
            </button>
            <button
              type="button"
              onClick={() => resolveActiveDialog({ confirmed: true, optionChecked })}
              className={confirmButtonClass}
            >
              {dialog.confirmLabel ?? "Confirm"}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--muted-foreground)]">{dialog.message}</p>
          <div className="flex justify-end">
            <button type="button" onClick={() => resolveActiveDialog(undefined)} className={confirmButtonClass}>
              {dialog.confirmLabel ?? "OK"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function AppDialogRenderer() {
  const dialog = useDialogStore((state) => state.dialog);
  if (!dialog) return null;
  return <ActiveAppDialog dialog={dialog} />;
}
