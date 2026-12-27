import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileText,
  Image,
  MessageSquare,
  UserCircle,
  Users,
} from "lucide-react";
import { cn } from "../../../../../shared/lib/utils";
import {
  formatSTBulkModifiedAt,
  ST_BULK_TAG_IMPORT_OPTIONS,
  type STBulkCategoryKey,
  type STBulkScanResult,
  type STBulkSelectionState,
  type STBulkTagImportMode,
} from "../../lib/st-bulk-import-model";
import { SelectableImportCategory } from "./SelectableImportCategory";

interface STBulkPreviewStepProps {
  scanResult: STBulkScanResult;
  selection: STBulkSelectionState;
  builtinPresetCount: number;
  selectedCount: number;
  hasAnySelected: boolean;
  characterTagImportMode: STBulkTagImportMode;
  error: string;
  onCharacterTagImportModeChange: (mode: STBulkTagImportMode) => void;
  onUpdateCategorySelection: (category: STBulkCategoryKey, nextIds: string[]) => void;
  onToggleCategoryItem: (category: STBulkCategoryKey, itemId: string, checked: boolean) => void;
  onReset: () => void;
  onImportSelected: () => void | Promise<void>;
}

function joinDetails(parts: Array<string | null | undefined>): string | null {
  const filtered = parts.filter((part): part is string => Boolean(part));
  return filtered.length > 0 ? filtered.join(" · ") : null;
}

