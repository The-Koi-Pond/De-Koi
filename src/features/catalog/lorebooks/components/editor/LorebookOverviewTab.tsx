import type { ComponentType } from "react";
import { BookOpen, Globe, Settings2, ToggleLeft, ToggleRight, UserRound, Users, Wand2 } from "lucide-react";
import type { LorebookCategory, LorebookEntry } from "../../../../../engine/contracts/types/lorebook";
import { HelpTooltip } from "../../../../../shared/components/ui/HelpTooltip";
import { TagInput } from "../../../../../shared/components/ui/TagInput";
import { cn } from "../../../../../shared/lib/utils";
import { LOREBOOK_CATEGORY_OPTIONS } from "../../lib/lorebook-category-options";
import { ExpandableTextarea } from "../shared/LorebookFormFields";
import { LinkedResourcePicker, type LinkedResourceItem } from "./LinkedResourcePicker";
import { LorebookVectorizeSection } from "./LorebookVectorizeSection";
import { readBoolFlag } from "./lorebook-editor-utils";

export type LorebookOverviewScopeSummary = {
  label: string;
  detail?: string;
  active?: boolean;
};

const CATEGORY_ICONS: Record<LorebookCategory, ComponentType<{ size?: string | number; className?: string }>> = {
  world: Globe,
  character: Users,
  npc: UserRound,
  spellbook: Wand2,
  uncategorized: BookOpen,
};

interface LorebookOverviewTabProps {
  lorebookId: string;
  entries: LorebookEntry[];
  name: string;
  onNameChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  category: LorebookCategory;
  onCategoryChange: (value: LorebookCategory) => void;
  tags: string[];
  newTag: string;
  tagSuggestions: string[];
  onNewTagChange: (value: string) => void;
  onTagsChange: (tags: string[]) => void;
  enabled: boolean;
  onEnabledChange: (value: boolean) => void;
  isGlobal: boolean;
  onIsGlobalChange: (value: boolean) => void;
  scopeSummary: LorebookOverviewScopeSummary;
  excludeFromVectorization: boolean;
  persistedExcludeFromVectorization: unknown;
  onExcludeFromVectorizationChange: (value: boolean) => void;
  scanDepth: number;
  onScanDepthChange: (value: number) => void;
  tokenBudget: number;
  onTokenBudgetChange: (value: number) => void;
  recursive: boolean;
  onRecursiveChange: (value: boolean) => void;
  maxRecursionDepth: number;
  onMaxRecursionDepthChange: (value: number) => void;
  characterItems: LinkedResourceItem[];
  characterIds: string[];
  characterSearch: string;
  onCharacterSearchChange: (value: string) => void;
  characterPickerOpen: boolean;
  onCharacterPickerOpen: () => void;
  onCharacterPickerClose: () => void;
  onAddCharacter: (id: string) => void;
  onRemoveCharacter: (id: string) => void;
  charactersLoading?: boolean;
  charactersError?: boolean;
  personaItems: LinkedResourceItem[];
  personaIds: string[];
  personaSearch: string;
  onPersonaSearchChange: (value: string) => void;
  personaPickerOpen: boolean;
  onPersonaPickerOpen: () => void;
  onPersonaPickerClose: () => void;
  onAddPersona: (id: string) => void;
  onRemovePersona: (id: string) => void;
  personasLoading?: boolean;
  personasError?: boolean;
  onDirty: () => void;
}

