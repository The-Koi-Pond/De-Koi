import { useId } from "react";
import { BookOpen, ChevronDown, Folder } from "lucide-react";
import type { CharacterGroup } from "../../../../../engine/contracts/types/character";
import type { Lorebook } from "../../../../../engine/contracts/types/lorebook";
import type { ConnectionRow } from "../../lib/character-maker-model";

type CharacterMakerFormFieldsProps = {
  connections: ConnectionRow[];
  effectiveConnectionId: string;
  onConnectionChange: (id: string) => void;
  prompt: string;
  onPromptChange: (value: string) => void;
  referenceTagsInput: string;
  onReferenceTagsChange: (value: string) => void;
  nameHint: string;
  onNameHintChange: (value: string) => void;
  preserveNameSpelling: boolean;
  onPreserveNameSpellingChange: (checked: boolean) => void;
  declensionHint: string;
  onDeclensionHintChange: (value: string) => void;
  groups: CharacterGroup[];
  targetGroupId: string;
  onTargetGroupChange: (id: string) => void;
  lorebooks: Lorebook[];
  targetLorebookId: string;
  onTargetLorebookChange: (id: string) => void;
  disabled: boolean;
};

export function CharacterMakerFormFields({
  connections,
  effectiveConnectionId,
  onConnectionChange,
  prompt,
  onPromptChange,
  referenceTagsInput,
  onReferenceTagsChange,
  nameHint,
  onNameHintChange,
  preserveNameSpelling,
  onPreserveNameSpellingChange,
  declensionHint,
  onDeclensionHintChange,
  groups,
  targetGroupId,
  onTargetGroupChange,
  lorebooks,
  targetLorebookId,
  onTargetLorebookChange,
  disabled,
}: CharacterMakerFormFieldsProps) {
  const connectionSelectId = useId();
  const promptInputId = useId();
  const referenceTagsId = useId();
  const nameHintId = useId();
  const preserveSpellingId = useId();
  const declensionHintId = useId();
  const targetGroupSelectId = useId();
  const targetLorebookSelectId = useId();

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1">
        <label htmlFor={connectionSelectId} className="text-xs font-medium text-[var(--muted-foreground)]">
          API Connection
        </label>
        <div className="relative">
          <select
            id={connectionSelectId}
            value={effectiveConnectionId}
            onChange={(e) => onConnectionChange(e.target.value)}
            disabled={disabled || connections.length === 0}
            className="w-full appearance-none rounded-lg bg-[var(--secondary)] py-2 pl-3 pr-8 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
          >
            {connections.length === 0 ? (
              <option value="">No connections available</option>
            ) : (
              connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.model ?? ""})
                </option>
              ))
            )}
          </select>
          <ChevronDown
            size="0.875rem"
            className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
            aria-hidden="true"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={promptInputId} className="text-xs font-medium text-[var(--muted-foreground)]">
          Character Concept
        </label>
        <textarea
          id={promptInputId}
          rows={3}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          disabled={disabled}
          placeholder="Describe the character's role, personality, world, quirks, or relationship to the user..."
          className="w-full resize-none rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs leading-relaxed text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={referenceTagsId} className="text-xs font-medium text-[var(--muted-foreground)]">
            Reference Tags
          </label>
          <input
            id={referenceTagsId}
            type="text"
            value={referenceTagsInput}
            onChange={(e) => onReferenceTagsChange(e.target.value)}
            disabled={disabled}
            placeholder="e.g. fantasy, rival, dry humor"
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={nameHintId} className="text-xs font-medium text-[var(--muted-foreground)]">
            Preferred Name
          </label>
          <input
            id={nameHintId}
            type="text"
            value={nameHint}
            onChange={(e) => onNameHintChange(e.target.value)}
            disabled={disabled}
            placeholder="Optional exact name"
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
          />
        </div>

        <div className="flex items-center gap-2 pt-1">
          <input
            id={preserveSpellingId}
            type="checkbox"
            checked={preserveNameSpelling}
            onChange={(e) => onPreserveNameSpellingChange(e.target.checked)}
            disabled={disabled}
            className="h-3.5 w-3.5 rounded border-[var(--border)] accent-[var(--primary)] disabled:opacity-50"
          />
          <label htmlFor={preserveSpellingId} className="text-xs font-medium text-[var(--foreground)]">
            Preserve exact name spelling
          </label>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={declensionHintId} className="text-xs font-medium text-[var(--muted-foreground)]">
            Declension Note
          </label>
          <input
            id={declensionHintId}
            type="text"
            value={declensionHint}
            onChange={(e) => onDeclensionHintChange(e.target.value)}
            disabled={disabled}
            placeholder="Optional grammar or inflection note"
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor={targetGroupSelectId}
            className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)]"
          >
            <Folder size="0.75rem" aria-hidden="true" />
            <span>Save to Group</span>
          </label>
          <div className="relative">
            <select
              id={targetGroupSelectId}
              value={targetGroupId}
              onChange={(e) => onTargetGroupChange(e.target.value)}
              disabled={disabled}
              className="w-full appearance-none rounded-lg bg-[var(--secondary)] py-2 pl-3 pr-8 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
            >
              <option value="">No group</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
            <ChevronDown
              size="0.875rem"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor={targetLorebookSelectId}
            className="flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)]"
          >
            <BookOpen size="0.75rem" aria-hidden="true" />
            <span>Add to Lorebook</span>
          </label>
          <div className="relative">
            <select
              id={targetLorebookSelectId}
              value={targetLorebookId}
              onChange={(e) => onTargetLorebookChange(e.target.value)}
              disabled={disabled}
              className="w-full appearance-none rounded-lg bg-[var(--secondary)] py-2 pl-3 pr-8 text-xs text-[var(--foreground)] outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
            >
              <option value="">No lorebook entry</option>
              {lorebooks.map((lorebook) => (
                <option key={lorebook.id} value={lorebook.id}>
                  {lorebook.name}
                </option>
              ))}
            </select>
            <ChevronDown
              size="0.875rem"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
