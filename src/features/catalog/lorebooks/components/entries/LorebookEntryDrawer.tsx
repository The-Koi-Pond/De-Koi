import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent as ReactFocusEvent } from "react";
import {
  AlignLeft,
  ChevronRight,
  Clock,
  FileText,
  Filter,
  Key,
  KeyRound,
  Layers,
  Loader2,
  MessageSquare,
  Sliders,
} from "lucide-react";
import type {
  LorebookEntry,
  LorebookFilterMode,
  LorebookMatchingSource,
  LorebookRole,
  SelectiveLogic,
} from "../../../../../engine/contracts/types/lorebook";
import { registerAppCloseGuard } from "../../../../../shared/lib/app-close-guard";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useUpdateLorebookEntry } from "../../hooks/use-lorebooks";
import {
  estimateTokens,
  ExpandableTextarea,
  FieldGroup,
  KeysEditor,
  NumberField,
  ToggleButton,
} from "../shared/LorebookFormFields";
import { deriveStatus, STATUS_DESCRIPTION, STATUS_DOT_CLASS, STATUS_LABEL } from "./lorebook-entry-row-status";

type NormalizedSelectiveLogic = Exclude<SelectiveLogic, "or">;

type DrawerDraft = {
  description: string;
  keys: string[];
  secondaryKeys: string[];
  selectiveLogic: NormalizedSelectiveLogic;
  characterFilterMode: LorebookFilterMode;
  characterFilterIds: string[];
  characterTagFilterMode: LorebookFilterMode;
  characterTagFilters: string[];
  generationTriggerFilterMode: LorebookFilterMode;
  generationTriggerFilters: string[];
  additionalMatchingSources: LorebookMatchingSource[];
  content: string;
  matchWholeWords: boolean;
  caseSensitive: boolean;
  locked: boolean;
  preventRecursion: boolean;
  excludeRecursion: boolean;
  delayUntilRecursion: boolean;
  excludeFromVectorization: boolean;
  role: LorebookRole;
  sticky: number;
  cooldown: number;
  delay: number;
  ephemeral: number;
  group: string;
  groupWeight: number;
  groupOverride: boolean;
  useGroupScoring: boolean;
  tag: string;
};

const AUTOSAVE_DEBOUNCE_MS = 850;

const SELECTIVE_LOGIC_OPTIONS: ReadonlyArray<{ value: NormalizedSelectiveLogic; label: string }> = [
  { value: "and", label: "AND ANY" },
  { value: "and_all", label: "AND ALL" },
  { value: "not", label: "NOT ANY" },
  { value: "not_all", label: "NOT ALL" },
];

const FILTER_MODE_OPTIONS: ReadonlyArray<{ value: LorebookFilterMode; label: string }> = [
  { value: "any", label: "Any" },
  { value: "include", label: "Include" },
  { value: "exclude", label: "Exclude" },
];

const GENERATION_TRIGGER_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "conversation", label: "Conversation" },
  { value: "roleplay", label: "Roleplay" },
  { value: "chat", label: "Chat" },
  { value: "continue", label: "Continue" },
  { value: "autonomous", label: "Autonomous" },
  { value: "swipe", label: "Swipe" },
  { value: "impersonate", label: "Impersonate" },
  { value: "prompt_preview", label: "Prompt Preview" },
  { value: "test_scan", label: "Test Scan" },
  { value: "lorebook_assistant", label: "Lorebook Assistant" },
];

const ADDITIONAL_MATCHING_SOURCE_OPTIONS: ReadonlyArray<{ value: LorebookMatchingSource; label: string }> = [
  { value: "character_name", label: "Character Name" },
  { value: "character_description", label: "Character Description" },
  { value: "character_personality", label: "Character Personality" },
  { value: "character_scenario", label: "Character Scenario" },
  { value: "character_tags", label: "Character Tags" },
  { value: "persona_description", label: "Persona Description" },
  { value: "persona_tags", label: "Persona Tags" },
];

