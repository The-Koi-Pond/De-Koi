import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Loader2, RefreshCw, Search } from "lucide-react";
import { MODEL_LISTS } from "../../../../../engine/contracts/constants/model-lists";
import type { APIProvider } from "../../../../../engine/contracts/types/connection";
import { cn } from "../../../../../shared/lib/utils";
import {
  mergeConnectionModels,
  selectConnectionModel,
  type ConnectionModelMetadata,
  type MergedConnectionModel,
} from "../../lib/connection-model-selection";
import { formatTokenCount } from "./connection-editor-helpers";

interface ModelPickerFieldProps {
  provider: APIProvider;
  model: string;
  remoteModels: ConnectionModelMetadata[];
  fetchPending: boolean;
  fetchMessage: string | null;
  fetchError: string | null;
  onFetchModels: () => Promise<void>;
  onSelectModel: (selection: { modelId: string; maxContext: number | null; maxTokensOverride: number | null }) => void;
  onManualModelChange: (nextModel: string) => void;
}

interface PopoverRect {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placedAbove: boolean;
}

export function ModelPickerField({
  provider,
  model,
  remoteModels,
  fetchPending,
  fetchMessage,
  fetchError,
  onFetchModels,
  onSelectModel,
  onManualModelChange,
}: ModelPickerFieldProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [popoverRect, setPopoverRect] = useState<PopoverRect | null>(null);

  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const knownModels = useMemo<ConnectionModelMetadata[]>(
    () =>
      (MODEL_LISTS[provider] ?? []).map((item) => ({
        id: item.id,
        name: item.name,
        context: item.context || null,
        maxOutput: item.maxOutput || null,
      })),
    [provider],
  );

  const allModels = useMemo(() => mergeConnectionModels(remoteModels, knownModels), [remoteModels, knownModels]);

  const selectedMeta = useMemo(() => allModels.find((entry) => entry.id === model) ?? null, [allModels, model]);

  const filteredModels = useMemo(() => {
    const query = search.trim().toLowerCase();
    const baseList: MergedConnectionModel[] =
      provider === "custom"
        ? remoteModels.map((entry) => ({
            id: entry.id,
            name: entry.name || entry.id,
            context: entry.context ?? null,
            maxOutput: entry.maxOutput ?? null,
            isRemote: true,
            fallback: entry.fallback,
          }))
        : allModels;

    if (!query) return baseList;
    return baseList.filter(
      (entry) => entry.id.toLowerCase().includes(query) || entry.name.toLowerCase().includes(query),
    );
  }, [allModels, provider, remoteModels, search]);

  const computePopoverPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const navEl = document.querySelector('nav[aria-label="Main navigation"]');
    const navRect = navEl?.getBoundingClientRect();
    const bottomLimit =
      navRect && navRect.height > 0 && navRect.top > window.innerHeight / 2
        ? Math.min(window.innerHeight - 12, navRect.top - 8)
        : window.innerHeight - 12;
    const topLimit = 8;
    const spaceBelow = Math.max(0, bottomLimit - rect.bottom - 6);
    const spaceAbove = Math.max(0, rect.top - topLimit - 6);
    const placedAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
    const availableSpace = placedAbove ? spaceAbove : spaceBelow;
    const maxHeight = Math.min(340, Math.max(120, availableSpace));
    const clampedMaxHeight = Math.min(maxHeight, Math.max(96, bottomLimit - topLimit));
    const rawTop = placedAbove ? rect.top - clampedMaxHeight - 6 : rect.bottom + 6;
    const top = Math.max(topLimit, Math.min(bottomLimit - clampedMaxHeight, rawTop));
    setPopoverRect({
      top,
      left: rect.left,
      width: rect.width,
      maxHeight: clampedMaxHeight,
      placedAbove,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPopoverRect(null);
      return;
    }
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      if (window.innerHeight - rect.bottom < 240 && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest" });
      }
    }
    computePopoverPosition();
  }, [open, computePopoverPosition]);

  useEffect(() => {
    if (!open) return;
    const handleReposition = () => computePopoverPosition();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setSearch("");
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
      setSearch("");
    };
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open, computePopoverPosition]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open]);

  const handleChoose = (entry: MergedConnectionModel) => {
    const picked = selectConnectionModel(entry);
    onSelectModel({
      modelId: picked.modelId,
      maxContext: picked.maxContext,
      maxTokensOverride: picked.maxTokensOverride,
    });
    setSearch(picked.searchQuery);
    setOpen(false);
  };

  const handleFetchClick = async () => {
    await onFetchModels();
    requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const displayLabel = selectedMeta ? `${selectedMeta.name} (${selectedMeta.id})` : model ? model : "Select a model…";

  const fetchButtonLabel = provider === "openai_chatgpt" ? "Fetch ChatGPT Models" : "Fetch Models from API";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--foreground)]">Model</span>
        <button
          type="button"
          disabled={fetchPending}
          onClick={() => void handleFetchClick()}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
        >
          {fetchPending ? (
            <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw size="0.75rem" aria-hidden="true" />
          )}
          {fetchButtonLabel}
        </button>
      </div>

      <div ref={triggerRef} className="relative">
        {open ? (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--ring)] bg-[var(--background)] px-3 py-2 ring-1 ring-[var(--ring)]">
            <Search size="0.875rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search models…"
              className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setSearch("");
              }}
              className="text-xs font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
            >
              Done
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]/40"
          >
            <span className={cn("min-w-0 flex-1 truncate", !model && "text-[var(--muted-foreground)]")}>
              {displayLabel}
            </span>
            <ChevronDown size="0.875rem" className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
          </button>
        )}
      </div>

      {open &&
        popoverRect &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              top: popoverRect.top,
              left: popoverRect.left,
              width: popoverRect.width,
              maxHeight: popoverRect.maxHeight,
            }}
            className="fixed z-[96] flex flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--popover)] text-[var(--popover-foreground)] shadow-2xl"
          >
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)]/60 bg-[var(--card)] px-3 py-2 text-[0.6875rem]">
              <button
                type="button"
                disabled={fetchPending}
                onClick={() => void handleFetchClick()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--secondary)] px-2 py-1 font-medium text-[var(--foreground)] hover:bg-[var(--accent)] disabled:opacity-50"
              >
                {fetchPending ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw size="0.75rem" aria-hidden="true" />
                )}
                {fetchButtonLabel}
              </button>
              <span className="text-[var(--muted-foreground)]">{filteredModels.length} available</span>
            </div>

            {(fetchError || fetchMessage) && (
              <div
                className={cn(
                  "shrink-0 border-b border-[var(--border)]/40 px-3 py-1.5 text-[0.6875rem]",
                  fetchError
                    ? "bg-[var(--destructive)]/10 text-[var(--destructive)]"
                    : "text-[var(--muted-foreground)]",
                )}
              >
                {fetchError ?? fetchMessage}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
              {provider === "custom" ? (
                <div className="flex flex-col gap-2">
                  {filteredModels.length === 0 ? (
                    <p className="px-2 py-2 text-xs text-[var(--muted-foreground)]">
                      {remoteModels.length === 0
                        ? "No models fetched yet. Click Fetch Models from API or enter an exact model name below."
                        : "No fetched models match your search."}
                    </p>
                  ) : (
                    filteredModels.map((entry) => {
                      const isCurrent = entry.id === model;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => handleChoose(entry)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                            isCurrent ? "bg-[var(--primary)]/15 text-[var(--foreground)]" : "hover:bg-[var(--accent)]",
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-[var(--foreground)]">{entry.name}</p>
                            {entry.name !== entry.id && (
                              <p className="truncate font-mono text-[0.625rem] text-[var(--muted-foreground)]">
                                {entry.id}
                              </p>
                            )}
                          </div>
                          {isCurrent && <Check size="0.8125rem" className="shrink-0 text-[var(--primary)]" />}
                        </button>
                      );
                    })
                  )}

                  <div className="border-t border-[var(--border)]/50 px-1 pt-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                        Exact model name
                      </span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={model}
                          onChange={(event) => onManualModelChange(event.target.value)}
                          placeholder="e.g. llama3.1:8b"
                          className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 font-mono text-xs text-[var(--foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            setSearch("");
                          }}
                          className="rounded-md bg-[var(--primary)] px-2.5 py-1.5 text-xs font-semibold text-[var(--primary-foreground)]"
                        >
                          Done
                        </button>
                      </div>
                    </label>
                  </div>
                </div>
              ) : filteredModels.length === 0 ? (
                <div className="space-y-2 p-2">
                  <p className="text-xs text-[var(--muted-foreground)]">No models match your search.</p>
                  {search.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        onManualModelChange(search.trim());
                        setSearch("");
                        setOpen(false);
                      }}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-1.5 text-left text-xs font-medium text-[var(--foreground)] hover:bg-[var(--accent)]"
                    >
                      Use &ldquo;{search.trim()}&rdquo;
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {filteredModels.map((entry) => {
                    const isCurrent = entry.id === model;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => handleChoose(entry)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                          isCurrent ? "bg-[var(--primary)]/15 text-[var(--foreground)]" : "hover:bg-[var(--accent)]",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-medium text-[var(--foreground)]">{entry.name}</span>
                            {entry.isRemote && (
                              <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[0.5625rem] font-semibold uppercase text-emerald-400">
                                {entry.fallback ? "Fallback" : "API"}
                              </span>
                            )}
                          </div>
                          <p className="truncate text-[0.625rem] text-[var(--muted-foreground)]">
                            <span className="font-mono">{entry.id}</span>
                            {entry.context ? ` · ${formatTokenCount(entry.context)} ctx` : ""}
                            {entry.maxOutput ? ` · ${formatTokenCount(entry.maxOutput)} out` : ""}
                          </p>
                        </div>
                        {isCurrent && <Check size="0.8125rem" className="shrink-0 text-[var(--primary)]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {provider !== "custom" && (
        <input
          type="text"
          value={model}
          onChange={(event) => onManualModelChange(event.target.value)}
          placeholder="Or type model ID directly…"
          aria-label="Manual model ID"
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)]"
        />
      )}

      {selectedMeta && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-[var(--secondary)]/50 px-3 py-1.5 text-[0.6875rem] text-[var(--muted-foreground)]">
          <span>
            Context: <strong className="text-[var(--foreground)]">{formatTokenCount(selectedMeta.context)}</strong>
          </span>
          <span>
            Max Output: <strong className="text-[var(--foreground)]">{formatTokenCount(selectedMeta.maxOutput)}</strong>
          </span>
        </div>
      )}
    </div>
  );
}
