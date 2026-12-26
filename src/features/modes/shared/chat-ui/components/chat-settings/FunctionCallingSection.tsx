import { CheckSquare, Plus, Square, Trash2, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { BUILT_IN_TOOLS } from "../../../../../../engine/contracts/types/agent";
import { boolish } from "../../../../../../engine/generation/runtime-records";
import {
  isCustomToolSelectable,
  useCustomToolCapabilities,
  useCustomTools,
  type CustomToolRow,
} from "../../../../../catalog/agents/index";
import { chatToolSelectionMode, chatToolStatusDescription } from "../../lib/chat-settings-actions";
import { metadataStringArray } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section, PickerDropdown } from "../settings/ChatSettingsSections";
import { ToggleRow } from "./ToggleRow";

interface SelectableToolItem {
  id: string;
  name: string;
  description: string;
}

interface FunctionCallingSectionProps {
  metadata: Record<string, unknown>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}

export function FunctionCallingSection({ metadata, onMetadataPatch }: FunctionCallingSectionProps) {
  const { data: customTools } = useCustomTools();
  const { data: customToolCapabilities } = useCustomToolCapabilities();

  const [showPicker, setShowPicker] = useState(false);
  const [search, setSearch] = useState("");
  const [pendingToolIds, setPendingToolIds] = useState<string[]>([]);

  const toolsEnabled = boolish(metadata.enableTools, false);
  const toolSelectionMode = chatToolSelectionMode(metadata, toolsEnabled);
  const activeToolIds = useMemo(() => metadataStringArray(metadata.activeToolIds), [metadata.activeToolIds]);
  const activeToolIdSet = useMemo(() => new Set(activeToolIds), [activeToolIds]);

  const availableTools = useMemo<SelectableToolItem[]>(() => {
    const builtIns: SelectableToolItem[] = BUILT_IN_TOOLS.filter((tool) => tool.name !== "save_lorebook_entry").map(
      (tool) => ({
        id: tool.name,
        name: tool.name,
        description: tool.description,
      }),
    );
    const selectableCustom: SelectableToolItem[] = (customTools ?? [])
      .filter((ct: CustomToolRow) => isCustomToolSelectable(ct, customToolCapabilities))
      .map((ct: CustomToolRow) => ({
        id: ct.name,
        name: ct.name,
        description: ct.description,
      }));
    return [...builtIns, ...selectableCustom];
  }, [customToolCapabilities, customTools]);

  const toolById = useMemo(() => new Map(availableTools.map((t) => [t.id, t])), [availableTools]);

  const pickerTools = useMemo(() => {
    const query = search.trim().toLowerCase();
    return availableTools.filter((tool) => {
      if (activeToolIdSet.has(tool.id)) return false;
      if (!query) return true;
      return tool.name.toLowerCase().includes(query) || tool.description.toLowerCase().includes(query);
    });
  }, [activeToolIdSet, availableTools, search]);

  const toggleTool = (toolId: string) => {
    const next = activeToolIdSet.has(toolId)
      ? activeToolIds.filter((id) => id !== toolId)
      : Array.from(new Set([...activeToolIds, toolId]));
    onMetadataPatch({ activeToolIds: next, toolSelectionMode: "explicit" });
  };

  const togglePendingTool = (toolId: string) => {
    setPendingToolIds((prev) => (prev.includes(toolId) ? prev.filter((id) => id !== toolId) : [...prev, toolId]));
  };

  const commitPendingTools = () => {
    if (pendingToolIds.length === 0) return;
    const merged = Array.from(new Set([...activeToolIds, ...pendingToolIds]));
    onMetadataPatch({ activeToolIds: merged, toolSelectionMode: "explicit" });
    setPendingToolIds([]);
    setShowPicker(false);
    setSearch("");
  };

  return (
    <Section
      id="chat-settings-agents"
      label="Function Calling"
      icon={<Wrench size="0.875rem" />}
      count={activeToolIds.length}
      help="Allow the model to call built-in or custom functions during replies."
    >
      <div className="space-y-2.5">
        <ToggleRow
          label="Enable Tool Use"
          description={chatToolStatusDescription(toolsEnabled, toolSelectionMode, activeToolIds.length)}
          checked={toolsEnabled}
          onToggle={() =>
            onMetadataPatch({
              enableTools: !toolsEnabled,
              toolSelectionMode,
            })
          }
        />

        {toolsEnabled && (
          <div className="space-y-2">
            {activeToolIds.length > 0 && (
              <div className="space-y-1.5">
                {activeToolIds.map((toolId) => {
                  const tool = toolById.get(toolId);
                  return (
                    <div
                      key={toolId}
                      className="flex items-center gap-2 rounded-lg bg-[var(--secondary)] px-2.5 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-[var(--foreground)]">
                          {tool?.name ?? toolId}
                        </span>
                        {tool?.description && (
                          <span className="block truncate text-[0.5625rem] text-[var(--muted-foreground)]">
                            {tool.description}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        title={`Remove ${tool?.name ?? toolId}`}
                        aria-label={`Remove ${tool?.name ?? toolId}`}
                        onClick={() => toggleTool(toolId)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                      >
                        <Trash2 size="0.75rem" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {!showPicker ? (
              <button
                type="button"
                onClick={() => {
                  setShowPicker(true);
                  setPendingToolIds([]);
                  setSearch("");
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
              >
                <Plus size="0.75rem" /> Add Functions
              </button>
            ) : (
              <PickerDropdown
                search={search}
                onSearchChange={setSearch}
                onClose={() => {
                  setShowPicker(false);
                  setPendingToolIds([]);
                }}
                placeholder="Search functions…"
                footer={
                  pendingToolIds.length > 0 ? (
                    <div className="border-t border-[var(--border)] p-2">
                      <button
                        type="button"
                        onClick={commitPendingTools}
                        className="w-full rounded-md bg-[var(--primary)] px-3 py-1.5 text-xs font-semibold text-[var(--primary-foreground)] transition-colors hover:bg-[var(--primary)]/90"
                      >
                        Add {pendingToolIds.length} Function{pendingToolIds.length === 1 ? "" : "s"}
                      </button>
                    </div>
                  ) : undefined
                }
              >
                {pickerTools.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">No available functions.</p>
                ) : (
                  pickerTools.map((tool) => {
                    const checked = pendingToolIds.includes(tool.id);
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => togglePendingTool(tool.id)}
                        className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]"
                      >
                        {checked ? (
                          <CheckSquare size="0.875rem" className="mt-0.5 shrink-0 text-[var(--primary)]" />
                        ) : (
                          <Square size="0.875rem" className="mt-0.5 shrink-0 text-[var(--muted-foreground)]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-[var(--foreground)]">{tool.name}</span>
                          {tool.description && (
                            <span className="block truncate text-[0.5625rem] text-[var(--muted-foreground)]">
                              {tool.description}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </PickerDropdown>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}