export function STBulkPreviewStep({
  scanResult,
  selection,
  builtinPresetCount,
  selectedCount,
  hasAnySelected,
  characterTagImportMode,
  error,
  onCharacterTagImportModeChange,
  onUpdateCategorySelection,
  onToggleCategoryItem,
  onReset,
  onImportSelected,
}: STBulkPreviewStepProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <span className="font-medium">Found SillyTavern data folder: </span>
          <span className="break-all font-mono">{scanResult.dataDir || "Detected"}</span>
        </div>
      </div>

      {builtinPresetCount > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {builtinPresetCount} built-in {builtinPresetCount === 1 ? "preset was" : "presets were"} detected and left
            unchecked by default. You can still check any of them below if you want to import them.
          </span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">Choose exactly what to import</h3>
        <span className="text-xs font-medium text-[var(--muted-foreground)]">{selectedCount} selected</span>
      </div>

      <div className="space-y-3">
        <SelectableImportCategory
          icon={<Users className="h-4 w-4" />}
          label="Characters"
          items={scanResult.characters}
          selectedIds={selection.characters}
          onChangeSelected={(ids) => onUpdateCategorySelection("characters", ids)}
          onToggleItem={(id, checked) => onToggleCategoryItem("characters", id, checked)}
          getItemDetails={(item) => {
            const modified = formatSTBulkModifiedAt(item.modifiedAt);
            return joinDetails([item.format.toUpperCase(), modified ? `modified ${modified}` : null]);
          }}
        />

        {scanResult.characters.length > 0 && (
          <fieldset className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/30 p-3">
            <legend className="px-1 text-xs font-medium text-[var(--foreground)]">Imported character tags</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {ST_BULK_TAG_IMPORT_OPTIONS.map((option) => {
                const selected = characterTagImportMode === option.value;
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors",
                      selected
                        ? "border-[var(--primary)] bg-[var(--primary)]/10"
                        : "border-[var(--border)] bg-[var(--background)] hover:bg-[var(--accent)]/40",
                    )}
                  >
                    <input
                      type="radio"
                      name="bulkCharacterTagImportMode"
                      value={option.value}
                      checked={selected}
                      onChange={() => onCharacterTagImportModeChange(option.value)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--primary)]"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium text-[var(--foreground)]">{option.label}</span>
                      <span className="block text-xs text-[var(--muted-foreground)]">{option.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        <SelectableImportCategory
          icon={<MessageSquare className="h-4 w-4" />}
          label="Chats"
          items={scanResult.chats}
          selectedIds={selection.chats}
          onChangeSelected={(ids) => onUpdateCategorySelection("chats", ids)}
          onToggleItem={(id, checked) => onToggleCategoryItem("chats", id, checked)}
          getItemLabel={(item) => item.name || item.characterName}
          getItemDetails={(item) => {
            const modified = formatSTBulkModifiedAt(item.modifiedAt);
            return joinDetails([
              `Folder: ${item.folderName}`,
              `fileName: ${item.name}`,
              `characterName: ${item.characterName}`,
              modified ? `modified ${modified}` : null,
            ]);
          }}
        />

        <SelectableImportCategory
          icon={<Users className="h-4 w-4" />}
          label="Group Chats"
          items={scanResult.groupChats}
          selectedIds={selection.groupChats}
          onChangeSelected={(ids) => onUpdateCategorySelection("groupChats", ids)}
          onToggleItem={(id, checked) => onToggleCategoryItem("groupChats", id, checked)}
          getItemLabel={(item) => item.groupName || item.name}
          getItemDetails={(item) => {
            const modified = formatSTBulkModifiedAt(item.modifiedAt);
            const membersText = item.members.length > 0 ? item.members.join(", ") : "No linked members";
            return joinDetails([membersText, modified ? `modified ${modified}` : null]);
          }}
        />

        <SelectableImportCategory
          icon={<FileText className="h-4 w-4" />}
          label="Presets"
          items={scanResult.presets}
          selectedIds={selection.presets}
          onChangeSelected={(ids) => onUpdateCategorySelection("presets", ids)}
          onToggleItem={(id, checked) => onToggleCategoryItem("presets", id, checked)}
          getItemBadge={(item) =>
            item.isBuiltin ? (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                Built-in
              </span>
            ) : null
          }
          getItemDetails={(item) => {
            const modified = formatSTBulkModifiedAt(item.modifiedAt);
            return joinDetails([
              item.isBuiltin ? "Detected built-in preset" : "Custom or user preset",
              modified ? `modified ${modified}` : null,
            ]);
          }}
        />

        <SelectableImportCategory
          icon={<BookOpen className="h-4 w-4" />}
          label="Lorebooks"
          items={scanResult.lorebooks}
          selectedIds={selection.lorebooks}
          onChangeSelected={(ids) => onUpdateCategorySelection("lorebooks", ids)}
          onToggleItem={(id, checked) => onToggleCategoryItem("lorebooks", id, checked)}
          getItemDetails={(item) => {
            const modified = formatSTBulkModifiedAt(item.modifiedAt);
            return modified ? `Modified ${modified}` : null;
          }}
        />

        <SelectableImportCategory
          icon={<Image className="h-4 w-4" />}
          label="Backgrounds"
          items={scanResult.backgrounds}
          selectedIds={selection.backgrounds}
          onChangeSelected={(ids) => onUpdateCategorySelection("backgrounds", ids)}
          onToggleItem={(id, checked) => onToggleCategoryItem("backgrounds", id, checked)}
          getItemDetails={(item) => {
            const modified = formatSTBulkModifiedAt(item.modifiedAt);
            return modified ? `Modified ${modified}` : null;
          }}
        />

        <SelectableImportCategory
          icon={<UserCircle className="h-4 w-4" />}
          label="Personas"
          items={scanResult.personas}
          selectedIds={selection.personas}
          onChangeSelected={(ids) => onUpdateCategorySelection("personas", ids)}
          onToggleItem={(id, checked) => onToggleCategoryItem("personas", id, checked)}
          getItemDetails={(item) => {
            const modified = formatSTBulkModifiedAt(item.modifiedAt);
            return joinDetails([
              item.description?.trim() || "No description",
              modified ? `modified ${modified}` : null,
            ]);
          }}
        />
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2.5 text-xs text-[var(--destructive)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-2">
        <button
          type="button"
          onClick={onReset}
          className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-4 py-2 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
        >
          Back
        </button>
        <button
          type="button"
          disabled={!hasAnySelected}
          onClick={() => void onImportSelected()}
          className="rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Import Selected
        </button>
      </div>
    </div>
  );
}
