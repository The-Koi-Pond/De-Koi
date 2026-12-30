import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  GripVertical,
  Pencil,
  Plus,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { boolish } from "../../../../engine/generation/runtime-records";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { cn } from "../../../../shared/lib/utils";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  useCreateRegexScript,
  useDeleteRegexScript,
  useRegexScripts,
  useReorderRegexScripts,
  useSetRegexScriptEnabled,
  type RegexScriptRow,
} from "../hooks/use-regex-scripts";
import { regexScriptTargetCharacterIds } from "../lib/regex-script-filter";
import {
  formatRegexScriptImportResult,
  parseRegexScriptImportPayloads,
  reconcileRegexScriptImportPendingSignatures,
  writeRegexScriptImportPayloads,
} from "../lib/regex-script-import";

interface RegexScriptsSectionProps {
  title?: string;
  description?: string;
  defaultOpen?: boolean;
  className?: string;
}

function scopeLabel(script: RegexScriptRow): string {
  const targetIds = regexScriptTargetCharacterIds(script);
  if (targetIds.length === 0) return "Global";
  if (targetIds.length === 1) return "1 char";
  return `${targetIds.length} chars`;
}

export function RegexScriptsSection({
  title = "Regex Scripts",
  description,
  defaultOpen = false,
  className,
}: RegexScriptsSectionProps) {
  const { data: scripts, isLoading } = useRegexScripts();
  const createScript = useCreateRegexScript();
  const deleteScript = useDeleteRegexScript();
  const reorderScripts = useReorderRegexScripts();
  const enabledToggle = useSetRegexScriptEnabled();

  const regexDetailId = useUIStore((s) => s.regexDetailId);
  const openRegexDetail = useUIStore((s) => s.openRegexDetail);

  const [open, setOpen] = useState(defaultOpen);
  const [importing, setImporting] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [optimisticOrder, setOptimisticOrder] = useState<string[] | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingImportSignaturesRef = useRef(new Set<string>());

  useEffect(() => {
    setOptimisticOrder(null);
    if (scripts) {
      reconcileRegexScriptImportPendingSignatures(pendingImportSignaturesRef.current, scripts);
    }
  }, [scripts]);

  const orderedScripts = useMemo(() => {
    const base = [...(scripts ?? [])].sort((a, b) => (a.order ?? a.sortOrder ?? 0) - (b.order ?? b.sortOrder ?? 0));
    if (!optimisticOrder) return base;
    const byId = new Map(base.map((script) => [script.id, script]));
    const result: RegexScriptRow[] = [];
    for (const id of optimisticOrder) {
      const found = byId.get(id);
      if (found) {
        result.push(found);
        byId.delete(id);
      }
    }
    for (const remaining of byId.values()) {
      result.push(remaining);
    }
    return result;
  }, [optimisticOrder, scripts]);

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    setImporting(true);
    try {
      const allPayloads = [];
      for (const file of files) {
        const text = await file.text();
        const parsed = JSON.parse(text) as unknown;
        allPayloads.push(...parseRegexScriptImportPayloads(parsed));
      }

      const result = await writeRegexScriptImportPayloads({
        payloads: allPayloads,
        existingScripts: scripts ?? [],
        pendingSignatures: pendingImportSignaturesRef.current,
        create: (payload) => createScript.mutateAsync(payload),
      });

      toast.success(formatRegexScriptImportResult(result));
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't import regex scripts." }));
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async (script: RegexScriptRow) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Regex Script",
      message: `Delete "${script.name}"? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;
    try {
      await deleteScript.mutateAsync(script.id);
      toast.success(`Deleted "${script.name}".`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete regex script. Try again." }));
    }
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, scriptId: string) => {
    setDraggedId(scriptId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", scriptId);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    if (!draggedId || draggedId === targetId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTargetId !== targetId) setDropTargetId(targetId);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, targetId: string) => {
    event.preventDefault();
    const sourceId = draggedId || event.dataTransfer.getData("text/plain");
    setDraggedId(null);
    setDropTargetId(null);
    if (!sourceId || sourceId === targetId) return;

    const currentIds = orderedScripts.map((script) => script.id);
    const fromIndex = currentIds.indexOf(sourceId);
    const toIndex = currentIds.indexOf(targetId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

    const nextIds = [...currentIds];
    const [moved] = nextIds.splice(fromIndex, 1);
    nextIds.splice(toIndex, 0, moved!);

    setOptimisticOrder(nextIds);
    reorderScripts.mutate(nextIds, {
      onError: () => {
        setOptimisticOrder(null);
        toast.error("Couldn't reorder regex scripts. Try again.");
      },
    });
  };

  const handleDragEnd = () => {
    setDraggedId(null);
    setDropTargetId(null);
  };

  return (
    <section className={cn("min-w-0 space-y-2", className)}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        className="hidden"
        onChange={(event) => void handleImportFile(event)}
      />

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
        >
          {open ? (
            <ChevronDown size="0.8125rem" className="shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight size="0.8125rem" className="shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{title}</span>
          <span className="rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
            {orderedScripts.length}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            title="Import regex scripts (.json)"
            aria-label="Import regex scripts (.json)"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
          >
            <Download size="0.75rem" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => openRegexDetail("__new__")}
            title="New regex script"
            aria-label="New regex script"
            className="flex h-7 items-center gap-1 rounded-md bg-[var(--primary)] px-2 text-[0.6875rem] font-medium text-[var(--primary-foreground)] transition-colors hover:brightness-110"
          >
            <Plus size="0.75rem" aria-hidden="true" />
            <span>New</span>
          </button>
        </div>
      </div>

      {description && open && (
        <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">{description}</p>
      )}

      {open && (
        <div className="min-w-0 space-y-1.5">
          {isLoading ? (
            <p className="py-3 text-center text-xs text-[var(--muted-foreground)]">Loading regex scripts...</p>
          ) : orderedScripts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-3 text-center text-xs text-[var(--muted-foreground)]">
              No regex scripts yet.
            </p>
          ) : (
            orderedScripts.map((script) => {
              const pendingEnabled = enabledToggle.pendingEnabledById.get(script.id);
              const effectiveEnabled = pendingEnabled ?? boolish(script.enabled, false);
              const isBusy = pendingEnabled !== undefined;
              const isSelected = regexDetailId === script.id;
              const hasAi = Array.isArray(script.placement) && script.placement.includes("ai_output");
              const hasUser = Array.isArray(script.placement) && script.placement.includes("user_input");

              return (
                <div
                  key={script.id}
                  draggable
                  onDragStart={(event) => handleDragStart(event, script.id)}
                  onDragOver={(event) => handleDragOver(event, script.id)}
                  onDrop={(event) => handleDrop(event, script.id)}
                  onDragEnd={handleDragEnd}
                  className={cn(
                    "group flex min-w-0 flex-wrap items-center gap-2 rounded-xl border px-2 py-2 transition-colors sm:flex-nowrap",
                    isSelected
                      ? "border-[var(--primary)]/50 bg-[var(--primary)]/10"
                      : "border-[var(--border)]/60 bg-[var(--card)]/60 hover:bg-[var(--accent)]/60",
                    draggedId === script.id && "opacity-45",
                    dropTargetId === script.id && "border-[var(--primary)] ring-1 ring-[var(--primary)]/40",
                  )}
                >
                  <span
                    title="Drag to reorder"
                    aria-hidden="true"
                    className="flex shrink-0 cursor-grab items-center text-[var(--muted-foreground)] active:cursor-grabbing"
                  >
                    <GripVertical size="0.875rem" />
                  </span>

                  <button type="button" onClick={() => openRegexDetail(script.id)} className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-medium text-[var(--foreground)]">{script.name}</span>
                      {hasAi && (
                        <span className="rounded bg-[var(--primary)]/15 px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--primary)]">
                          AI
                        </span>
                      )}
                      {hasUser && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[0.625rem] font-medium text-emerald-400">
                          User
                        </span>
                      )}
                      <span className="rounded bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
                        {scopeLabel(script)}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[0.6875rem] text-[var(--muted-foreground)]">
                      /{script.findRegex}/{script.flags}
                    </p>
                  </button>

                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-pressed={effectiveEnabled}
                      aria-label={`${effectiveEnabled ? "Disable" : "Enable"} ${script.name}`}
                      title={effectiveEnabled ? "Disable script" : "Enable script"}
                      onClick={() => enabledToggle.setEnabled({ id: script.id, enabled: !effectiveEnabled })}
                      className={cn(
                        "rounded p-1 transition-colors disabled:opacity-50",
                        effectiveEnabled
                          ? "text-[var(--primary)] hover:bg-[var(--primary)]/15"
                          : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)]",
                      )}
                    >
                      {effectiveEnabled ? (
                        <ToggleRight size="1.125rem" aria-hidden="true" />
                      ) : (
                        <ToggleLeft size="1.125rem" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openRegexDetail(script.id)}
                      title={`Edit ${script.name}`}
                      aria-label={`Edit ${script.name}`}
                      className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
                    >
                      <Pencil size="0.75rem" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(script)}
                      title={`Delete ${script.name}`}
                      aria-label={`Delete ${script.name}`}
                      className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                    >
                      <Trash2 size="0.75rem" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