const ROLE_OPTIONS: ReadonlyArray<{ value: LorebookRole; label: string }> = [
  { value: "system", label: "System" },
  { value: "user", label: "User" },
  { value: "assistant", label: "Assistant" },
];

function normalizeSelectiveLogic(logic: SelectiveLogic | undefined): NormalizedSelectiveLogic {
  if (!logic || logic === "or") return "and";
  return logic;
}

function createDraftFromEntry(entry: LorebookEntry): DrawerDraft {
  return {
    description: entry.description ?? "",
    keys: entry.keys ?? [],
    secondaryKeys: entry.secondaryKeys ?? [],
    selectiveLogic: normalizeSelectiveLogic(entry.selectiveLogic),
    characterFilterMode: entry.characterFilterMode ?? "any",
    characterFilterIds: entry.characterFilterIds ?? [],
    characterTagFilterMode: entry.characterTagFilterMode ?? "any",
    characterTagFilters: entry.characterTagFilters ?? [],
    generationTriggerFilterMode: entry.generationTriggerFilterMode ?? "any",
    generationTriggerFilters: entry.generationTriggerFilters ?? [],
    additionalMatchingSources: entry.additionalMatchingSources ?? [],
    content: entry.content ?? "",
    matchWholeWords: Boolean(entry.matchWholeWords),
    caseSensitive: Boolean(entry.caseSensitive),
    locked: Boolean(entry.locked),
    preventRecursion: Boolean(entry.preventRecursion),
    excludeRecursion: Boolean(entry.excludeRecursion),
    delayUntilRecursion: Boolean(entry.delayUntilRecursion),
    excludeFromVectorization: Boolean(entry.excludeFromVectorization),
    role: entry.role ?? "system",
    sticky: entry.sticky ?? 0,
    cooldown: entry.cooldown ?? 0,
    delay: entry.delay ?? 0,
    ephemeral: entry.ephemeral ?? 0,
    group: entry.group ?? "",
    groupWeight: entry.groupWeight ?? 100,
    groupOverride: Boolean(entry.groupOverride),
    useGroupScoring: Boolean(entry.useGroupScoring),
    tag: entry.tag ?? "",
  };
}

function draftToUpdatePayload(draft: DrawerDraft) {
  return {
    description: draft.description,
    keys: draft.keys,
    secondaryKeys: draft.secondaryKeys,
    selectiveLogic: draft.selectiveLogic,
    characterFilterMode: draft.characterFilterMode,
    characterFilterIds: draft.characterFilterIds,
    characterTagFilterMode: draft.characterTagFilterMode,
    characterTagFilters: draft.characterTagFilters,
    generationTriggerFilterMode: draft.generationTriggerFilterMode,
    generationTriggerFilters: draft.generationTriggerFilters,
    additionalMatchingSources: draft.additionalMatchingSources,
    content: draft.content,
    matchWholeWords: draft.matchWholeWords,
    caseSensitive: draft.caseSensitive,
    locked: draft.locked,
    preventRecursion: draft.preventRecursion,
    excludeRecursion: draft.excludeRecursion,
    delayUntilRecursion: draft.delayUntilRecursion,
    excludeFromVectorization: draft.excludeFromVectorization,
    role: draft.role,
    sticky: draft.sticky > 0 ? draft.sticky : null,
    cooldown: draft.cooldown > 0 ? draft.cooldown : null,
    delay: draft.delay > 0 ? draft.delay : null,
    ephemeral: draft.ephemeral > 0 ? draft.ephemeral : null,
    group: draft.group,
    groupWeight: draft.groupWeight,
    groupOverride: draft.groupOverride,
    useGroupScoring: draft.useGroupScoring,
    tag: draft.tag,
  };
}

function toggleStringItem<T extends string>(items: T[], item: T): T[] {
  return items.includes(item) ? items.filter((existing) => existing !== item) : [...items, item];
}

function FilterModeRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: LorebookFilterMode;
  onChange: (value: LorebookFilterMode) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-[0.6875rem] font-medium text-[var(--foreground)]">{label}</span>
      <div className="inline-flex rounded-lg bg-[var(--secondary)] p-0.5 ring-1 ring-[var(--border)]">
        {FILTER_MODE_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={value === option.value}
            className={cn(
              "rounded-md px-2 py-0.5 text-[0.625rem] font-medium transition-colors",
              value === option.value
                ? "bg-amber-400/20 text-amber-400"
                : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LorebookEntryDrawer({
  entry,
  lorebookId,
  characters,
  characterTags,
}: {
  entry: LorebookEntry;
  lorebookId: string;
  characters: Array<{ id: string; name: string; tags: string[] }>;
  characterTags: string[];
}) {
  const updateEntry = useUpdateLorebookEntry();
  const updateEntryRef = useRef(updateEntry);
  updateEntryRef.current = updateEntry;

  const [draft, setDraft] = useState<DrawerDraft>(() => createDraftFromEntry(entry));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const drawerRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<DrawerDraft>(draft);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const saveVersionRef = useRef(0);
  const inFlightSaveRef = useRef<Promise<void> | null>(null);
  const activeTargetRef = useRef({ lorebookId, entryId: entry.id });

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const flushSave = useCallback(async () => {
    clearDebounce();
    if (!dirtyRef.current) {
      if (inFlightSaveRef.current) await inFlightSaveRef.current;
      return;
    }

    const version = saveVersionRef.current;
    const target = activeTargetRef.current;
    const payload = draftToUpdatePayload(draftRef.current);

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);

    const run = (async () => {
      try {
        await updateEntryRef.current.mutateAsync({
          lorebookId: target.lorebookId,
          entryId: target.entryId,
          ...payload,
        });
        if (activeTargetRef.current.entryId === target.entryId && saveVersionRef.current === version) {
          dirtyRef.current = false;
          setDirty(false);
        }
      } catch (error) {
        if (activeTargetRef.current.entryId === target.entryId) {
          setSaveError(toUserMessage(error, { fallback: "Couldn't save entry changes. Try again." }));
        }
      } finally {
        if (activeTargetRef.current.entryId === target.entryId) {
          savingRef.current = false;
          setSaving(false);
        }
      }
    })();

    inFlightSaveRef.current = run;
    await run;
    if (inFlightSaveRef.current === run) {
      inFlightSaveRef.current = null;
    }
  }, [clearDebounce]);

  const updateDraft = useCallback(
    (patch: Partial<DrawerDraft>) => {
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      setDraft(next);
      saveVersionRef.current += 1;
      dirtyRef.current = true;
      setDirty(true);
      setSaveError(null);

      clearDebounce();
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void flushSave();
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [clearDebounce, flushSave],
  );

  // Flush pending edits when switching to another entry, then reset local draft.
  useEffect(() => {
    const prev = activeTargetRef.current;
    if (prev.entryId !== entry.id || prev.lorebookId !== lorebookId) {
      clearDebounce();
      if (dirtyRef.current) {
        const snapshot = draftToUpdatePayload(draftRef.current);
        updateEntryRef.current.mutate({
          lorebookId: prev.lorebookId,
          entryId: prev.entryId,
          ...snapshot,
        });
      }
      activeTargetRef.current = { lorebookId, entryId: entry.id };
      const fresh = createDraftFromEntry(entry);
      draftRef.current = fresh;
      setDraft(fresh);
      dirtyRef.current = false;
      savingRef.current = false;
      setDirty(false);
      setSaving(false);
      setSaveError(null);
      return;
    }

    if (!dirtyRef.current && !savingRef.current) {
      const synced = createDraftFromEntry(entry);
      draftRef.current = synced;
      setDraft(synced);
    }
  }, [entry, lorebookId, clearDebounce]);

  // Flush any pending edits on unmount via fire-and-forget mutate.
  useEffect(() => {
    return () => {
      clearDebounce();
      if (dirtyRef.current) {
        const target = activeTargetRef.current;
        const snapshot = draftToUpdatePayload(draftRef.current);
        dirtyRef.current = false;
        updateEntryRef.current.mutate({
          lorebookId: target.lorebookId,
          entryId: target.entryId,
          ...snapshot,
        });
      }
    };
  }, [clearDebounce]);

  // Register app-close guard while the drawer is open.
  useEffect(() => {
    return registerAppCloseGuard({
      label: "Lorebook entry",
      hasPendingWork: () => dirtyRef.current || savingRef.current,
      flush: flushSave,
    });
  }, [flushSave]);

  const handleBlurCapture = (event: ReactFocusEvent<HTMLDivElement>) => {
    const nextFocus = event.relatedTarget as Node | null;
    if (nextFocus && drawerRef.current?.contains(nextFocus)) return;
    if (dirtyRef.current) {
      void flushSave();
    }
  };

  const status = deriveStatus(entry);
  const contentTokens = useMemo(() => estimateTokens(draft.content), [draft.content]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (draft.characterFilterMode !== "any" && draft.characterFilterIds.length > 0) count += 1;
    if (draft.characterTagFilterMode !== "any" && draft.characterTagFilters.length > 0) count += 1;
    if (draft.generationTriggerFilterMode !== "any" && draft.generationTriggerFilters.length > 0) count += 1;
    if (draft.additionalMatchingSources.length > 0) count += 1;
    return count;
  }, [
    draft.characterFilterMode,
    draft.characterFilterIds.length,
    draft.characterTagFilterMode,
    draft.characterTagFilters.length,
    draft.generationTriggerFilterMode,
    draft.generationTriggerFilters.length,
    draft.additionalMatchingSources.length,
  ]);

  const allCharacterTags = useMemo(
    () => Array.from(new Set([...characterTags, ...draft.characterTagFilters])).sort((a, b) => a.localeCompare(b)),
    [characterTags, draft.characterTagFilters],
  );

  const missingCharacterIds = useMemo(() => {
    const known = new Set(characters.map((character) => character.id));
    return draft.characterFilterIds.filter((id) => !known.has(id));
  }, [characters, draft.characterFilterIds]);

  return (
    <div
      ref={drawerRef}
      onBlurCapture={handleBlurCapture}
      className="space-y-4 border-t border-[var(--border)] px-3 py-3.5 sm:px-4"
    >
      {/* 1. Status banner */}
      <div className="flex items-start gap-2 rounded-xl bg-[var(--background)]/70 px-3 py-2 text-[0.6875rem] ring-1 ring-[var(--border)]">
        <span className={cn("mt-1 inline-block h-2.5 w-2.5 shrink-0", STATUS_DOT_CLASS[status])} />
        <p className="min-w-0 leading-relaxed text-[var(--muted-foreground)]">
          <span className="font-medium text-[var(--foreground)]">{STATUS_LABEL[status]}</span>
          {" — "}
          {STATUS_DESCRIPTION[status]}
        </p>
      </div>

      {/* 2. Description (Knowledge Router) */}
      <FieldGroup
        label="Description"
        icon={AlignLeft}
        help="Short summary used by the Knowledge Router to understand what this entry covers."
      >
        <textarea
          rows={2}
          value={draft.description}
          onChange={(event) => updateDraft({ description: event.target.value })}
          placeholder="Brief summary for the Knowledge Router…"
          className="w-full min-w-0 resize-y rounded-xl bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
        />
      </FieldGroup>

      {/* 3. Primary Keys */}
      <FieldGroup
        label="Primary Keys"
        icon={Key}
        help="Keywords or phrases scanned in recent messages to activate this entry."
      >
        <KeysEditor keys={draft.keys} onChange={(keys) => updateDraft({ keys })} />
      </FieldGroup>

      {/* 4. Secondary Keys & Selective Logic */}
      <FieldGroup
        label="Secondary Keys"
        icon={KeyRound}
        help="Optional second list of keywords combined with primary keys when Selective status is active."
      >
        <div className="space-y-2">
          <KeysEditor keys={draft.secondaryKeys} onChange={(secondaryKeys) => updateDraft({ secondaryKeys })} />
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {SELECTIVE_LOGIC_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={draft.selectiveLogic === option.value}
                onClick={() => updateDraft({ selectiveLogic: option.value })}
                className={cn(
                  "rounded-lg px-2 py-1.5 text-[0.625rem] font-medium transition-colors",
                  draft.selectiveLogic === option.value
                    ? "bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/35"
                    : "bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </FieldGroup>

      {/* 5. Collapsible Context filters & matching sources */}
      <details className="group/details rounded-xl border border-[var(--border)] bg-[var(--background)]/50">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium select-none">
          <span className="flex min-w-0 items-center gap-2">
            <Filter size="0.8125rem" className="shrink-0 text-amber-400" />
            <span className="truncate">Context filters & matching sources</span>
            {activeFilterCount > 0 && (
              <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[0.625rem] font-medium text-amber-400 ring-1 ring-amber-400/30">
                {activeFilterCount} active
              </span>
            )}
          </span>
          <ChevronRight
            size="0.8125rem"
            className="shrink-0 text-[var(--muted-foreground)] transition-transform group-open/details:rotate-90"
          />
        </summary>

        <div className="space-y-4 border-t border-[var(--border)] px-3 py-3">
          {/* Characters */}
          <div className="space-y-2">
            <FilterModeRow
              label="Characters"
              value={draft.characterFilterMode}
              onChange={(characterFilterMode) => updateDraft({ characterFilterMode })}
            />
            {draft.characterFilterMode !== "any" && (
              <div className="flex flex-wrap gap-1.5">
                {characters.length === 0 && missingCharacterIds.length === 0 ? (
                  <p className="text-[0.6875rem] italic text-[var(--muted-foreground)]">No characters available</p>
                ) : (
                  <>
                    {characters.map((character) => {
                      const active = draft.characterFilterIds.includes(character.id);
                      return (
                        <button
                          key={character.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            updateDraft({
                              characterFilterIds: toggleStringItem(draft.characterFilterIds, character.id),
                            })
                          }
                          className={cn(
                            "rounded-lg px-2 py-1 text-[0.6875rem] transition-colors",
                            active
                              ? "bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/35"
                              : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]",
                          )}
                        >
                          {character.name}
                        </button>
                      );
                    })}
                    {missingCharacterIds.map((id) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={true}
                        onClick={() =>
                          updateDraft({
                            characterFilterIds: draft.characterFilterIds.filter((existing) => existing !== id),
                          })
                        }
                        className="rounded-lg bg-amber-400/15 px-2 py-1 text-[0.6875rem] text-amber-400 ring-1 ring-amber-400/35"
                      >
                        {id}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Character tags */}
          <div className="space-y-2">
            <FilterModeRow
              label="Character tags"
              value={draft.characterTagFilterMode}
              onChange={(characterTagFilterMode) => updateDraft({ characterTagFilterMode })}
            />
            {draft.characterTagFilterMode !== "any" && (
              <div className="flex flex-wrap gap-1.5">
                {allCharacterTags.length === 0 ? (
                  <p className="text-[0.6875rem] italic text-[var(--muted-foreground)]">No character tags available</p>
                ) : (
                  allCharacterTags.map((tag) => {
                    const active = draft.characterTagFilters.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          updateDraft({
                            characterTagFilters: toggleStringItem(draft.characterTagFilters, tag),
                          })
                        }
                        className={cn(
                          "rounded-lg px-2 py-1 text-[0.6875rem] transition-colors",
                          active
                            ? "bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/35"
                            : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]",
                        )}
                      >
                        {tag}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Generation triggers */}
          <div className="space-y-2">
            <FilterModeRow
              label="Generation"
              value={draft.generationTriggerFilterMode}
              onChange={(generationTriggerFilterMode) => updateDraft({ generationTriggerFilterMode })}
            />
            {draft.generationTriggerFilterMode !== "any" && (
              <div className="flex flex-wrap gap-1.5">
                {GENERATION_TRIGGER_OPTIONS.map((trigger) => {
                  const active = draft.generationTriggerFilters.includes(trigger.value);
                  return (
                    <button
                      key={trigger.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        updateDraft({
                          generationTriggerFilters: toggleStringItem(draft.generationTriggerFilters, trigger.value),
                        })
                      }
                      className={cn(
                        "rounded-lg px-2 py-1 text-[0.6875rem] transition-colors",
                        active
                          ? "bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/35"
                          : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]",
                      )}
                    >
                      {trigger.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Additional matching sources */}
          <div className="space-y-2">
            <span className="block text-[0.6875rem] font-medium text-[var(--foreground)]">
              Additional matching sources
            </span>
            <div className="flex flex-wrap gap-1.5">
              {ADDITIONAL_MATCHING_SOURCE_OPTIONS.map((source) => {
                const active = draft.additionalMatchingSources.includes(source.value);
                return (
                  <button
                    key={source.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      updateDraft({
                        additionalMatchingSources: toggleStringItem(draft.additionalMatchingSources, source.value),
                      })
                    }
                    className={cn(
                      "rounded-lg px-2 py-1 text-[0.6875rem] transition-colors",
                      active
                        ? "bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/35"
                        : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)] hover:text-[var(--foreground)]",
                    )}
                  >
                    {source.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </details>

      {/* 6. Content + token estimate */}
      <FieldGroup label="Content" icon={FileText} help="Text injected into the prompt whenever this entry activates.">
        <div className="space-y-1">
          <ExpandableTextarea
            value={draft.content}
            onChange={(content) => updateDraft({ content })}
            onCommit={(content) => {
              updateDraft({ content });
              void flushSave();
            }}
            rows={5}
            placeholder="Write the lore or instructions to inject…"
            title={`Edit "${entry.name}"`}
          />
          <div className="flex justify-end text-[0.6875rem] tabular-nums text-[var(--muted-foreground)]">
            ~{contentTokens.toLocaleString()} {contentTokens === 1 ? "token" : "tokens"}
          </div>
        </div>
      </FieldGroup>

      {/* 7. 7 feature toggles */}
      <FieldGroup label="Behavior" icon={Sliders}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <ToggleButton
            label="Whole Words"
            value={draft.matchWholeWords}
            onChange={(matchWholeWords) => updateDraft({ matchWholeWords })}
            tooltip="Only trigger on complete words rather than substrings inside longer words."
          />
          <ToggleButton
            label="Case Sensitive"
            value={draft.caseSensitive}
            onChange={(caseSensitive) => updateDraft({ caseSensitive })}
            tooltip="Require keyword capitalization to match exactly."
          />
          <ToggleButton
            label="Locked"
            value={draft.locked}
            onChange={(locked) => updateDraft({ locked })}
            tooltip="Prevent automated assistants from modifying or overwriting this entry."
          />
          <ToggleButton
            label="No Recursion"
            value={draft.preventRecursion}
            onChange={(preventRecursion) => updateDraft({ preventRecursion })}
            tooltip="Prevent this entry's content from triggering other entries during recursive scans."
          />
          <ToggleButton
            label="Non-recursable"
            value={draft.excludeRecursion}
            onChange={(excludeRecursion) => updateDraft({ excludeRecursion })}
            tooltip="Prevent other entries' content from triggering this entry during recursive scans."
          />
          <ToggleButton
            label="Delay to Recursion"
            value={draft.delayUntilRecursion}
            onChange={(delayUntilRecursion) => updateDraft({ delayUntilRecursion })}
            tooltip="Skip the initial chat scan and evaluate this entry only during recursive passes."
          />
          <ToggleButton
            label="No Vector"
            value={draft.excludeFromVectorization}
            onChange={(excludeFromVectorization) => updateDraft({ excludeFromVectorization })}
            tooltip="Skip semantic embedding generation for this entry. Keyword matching still works."
          />
        </div>
      </FieldGroup>

      {/* 8. Role select */}
      <FieldGroup
        label="Role"
        icon={MessageSquare}
        help="Message role used when injecting this entry into the conversation prompt."
      >
        <select
          aria-label="Injection role"
          value={draft.role}
          onChange={(event) => updateDraft({ role: event.target.value as LorebookRole })}
          className="w-full min-w-0 rounded-xl bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
        >
          {ROLE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </FieldGroup>

      {/* 9. Timing grid */}
      <FieldGroup
        label="Timing"
        icon={Clock}
        help="Control how long this entry remains active, rests between triggers, or waits before activating. Set to 0 to disable."
      >
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <NumberField
            label="Sticky"
            value={draft.sticky}
            min={0}
            onChange={(sticky) => updateDraft({ sticky: Math.max(0, sticky) })}
          />
          <NumberField
            label="Cooldown"
            value={draft.cooldown}
            min={0}
            onChange={(cooldown) => updateDraft({ cooldown: Math.max(0, cooldown) })}
          />
          <NumberField
            label="Delay"
            value={draft.delay}
            min={0}
            onChange={(delay) => updateDraft({ delay: Math.max(0, delay) })}
          />
          <NumberField
            label="Ephemeral"
            value={draft.ephemeral}
            min={0}
            onChange={(ephemeral) => updateDraft({ ephemeral: Math.max(0, ephemeral) })}
          />
        </div>
      </FieldGroup>

      {/* 10. Group & Tag */}
      <FieldGroup
        label="Group & Tag"
        icon={Layers}
        help="Entries with the same inclusion group compete so only one activates per scan."
      >
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="min-w-0">
              <label className="mb-1 block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Group</label>
              <input
                type="text"
                value={draft.group}
                onChange={(event) => updateDraft({ group: event.target.value })}
                placeholder="Optional inclusion group…"
                className="w-full min-w-0 rounded-xl bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
              />
            </div>
            <NumberField
              label="Group Weight"
              value={draft.groupWeight}
              min={0}
              onChange={(groupWeight) => updateDraft({ groupWeight: Math.max(0, groupWeight) })}
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <ToggleButton
              label="Prioritize"
              value={draft.groupOverride}
              onChange={(groupOverride) => updateDraft({ groupOverride })}
              tooltip="Always prefer this entry over non-prioritized entries in the same inclusion group."
            />
            <ToggleButton
              label="Group Scoring"
              value={draft.useGroupScoring}
              onChange={(useGroupScoring) => updateDraft({ useGroupScoring })}
              tooltip="Favor entries with more matching keywords when resolving an inclusion group."
            />
          </div>

          <div className="min-w-0">
            <label className="mb-1 block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Tag</label>
            <input
              type="text"
              value={draft.tag}
              onChange={(event) => updateDraft({ tag: event.target.value })}
              placeholder="Optional entry tag…"
              className="w-full min-w-0 rounded-xl bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            />
          </div>
        </div>
      </FieldGroup>

      {/* Autosave status footer */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border)]/70 pt-2.5 text-[0.6875rem]">
        {saveError ? (
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2 text-[var(--destructive)]">
            <span className="truncate">{saveError}</span>
            <button
              type="button"
              onClick={() => void flushSave()}
              className="shrink-0 rounded-md bg-[var(--destructive)]/15 px-2 py-0.5 text-[0.625rem] font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/25"
            >
              Retry
            </button>
          </div>
        ) : saving ? (
          <span className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)]">
            <Loader2 size="0.75rem" className="animate-spin" />
            Saving…
          </span>
        ) : dirty ? (
          <span className="text-amber-400">Autosaving…</span>
        ) : (
          <span className="text-[var(--muted-foreground)]">Saved automatically</span>
        )}
      </div>
    </div>
  );
}
