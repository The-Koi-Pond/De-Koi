import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import {
  Ban,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Copy,
  GripVertical,
  Lock,
  SlidersHorizontal,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import type { LorebookEntry, LorebookFolder } from "../../../../../engine/contracts/types/lorebook";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import {
  useCreateLorebookEntry,
  useDeleteLorebookEntry,
  useDuplicateLorebookEntry,
  useUpdateLorebookEntry,
} from "../../hooks/use-lorebooks";
import { estimateTokens } from "../shared/LorebookFormFields";
import { LorebookEntryDrawer } from "./LorebookEntryDrawer";
import { CompactNumber, CompactSelect, MobileNumber, MobileSelect } from "./LorebookEntryRowControls";
import {
  deriveStatus,
  getNextStatus,
  STATUS_DESCRIPTION,
  STATUS_DOT_CLASS,
  STATUS_LABEL,
  statusToFlags,
  type EntryStatus,
} from "./lorebook-entry-row-status";

const DESKTOP_POSITION_OPTIONS = [
  { value: "0", label: "↑Char" },
  { value: "1", label: "↓Char" },
  { value: "2", label: "@Depth" },
] as const;

const MOBILE_POSITION_OPTIONS = [
  { value: "0", label: "↑Char (Before)" },
  { value: "1", label: "↓Char (After)" },
  { value: "2", label: "@Depth" },
] as const;

function buildEntryRestorePayload(entry: LorebookEntry, lorebookId: string) {
  return {
    lorebookId,
    name: entry.name,
    content: entry.content,
    description: entry.description,
    sourceChatId: entry.sourceChatId ?? null,
    sourceMessageId: entry.sourceMessageId ?? null,
    keys: entry.keys,
    secondaryKeys: entry.secondaryKeys,
    enabled: entry.enabled,
    constant: entry.constant,
    selective: entry.selective,
    selectiveLogic: entry.selectiveLogic,
    probability: entry.probability,
    scanDepth: entry.scanDepth,
    matchWholeWords: entry.matchWholeWords,
    caseSensitive: entry.caseSensitive,
    useRegex: entry.useRegex,
    characterFilterMode: entry.characterFilterMode,
    characterFilterIds: entry.characterFilterIds,
    characterTagFilterMode: entry.characterTagFilterMode,
    characterTagFilters: entry.characterTagFilters,
    generationTriggerFilterMode: entry.generationTriggerFilterMode,
    generationTriggerFilters: entry.generationTriggerFilters,
    additionalMatchingSources: entry.additionalMatchingSources,
    position: entry.position,
    depth: entry.depth,
    order: entry.order,
    ...(entry.sortOrder !== undefined ? { sortOrder: entry.sortOrder } : {}),
    role: entry.role,
    sticky: entry.sticky,
    cooldown: entry.cooldown,
    delay: entry.delay,
    ephemeral: entry.ephemeral,
    preventRecursion: entry.preventRecursion,
    excludeRecursion: entry.excludeRecursion,
    delayUntilRecursion: entry.delayUntilRecursion,
    group: entry.group,
    groupWeight: entry.groupWeight,
    groupOverride: entry.groupOverride,
    useGroupScoring: entry.useGroupScoring,
    folderId: entry.folderId,
    locked: entry.locked,
    excludeFromVectorization: entry.excludeFromVectorization ?? false,
    tag: entry.tag,
    relationships: entry.relationships,
    dynamicState: entry.dynamicState,
    activationConditions: entry.activationConditions,
    schedule: entry.schedule,
    ...(entry.embedding !== undefined ? { embedding: entry.embedding } : {}),
    ...(entry.embeddingModel !== undefined ? { embeddingModel: entry.embeddingModel } : {}),
    ...(entry.embeddingConnectionId !== undefined ? { embeddingConnectionId: entry.embeddingConnectionId } : {}),
    ...(entry.embeddingUpdatedAt !== undefined ? { embeddingUpdatedAt: entry.embeddingUpdatedAt } : {}),
  };
}

export function LorebookEntryRow({
  entry,
  lorebookId,
  isExpanded,
  onToggleExpand,
  characters,
  characterTags,
  folders,
  draggable,
  isDragging,
  onDragHandleMouseDown,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  selectionMode = false,
  isSelected = false,
  onToggleSelected,
  previewMatch,
}: {
  entry: LorebookEntry;
  lorebookId: string;
  isExpanded: boolean;
  onToggleExpand: () => void;
  characters: Array<{ id: string; name: string; tags: string[] }>;
  characterTags: string[];
  folders: LorebookFolder[];
  draggable: boolean;
  isDragging: boolean;
  onDragHandleMouseDown: () => void;
  onDragStart: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDragOver: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDrop: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelected?: () => void;
  previewMatch?: "matched" | "constant";
}) {
  const updateEntry = useUpdateLorebookEntry();
  const duplicateEntry = useDuplicateLorebookEntry();
  const deleteEntry = useDeleteLorebookEntry();
  const createEntry = useCreateLorebookEntry();

  const [localEnabled, setLocalEnabled] = useState(entry.enabled);
  const [localStatus, setLocalStatus] = useState<EntryStatus>(() => deriveStatus(entry));
  const [localPosition, setLocalPosition] = useState(entry.position);
  const [localDepth, setLocalDepth] = useState(entry.depth);
  const [localOrder, setLocalOrder] = useState(entry.order);
  const [localProbability, setLocalProbability] = useState(entry.probability ?? 100);
  const [localName, setLocalName] = useState(entry.name);
  const [localUseRegex, setLocalUseRegex] = useState(entry.useRegex);
  const [localFolderId, setLocalFolderId] = useState<string | null>(entry.folderId ?? null);

  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [vectorTipOpen, setVectorTipOpen] = useState(false);

  const editingNameRef = useRef(false);
  const cancelNameBlurRef = useRef(false);
  const mobileControlsRef = useRef<HTMLDivElement>(null);
  const vectorTipRef = useRef<HTMLDivElement>(null);
  const vectorOpenedPassivelyRef = useRef(false);

  const derivedStatus = deriveStatus(entry);

  useEffect(() => {
    setLocalEnabled(entry.enabled);
  }, [entry.id, entry.enabled]);

  useEffect(() => {
    setLocalStatus(derivedStatus);
  }, [entry.id, derivedStatus]);

  useEffect(() => {
    setLocalPosition(entry.position);
  }, [entry.id, entry.position]);

  useEffect(() => {
    setLocalDepth(entry.depth);
  }, [entry.id, entry.depth]);

  useEffect(() => {
    setLocalOrder(entry.order);
  }, [entry.id, entry.order]);

  useEffect(() => {
    setLocalProbability(entry.probability ?? 100);
  }, [entry.id, entry.probability]);

  useEffect(() => {
    if (!editingNameRef.current) {
      setLocalName(entry.name);
    }
  }, [entry.id, entry.name]);

  useEffect(() => {
    setLocalUseRegex(entry.useRegex);
  }, [entry.id, entry.useRegex]);

  useEffect(() => {
    setLocalFolderId(entry.folderId ?? null);
  }, [entry.id, entry.folderId]);

  useEffect(() => {
    if (!mobileControlsOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!mobileControlsRef.current?.contains(event.target as Node)) {
        setMobileControlsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileControlsOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileControlsOpen]);

  useEffect(() => {
    if (!vectorTipOpen) {
      vectorOpenedPassivelyRef.current = false;
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (!vectorTipRef.current?.contains(event.target as Node)) {
        setVectorTipOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setVectorTipOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [vectorTipOpen]);

  const folderOptions = useMemo(
    () => [{ value: "", label: "No folder" }, ...folders.map((folder) => ({ value: folder.id, label: folder.name }))],
    [folders],
  );

  const tokenEstimate = useMemo(() => estimateTokens(entry.content), [entry.content]);

  const vectorStatus = useMemo(() => {
    if (entry.excludeFromVectorization) {
      return {
        kind: "excluded" as const,
        label: "Excluded from vectorization",
        detail: "Semantic embeddings are skipped for this entry. Keyword matching still runs.",
      };
    }
    if (Array.isArray(entry.embedding) && entry.embedding.length > 0) {
      const modelNote = entry.embeddingModel ? `Model: ${entry.embeddingModel}.` : "Embedding stored.";
      return {
        kind: "vectorized" as const,
        label: "Vectorized",
        detail: `${modelNote} Ready for semantic matching.`,
      };
    }
    return {
      kind: "unvectorized" as const,
      label: "Not vectorized",
      detail: "No semantic embedding stored yet.",
    };
  }, [entry.excludeFromVectorization, entry.embedding, entry.embeddingModel]);

  const handleToggleEnabled = () => {
    const prev = localEnabled;
    const next = !prev;
    setLocalEnabled(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, enabled: next },
      {
        onError: (error) => {
          setLocalEnabled(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update entry. Try again." }));
        },
      },
    );
  };

  const handleToggleRegex = () => {
    const prev = localUseRegex;
    const next = !prev;
    setLocalUseRegex(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, useRegex: next },
      {
        onError: (error) => {
          setLocalUseRegex(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update regex setting. Try again." }));
        },
      },
    );
  };

  const handleCycleStatus = () => {
    const prev = localStatus;
    const next = getNextStatus(prev);
    setLocalStatus(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, ...statusToFlags(next) },
      {
        onError: (error) => {
          setLocalStatus(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update entry status. Try again." }));
        },
      },
    );
  };

  const handleCommitName = () => {
    editingNameRef.current = false;
    if (cancelNameBlurRef.current) {
      cancelNameBlurRef.current = false;
      setLocalName(entry.name);
      return;
    }
    const trimmed = localName.trim();
    if (!trimmed) {
      setLocalName(entry.name);
      return;
    }
    if (trimmed === entry.name) {
      if (localName !== trimmed) setLocalName(trimmed);
      return;
    }
    const prev = entry.name;
    setLocalName(trimmed);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, name: trimmed },
      {
        onError: (error) => {
          setLocalName(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't rename entry. Try again." }));
        },
      },
    );
  };

  const handlePositionChange = (rawValue: string) => {
    const next = parseInt(rawValue, 10);
    if (Number.isNaN(next) || next === localPosition) return;
    const prev = localPosition;
    setLocalPosition(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, position: next },
      {
        onError: (error) => {
          setLocalPosition(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update position. Try again." }));
        },
      },
    );
  };

  const handleDepthCommit = (next: number) => {
    const prev = localDepth;
    setLocalDepth(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, depth: next },
      {
        onError: (error) => {
          setLocalDepth(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update depth. Try again." }));
        },
      },
    );
  };

  const handleOrderCommit = (next: number) => {
    const prev = localOrder;
    setLocalOrder(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, order: next },
      {
        onError: (error) => {
          setLocalOrder(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update order. Try again." }));
        },
      },
    );
  };

  const handleProbabilityCommit = (next: number) => {
    const prev = localProbability;
    setLocalProbability(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, probability: next === 100 ? null : next },
      {
        onError: (error) => {
          setLocalProbability(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't update probability. Try again." }));
        },
      },
    );
  };

  const handleFolderChange = (rawValue: string) => {
    const next = rawValue === "" ? null : rawValue;
    if (next === localFolderId) return;
    const prev = localFolderId;
    setLocalFolderId(next);
    updateEntry.mutate(
      { lorebookId, entryId: entry.id, folderId: next },
      {
        onError: (error) => {
          setLocalFolderId(prev);
          toast.error(toUserMessage(error, { fallback: "Couldn't move entry to folder. Try again." }));
        },
      },
    );
  };

  const handleDuplicate = () => {
    duplicateEntry.mutate(
      { entry },
      {
        onError: (error) => {
          toast.error(toUserMessage(error, { fallback: "Couldn't duplicate entry. Try again." }));
        },
      },
    );
  };

  const handleDelete = async () => {
    const restorePayload = buildEntryRestorePayload(entry, lorebookId);
    try {
      await deleteEntry.mutateAsync({ lorebookId, entryId: entry.id });
      toast(`Deleted "${entry.name}"`, {
        duration: 6000,
        action: {
          label: "Undo",
          onClick: () => {
            createEntry.mutate(restorePayload, {
              onError: (error) => {
                toast.error(toUserMessage(error, { fallback: "Couldn't restore entry." }));
              },
            });
          },
        },
      });
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete entry. Try again." }));
    }
  };

  return (
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn(
        "relative rounded-xl border transition-all",
        isExpanded
          ? "border-amber-400/40 bg-[var(--secondary)]/80 shadow-sm"
          : localEnabled
            ? "border-[var(--border)] bg-[var(--secondary)]/50 hover:bg-[var(--secondary)]/70"
            : "border-[var(--border)] bg-[var(--secondary)]/25 opacity-65",
        isDragging && "opacity-40",
        selectionMode && isSelected && "ring-1 ring-amber-400/60",
      )}
    >
      {previewMatch && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 w-[3px] rounded-l-xl",
            previewMatch === "constant" ? "bg-amber-400" : "bg-emerald-400",
          )}
        />
      )}

      <div className="group relative flex min-w-0 flex-wrap items-center gap-1 px-2 py-1.5 sm:gap-1.5 sm:px-2.5 md:flex-nowrap">
        <span
          onMouseDown={onDragHandleMouseDown}
          className={cn(
            "flex h-6 w-4 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)]",
            draggable
              ? "cursor-grab active:cursor-grabbing hover:text-[var(--foreground)]"
              : "cursor-default opacity-30",
          )}
          title={draggable ? "Drag to reorder entry" : undefined}
          aria-hidden="true"
        >
          <GripVertical size="0.8125rem" />
        </span>

        {selectionMode && (
          <button
            type="button"
            role="checkbox"
            aria-checked={isSelected}
            aria-label={isSelected ? `Deselect ${entry.name}` : `Select ${entry.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelected?.();
            }}
            className={cn(
              "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
              isSelected
                ? "border-amber-400 bg-amber-400 text-black"
                : "border-[var(--border)] bg-[var(--background)] text-transparent hover:border-amber-400/60",
            )}
          >
            <Check size="0.6875rem" strokeWidth={3} />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleExpand}
          aria-label={isExpanded ? `Collapse ${entry.name}` : `Expand ${entry.name}`}
          aria-expanded={isExpanded}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
        >
          <ChevronRight size="0.875rem" className={cn("transition-transform", isExpanded && "rotate-90")} />
        </button>

        <button
          type="button"
          onClick={handleToggleEnabled}
          aria-label={localEnabled ? `Disable ${entry.name}` : `Enable ${entry.name}`}
          aria-pressed={localEnabled}
          title={localEnabled ? "Disable entry" : "Enable entry"}
          className="flex h-6 shrink-0 items-center justify-center rounded-md px-0.5 transition-colors hover:bg-[var(--accent)]/60"
        >
          {localEnabled ? (
            <ToggleRight size="1.25rem" className="text-amber-400" />
          ) : (
            <ToggleLeft size="1.25rem" className="text-[var(--muted-foreground)]" />
          )}
        </button>

        <button
          type="button"
          onClick={handleToggleRegex}
          aria-pressed={localUseRegex}
          aria-label={localUseRegex ? "Disable regex key matching" : "Enable regex key matching"}
          title="Interpret keywords as regular expressions"
          className={cn(
            "shrink-0 rounded-md px-1.5 py-0.5 text-[0.625rem] font-medium transition-colors",
            localUseRegex
              ? "bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/30"
              : "bg-[var(--background)]/60 text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]",
          )}
        >
          Regex
        </button>

        <button
          type="button"
          onClick={handleCycleStatus}
          aria-label={`Activation status: ${STATUS_LABEL[localStatus]}. Click to cycle.`}
          title={`${STATUS_LABEL[localStatus]} — ${STATUS_DESCRIPTION[localStatus]}`}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--accent)]"
        >
          <span className={cn("inline-block h-2.5 w-2.5 transition-all", STATUS_DOT_CLASS[localStatus])} />
        </button>

        <input
          type="text"
          value={localName}
          aria-label="Entry name"
          onFocus={() => {
            editingNameRef.current = true;
          }}
          onChange={(event) => setLocalName(event.target.value)}
          onBlur={handleCommitName}
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              cancelNameBlurRef.current = true;
              setLocalName(entry.name);
              event.currentTarget.blur();
            }
          }}
          className="min-w-[6rem] flex-1 rounded-md bg-transparent px-1.5 py-0.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--background)]/50 focus:bg-[var(--background)] focus:outline-none focus:ring-1 focus:ring-amber-400/70 md:min-w-0"
        />

        {previewMatch && (
          <span
            className={cn(
              "inline-flex shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] font-medium",
              previewMatch === "constant"
                ? "bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/30"
                : "bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/30",
            )}
          >
            {previewMatch === "constant" ? "Always active" : "Would activate"}
          </span>
        )}

        <div ref={vectorTipRef} className="relative shrink-0" onMouseLeave={() => setVectorTipOpen(false)}>
          <button
            type="button"
            aria-label={vectorStatus.label}
            aria-expanded={vectorTipOpen}
            onMouseEnter={() => {
              if (!vectorTipOpen) vectorOpenedPassivelyRef.current = true;
              setVectorTipOpen(true);
            }}
            onFocus={() => {
              if (!vectorTipOpen) vectorOpenedPassivelyRef.current = true;
              setVectorTipOpen(true);
            }}
            onBlur={() => setVectorTipOpen(false)}
            onClick={(event) => {
              event.stopPropagation();
              if (vectorOpenedPassivelyRef.current) {
                vectorOpenedPassivelyRef.current = false;
                setVectorTipOpen(true);
                return;
              }
              setVectorTipOpen((open) => !open);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-[var(--accent)]"
          >
            {vectorStatus.kind === "excluded" ? (
              <Ban size="0.75rem" className="text-[var(--muted-foreground)]" />
            ) : vectorStatus.kind === "vectorized" ? (
              <CheckCircle2 size="0.75rem" className="text-emerald-400" />
            ) : (
              <CircleDashed size="0.75rem" className="text-[var(--muted-foreground)]/70" />
            )}
          </button>
          {vectorTipOpen && (
            <div
              role="tooltip"
              className="absolute right-0 top-full z-30 mt-1 w-52 max-w-[calc(100vw-2rem)] rounded-lg border border-[var(--border)] bg-[var(--popover)] px-2.5 py-2 text-[0.6875rem] text-[var(--popover-foreground)] shadow-xl"
            >
              <p className="font-medium">{vectorStatus.label}</p>
              <p className="mt-0.5 text-[var(--muted-foreground)]">{vectorStatus.detail}</p>
            </div>
          )}
        </div>

        <div ref={mobileControlsRef} className="relative shrink-0 md:hidden">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setMobileControlsOpen((open) => !open);
            }}
            aria-label="Entry quick settings"
            aria-expanded={mobileControlsOpen}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md transition-colors",
              mobileControlsOpen
                ? "bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/30"
                : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
            )}
          >
            <SlidersHorizontal size="0.8125rem" />
          </button>
          {mobileControlsOpen && (
            <div
              onClick={(event) => event.stopPropagation()}
              className="absolute right-0 top-full z-30 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--border)] bg-[var(--popover)] p-3 shadow-xl"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <div className="col-span-2">
                  <MobileSelect
                    label="Position"
                    value={String(localPosition)}
                    onChange={handlePositionChange}
                    options={MOBILE_POSITION_OPTIONS}
                  />
                </div>
                {localPosition === 2 && (
                  <MobileNumber label="Depth" value={localDepth} onCommit={handleDepthCommit} min={0} />
                )}
                <MobileNumber label="Order" value={localOrder} onCommit={handleOrderCommit} />
                <MobileNumber
                  label="Probability"
                  value={localProbability}
                  onCommit={handleProbabilityCommit}
                  min={0}
                  max={100}
                  suffix="%"
                />
                {folders.length > 0 && (
                  <div className="col-span-2">
                    <MobileSelect
                      label="Folder"
                      value={localFolderId ?? ""}
                      onChange={handleFolderChange}
                      options={folderOptions}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {entry.locked && (
          <span
            className="flex h-6 w-5 shrink-0 items-center justify-center text-amber-400"
            title="Locked against automatic edits"
          >
            <Lock size="0.75rem" />
          </span>
        )}

        <div className="hidden shrink-0 items-center gap-1 md:flex">
          <CompactSelect
            value={String(localPosition)}
            onChange={handlePositionChange}
            options={DESKTOP_POSITION_OPTIONS}
            title="Injection position"
          />
          {localPosition === 2 && (
            <CompactNumber
              value={localDepth}
              onCommit={handleDepthCommit}
              title="Injection depth"
              ariaLabel="Injection depth"
              prefix="@"
              min={0}
            />
          )}
          <CompactNumber
            value={localOrder}
            onCommit={handleOrderCommit}
            title="Insertion order"
            ariaLabel="Insertion order"
            prefix="#"
          />
          <CompactNumber
            value={localProbability}
            onCommit={handleProbabilityCommit}
            title="Activation probability (0–100%)"
            ariaLabel="Activation probability"
            suffix="%"
            min={0}
            max={100}
          />
          {folders.length > 0 && (
            <CompactSelect
              value={localFolderId ?? ""}
              onChange={handleFolderChange}
              options={folderOptions}
              title="Folder"
              className="max-w-[7.5rem]"
            />
          )}
        </div>

        <span
          className="hidden shrink-0 items-center rounded-md bg-[var(--background)]/60 px-1.5 py-0.5 text-[0.625rem] tabular-nums text-[var(--muted-foreground)] lg:inline-flex"
          title={`Estimated ${tokenEstimate.toLocaleString()} tokens`}
        >
          ~{tokenEstimate}t
        </span>

        <button
          type="button"
          onClick={handleDuplicate}
          disabled={duplicateEntry.isPending}
          aria-label={`Duplicate ${entry.name}`}
          title="Duplicate entry"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] opacity-0 transition-all hover:bg-[var(--accent)] hover:text-[var(--foreground)] focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 disabled:opacity-40 max-md:opacity-100"
        >
          <Copy size="0.75rem" />
        </button>

        <button
          type="button"
          onClick={() => void handleDelete()}
          disabled={deleteEntry.isPending}
          aria-label={`Delete ${entry.name}`}
          title="Delete entry"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] opacity-0 transition-all hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 disabled:opacity-40 max-md:opacity-100"
        >
          <Trash2 size="0.75rem" />
        </button>
      </div>

      {isExpanded && (
        <LorebookEntryDrawer
          entry={entry}
          lorebookId={lorebookId}
          characters={characters}
          characterTags={characterTags}
        />
      )}
    </div>
  );
}