export function LorebookOverviewTab({
  lorebookId,
  entries,
  name,
  onNameChange,
  description,
  onDescriptionChange,
  category,
  onCategoryChange,
  tags,
  newTag,
  tagSuggestions,
  onNewTagChange,
  onTagsChange,
  enabled,
  onEnabledChange,
  isGlobal,
  onIsGlobalChange,
  scopeSummary,
  excludeFromVectorization,
  persistedExcludeFromVectorization,
  onExcludeFromVectorizationChange,
  scanDepth,
  onScanDepthChange,
  tokenBudget,
  onTokenBudgetChange,
  recursive,
  onRecursiveChange,
  maxRecursionDepth,
  onMaxRecursionDepthChange,
  characterItems,
  characterIds,
  characterSearch,
  onCharacterSearchChange,
  characterPickerOpen,
  onCharacterPickerOpen,
  onCharacterPickerClose,
  onAddCharacter,
  onRemoveCharacter,
  charactersLoading = false,
  charactersError = false,
  personaItems,
  personaIds,
  personaSearch,
  onPersonaSearchChange,
  personaPickerOpen,
  onPersonaPickerOpen,
  onPersonaPickerClose,
  onAddPersona,
  onRemovePersona,
  personasLoading = false,
  personasError = false,
  onDirty,
}: LorebookOverviewTabProps) {
  const hasUnsavedVectorizationToggle = excludeFromVectorization !== readBoolFlag(persistedExcludeFromVectorization);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {/* Name */}
      <div className="space-y-1.5">
        <label htmlFor="lorebook-name-input" className="block text-xs font-medium text-[var(--foreground)]">
          Name
        </label>
        <input
          id="lorebook-name-input"
          value={name}
          onChange={(event) => {
            onNameChange(event.target.value);
            onDirty();
          }}
          placeholder="Lorebook name"
          className="w-full rounded-xl bg-[var(--secondary)] px-3 py-2 text-sm text-[var(--foreground)] ring-1 ring-[var(--border)] placeholder:text-[var(--muted-foreground)]/65 focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
        />
      </div>

      {/* Description */}
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-[var(--foreground)]">Description</span>
        <ExpandableTextarea
          value={description}
          onChange={(value) => {
            onDescriptionChange(value);
            onDirty();
          }}
          rows={3}
          placeholder="What world, setting, or knowledge does this lorebook cover?"
          title="Edit Lorebook Description"
        />
      </div>

      {/* Tags */}
      <TagInput
        label="Tags"
        tone="amber"
        tags={tags}
        inputValue={newTag}
        onInputChange={onNewTagChange}
        onTagsChange={(nextTags) => {
          onTagsChange(nextTags);
          onDirty();
        }}
        suggestions={tagSuggestions}
        placeholder="Add tag…"
        inputAriaLabel="Add lorebook tag"
      />

      {/* Category */}
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-[var(--foreground)]">Category</span>
        <div className="flex flex-wrap gap-1.5">
          {LOREBOOK_CATEGORY_OPTIONS.map((option) => {
            const Icon = CATEGORY_ICONS[option.value];
            const active = category === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  onCategoryChange(option.value);
                  onDirty();
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium ring-1 transition-all",
                  active
                    ? "bg-amber-400/15 text-amber-300 ring-amber-400/40"
                    : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
                )}
              >
                <Icon size="0.8125rem" />
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Enabled + Scope summary + Global */}
      <div className="grid gap-3 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => {
            onEnabledChange(!enabled);
            onDirty();
          }}
          className={cn(
            "flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-medium ring-1 transition-all",
            enabled
              ? "bg-amber-400/15 text-amber-300 ring-amber-400/35"
              : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)]",
          )}
        >
          <span>
            <span className="block font-semibold">Enabled</span>
            <span className="block text-[0.6875rem] opacity-80">
              {enabled ? "Active when in scope" : "Switched off"}
            </span>
          </span>
          {enabled ? (
            <ToggleRight size="1.25rem" className="shrink-0" />
          ) : (
            <ToggleLeft size="1.25rem" className="shrink-0" />
          )}
        </button>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/55 px-3 py-2.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Linked To:</span>
            {scopeSummary.active && (
              <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[0.625rem] font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
                Active in chat
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs font-semibold text-[var(--foreground)]">{scopeSummary.label}</p>
          {scopeSummary.detail && (
            <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{scopeSummary.detail}</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            onIsGlobalChange(!isGlobal);
            onDirty();
          }}
          className={cn(
            "flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-medium ring-1 transition-all",
            isGlobal
              ? "bg-amber-400/15 text-amber-300 ring-amber-400/35"
              : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)]",
          )}
        >
          <span>
            <span className="flex items-center gap-1 font-semibold">
              Global
              <HelpTooltip text="Global lorebooks apply to every chat automatically and cannot be restricted to specific characters or personas." />
            </span>
            <span className="block text-[0.6875rem] opacity-80">
              {isGlobal ? "Active in all chats" : "Scoped by links or chat"}
            </span>
          </span>
          {isGlobal ? (
            <ToggleRight size="1.25rem" className="shrink-0" />
          ) : (
            <ToggleLeft size="1.25rem" className="shrink-0" />
          )}
        </button>
      </div>

      {/* Linked Characters & Personas */}
      {!isGlobal && (
        <div className="grid gap-3 md:grid-cols-2">
          <LinkedResourcePicker
            label="Characters"
            help="Automatically activate this lorebook in chats featuring any of these characters."
            emptyText="No characters linked."
            addLabel="Add character"
            searchPlaceholder="Search characters…"
            icon={Users}
            items={characterItems}
            selectedIds={characterIds}
            search={characterSearch}
            onSearchChange={onCharacterSearchChange}
            isLoading={charactersLoading}
            isError={charactersError}
            isOpen={characterPickerOpen}
            onOpen={onCharacterPickerOpen}
            onClose={onCharacterPickerClose}
            onAdd={(id) => {
              onAddCharacter(id);
              onDirty();
            }}
            onRemove={(id) => {
              onRemoveCharacter(id);
              onDirty();
            }}
          />

          <LinkedResourcePicker
            label="Personas"
            help="Automatically activate this lorebook whenever one of these personas is active."
            emptyText="No personas linked."
            addLabel="Add persona"
            searchPlaceholder="Search personas…"
            icon={UserRound}
            items={personaItems}
            selectedIds={personaIds}
            search={personaSearch}
            onSearchChange={onPersonaSearchChange}
            isLoading={personasLoading}
            isError={personasError}
            isOpen={personaPickerOpen}
            onOpen={onPersonaPickerOpen}
            onClose={onPersonaPickerClose}
            onAdd={(id) => {
              onAddPersona(id);
              onDirty();
            }}
            onRemove={(id) => {
              onRemovePersona(id);
              onDirty();
            }}
          />
        </div>
      )}

      {/* Scanning & Injection Settings */}
      <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/45 p-3.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
          <Settings2 size="0.875rem" className="text-amber-400" />
          <span>Scanning &amp; Budget</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label
              htmlFor="lorebook-scan-depth"
              className="flex items-center gap-1 text-[0.6875rem] font-medium text-[var(--muted-foreground)]"
            >
              <span>Scan Depth</span>
              <HelpTooltip text="Number of recent messages scanned for entry keywords (0 scans the entire visible history)." />
            </label>
            <input
              id="lorebook-scan-depth"
              type="number"
              min={0}
              value={scanDepth}
              onChange={(event) => {
                onScanDepthChange(Math.max(0, Number.parseInt(event.target.value, 10) || 0));
                onDirty();
              }}
              className="w-full rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="lorebook-token-budget"
              className="flex items-center gap-1 text-[0.6875rem] font-medium text-[var(--muted-foreground)]"
            >
              <span>Token Budget</span>
              <HelpTooltip text="Maximum tokens this lorebook may inject per turn (0 means unlimited)." />
            </label>
            <input
              id="lorebook-token-budget"
              type="number"
              min={0}
              step={64}
              value={tokenBudget}
              onChange={(event) => {
                onTokenBudgetChange(Math.max(0, Number.parseInt(event.target.value, 10) || 0));
                onDirty();
              }}
              className="w-full rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                onRecursiveChange(!recursive);
                onDirty();
              }}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium ring-1 transition-all",
                recursive
                  ? "bg-amber-400/15 text-amber-300 ring-amber-400/35"
                  : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)]",
              )}
            >
              <span className="flex items-center gap-1">
                <span>Recursive</span>
                <HelpTooltip text="Allow activated entries' content to trigger additional entries in subsequent passes." />
              </span>
              {recursive ? <ToggleRight size="1.125rem" /> : <ToggleLeft size="1.125rem" />}
            </button>

            {recursive && (
              <div className="space-y-1">
                <label
                  htmlFor="lorebook-max-recursion-depth"
                  className="flex items-center gap-1 text-[0.6875rem] font-medium text-[var(--muted-foreground)]"
                >
                  <span>Max Depth</span>
                  <HelpTooltip text="Maximum number of recursive scanning passes (1–10)." />
                </label>
                <input
                  id="lorebook-max-recursion-depth"
                  type="number"
                  min={1}
                  max={10}
                  value={maxRecursionDepth}
                  onChange={(event) => {
                    const parsed = Number.parseInt(event.target.value, 10);
                    const next = Number.isFinite(parsed) ? Math.max(1, Math.min(10, parsed)) : 1;
                    onMaxRecursionDepthChange(next);
                    onDirty();
                  }}
                  className="w-full rounded-lg bg-[var(--secondary)] px-2.5 py-1.5 text-xs text-[var(--foreground)] ring-1 ring-[var(--border)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
                />
              </div>
            )}
          </div>

          <div>
            <button
              type="button"
              onClick={() => {
                onExcludeFromVectorizationChange(!excludeFromVectorization);
                onDirty();
              }}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium ring-1 transition-all",
                excludeFromVectorization
                  ? "bg-rose-400/15 text-rose-300 ring-rose-400/35"
                  : "bg-[var(--secondary)] text-[var(--muted-foreground)] ring-[var(--border)]",
              )}
            >
              <span className="flex items-center gap-1">
                <span>No Vector</span>
                <HelpTooltip text="Exclude this entire lorebook from semantic vectorization." />
              </span>
              {excludeFromVectorization ? <ToggleRight size="1.125rem" /> : <ToggleLeft size="1.125rem" />}
            </button>
          </div>
        </div>
      </section>

      {/* Semantic Vectorization */}
      <LorebookVectorizeSection
        lorebookId={lorebookId}
        entries={entries}
        excludeFromVectorization={excludeFromVectorization}
        hasUnsavedVectorizationToggle={hasUnsavedVectorizationToggle}
      />
    </div>
  );
}
