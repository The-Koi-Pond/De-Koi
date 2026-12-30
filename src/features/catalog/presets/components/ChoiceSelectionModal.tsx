import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Shuffle } from "lucide-react";
import type { ChoiceOption, ChoiceVisibilityRule } from "../../../../engine/contracts/types/prompt";
import { boolish } from "../../../../engine/generation/runtime-records";
import { isRecord } from "../../../../engine/shared/value-readers";
import { Modal } from "../../../../shared/components/ui/Modal";
import { cn } from "../../../../shared/lib/utils";
import { useUpdateChatMetadata } from "../../chats/index";
import { usePresetFull, useUpdatePreset } from "../hooks/use-presets";
import { choiceOptionDisplayText, choiceVariableVisible } from "../lib/choice-display";
import { normalizeChoiceSelections, type ChoiceSelections } from "../lib/choice-selections";

export interface ChoiceSelectionModalProps {
  open: boolean;
  onClose: () => void;
  presetId: string | null;
  chatId: string;
  existingChoices?: ChoiceSelections;
}

interface NormalizedChoiceVariable {
  id: string;
  variableName: string;
  question: string;
  options: ChoiceOption[];
  multiSelect: boolean;
  randomPick: boolean;
  visibilityRule: ChoiceVisibilityRule | null;
}

function parseJsonMaybe(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function normalizeChoiceOptions(raw: unknown): ChoiceOption[] {
  const parsed = parseJsonMaybe(raw);
  if (!Array.isArray(parsed)) return [];
  const options: ChoiceOption[] = [];
  for (let index = 0; index < parsed.length; index += 1) {
    const item = parsed[index];
    if (!isRecord(item)) continue;
    const value = typeof item.value === "string" ? item.value : String(item.value ?? "");
    const label = typeof item.label === "string" && item.label.trim() ? item.label : value;
    const id = typeof item.id === "string" && item.id ? item.id : `opt_${index}`;
    const description = typeof item.description === "string" ? item.description : undefined;
    options.push({ id, label, value, ...(description !== undefined ? { description } : {}) });
  }
  return options;
}

function normalizeVisibilityRule(raw: unknown): ChoiceVisibilityRule | null {
  const parsed = parseJsonMaybe(raw);
  if (!isRecord(parsed)) return null;
  const variableName =
    typeof parsed.variableName === "string"
      ? parsed.variableName.trim()
      : typeof parsed.variable_name === "string"
        ? parsed.variable_name.trim()
        : "";
  const values = Array.isArray(parsed.values)
    ? parsed.values.filter((item): item is string => typeof item === "string")
    : [];
  if (!variableName || values.length === 0) return null;
  return { variableName, values };
}

function normalizeChoiceVariables(rawBlocks: unknown): NormalizedChoiceVariable[] {
  if (!Array.isArray(rawBlocks)) return [];
  const variables: NormalizedChoiceVariable[] = [];
  for (let index = 0; index < rawBlocks.length; index += 1) {
    const block = rawBlocks[index];
    if (!isRecord(block)) continue;
    const variableName =
      typeof block.variableName === "string"
        ? block.variableName.trim()
        : typeof block.variable_name === "string"
          ? block.variable_name.trim()
          : "";
    const options = normalizeChoiceOptions(block.options);
    if (!variableName || options.length === 0) continue;
    const id = typeof block.id === "string" && block.id ? block.id : `choice_${index}`;
    const question =
      typeof block.question === "string" && block.question.trim() ? block.question.trim() : "Choose an option";
    const multiSelect = boolish(block.multiSelect ?? block.multi_select, false);
    const randomPick = boolish(block.randomPick ?? block.random_pick, false);
    const visibilityRule = normalizeVisibilityRule(block.visibilityRule ?? block.visibility_rule);
    variables.push({ id, variableName, question, options, multiSelect, randomPick, visibilityRule });
  }
  return variables;
}

function normalizePresetDefaultChoices(preset: unknown): ChoiceSelections {
  if (!isRecord(preset)) return {};
  const raw = parseJsonMaybe(preset.defaultChoices ?? preset.default_choices);
  return normalizeChoiceSelections(raw);
}

function sanitizeSelectionForVariable(
  variable: NormalizedChoiceVariable,
  candidate: string | string[] | undefined,
): string | string[] | undefined {
  if (candidate === undefined) return undefined;
  const validValues = new Set(variable.options.map((option) => option.value));
  const isBooleanToggle = !variable.multiSelect && variable.options.length === 1;

  if (variable.multiSelect) {
    const values = Array.isArray(candidate) ? candidate : [candidate];
    return values.filter((value) => validValues.has(value));
  }

  const singleValue = Array.isArray(candidate) ? candidate[0] : candidate;
  if (typeof singleValue !== "string") return undefined;
  if (isBooleanToggle && singleValue === "") return "";
  return validValues.has(singleValue) ? singleValue : undefined;
}

export function ChoiceSelectionModal({
  open,
  onClose,
  presetId,
  chatId,
  existingChoices = {},
}: ChoiceSelectionModalProps) {
  const { data, isLoading, isError } = usePresetFull(presetId);
  const updateMetadata = useUpdateChatMetadata();
  const updatePreset = useUpdatePreset();
  const [overrides, setOverrides] = useState<ChoiceSelections>({});
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const wasOpenRef = useRef(open);

  const variables = useMemo(() => normalizeChoiceVariables(data?.choiceBlocks), [data?.choiceBlocks]);
  const presetDefaults = useMemo(() => normalizePresetDefaultChoices(data?.preset), [data?.preset]);
  const normalizedExisting = useMemo(() => normalizeChoiceSelections(existingChoices), [existingChoices]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setOverrides({});
      setSaveAsDefault(false);
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (open && presetId && !isLoading && (isError || variables.length === 0)) {
      onClose();
    }
  }, [isError, isLoading, onClose, open, presetId, variables.length]);

  const baseSelections = useMemo<ChoiceSelections>(() => {
    const result: ChoiceSelections = {};
    for (const variable of variables) {
      const fromExisting = sanitizeSelectionForVariable(variable, normalizedExisting[variable.variableName]);
      if (fromExisting !== undefined) {
        result[variable.variableName] = fromExisting;
        continue;
      }
      const fromDefault = sanitizeSelectionForVariable(variable, presetDefaults[variable.variableName]);
      if (fromDefault !== undefined) {
        result[variable.variableName] = fromDefault;
        continue;
      }
      result[variable.variableName] = variable.multiSelect ? [] : (variable.options[0]?.value ?? "");
    }
    return result;
  }, [normalizedExisting, presetDefaults, variables]);

  const selections = useMemo<ChoiceSelections>(
    () => ({ ...baseSelections, ...overrides }),
    [baseSelections, overrides],
  );

  const visibleVariables = useMemo(
    () => variables.filter((variable) => choiceVariableVisible(variable.visibilityRule, selections)),
    [selections, variables],
  );

  const setSingleValue = (variableName: string, value: string) => {
    setOverrides((current) => ({ ...current, [variableName]: value }));
  };

  const toggleMultiValue = (variableName: string, value: string) => {
    setOverrides((current) => {
      const active = current[variableName] ?? baseSelections[variableName];
      const list = Array.isArray(active) ? active : [];
      const next = list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
      return { ...current, [variableName]: next };
    });
  };

  const handleConfirm = () => {
    if (saveAsDefault && presetId) {
      updatePreset.mutate({ id: presetId, defaultChoices: selections });
    }
    updateMetadata.mutate(
      { id: chatId, presetChoices: selections },
      {
        onSuccess: () => onClose(),
      },
    );
  };

  return (
    <Modal open={open} onClose={onClose} title="Story options" width="max-w-lg">
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--muted-foreground)]">
          <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
          Loading story options...
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="space-y-4">
            {visibleVariables.map((variable) => {
              const current = selections[variable.variableName];
              const isBooleanToggle = !variable.multiSelect && variable.options.length === 1;
              const badgeLabel = variable.multiSelect
                ? variable.randomPick
                  ? "Random pick"
                  : "Multi-select"
                : isBooleanToggle
                  ? "Boolean toggle"
                  : null;

              return (
                <div
                  key={variable.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-3.5"
                >
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h4
                      title={`Preset variable {{${variable.variableName}}}`}
                      className="text-sm font-medium text-[var(--foreground)]"
                    >
                      {variable.question}
                    </h4>
                    {badgeLabel && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--primary)]/12 px-2 py-0.5 text-[0.625rem] font-medium text-[var(--primary)]">
                        {variable.multiSelect && variable.randomPick && <Shuffle size="0.625rem" aria-hidden="true" />}
                        {badgeLabel}
                      </span>
                    )}
                  </div>

                  {isBooleanToggle ? (
                    (() => {
                      const option = variable.options[0]!;
                      const enabled = current === option.value;
                      const detail = choiceOptionDisplayText(option);
                      return (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          onClick={() => setSingleValue(variable.variableName, enabled ? "" : option.value)}
                          className={cn(
                            "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                            enabled
                              ? "border-[var(--primary)]/50 bg-[var(--primary)]/10 text-[var(--foreground)]"
                              : "border-[var(--border)] bg-[var(--background)]/60 text-[var(--muted-foreground)] hover:bg-[var(--accent)]/50",
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[var(--foreground)]">{option.label}</div>
                            {detail && detail !== option.label && (
                              <div className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">{detail}</div>
                            )}
                          </div>
                          <span
                            className={cn(
                              "flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors",
                              enabled ? "bg-[var(--primary)] justify-end" : "bg-[var(--muted)] justify-start",
                            )}
                          >
                            <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                          </span>
                        </button>
                      );
                    })()
                  ) : variable.multiSelect ? (
                    <div className="space-y-1.5">
                      {variable.options.map((option) => {
                        const selectedValues = Array.isArray(current) ? current : [];
                        const checked = selectedValues.includes(option.value);
                        const detail = choiceOptionDisplayText(option);
                        return (
                          <label
                            key={option.id}
                            className={cn(
                              "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 transition-colors",
                              checked
                                ? "border-[var(--primary)]/50 bg-[var(--primary)]/10"
                                : "border-[var(--border)] bg-[var(--background)]/60 hover:bg-[var(--accent)]/40",
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleMultiValue(variable.variableName, option.value)}
                              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-[var(--foreground)]">{option.label}</div>
                              {detail && detail !== option.label && (
                                <div className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">{detail}</div>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="space-y-1.5" role="radiogroup" aria-label={variable.question}>
                      {variable.options.map((option) => {
                        const checked = current === option.value;
                        const detail = choiceOptionDisplayText(option);
                        return (
                          <label
                            key={option.id}
                            className={cn(
                              "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 transition-colors",
                              checked
                                ? "border-[var(--primary)]/50 bg-[var(--primary)]/10"
                                : "border-[var(--border)] bg-[var(--background)]/60 hover:bg-[var(--accent)]/40",
                            )}
                          >
                            <input
                              type="radio"
                              name={`choice-${variable.id}`}
                              checked={checked}
                              onChange={() => setSingleValue(variable.variableName, option.value)}
                              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-[var(--foreground)]">{option.label}</div>
                              {detail && detail !== option.label && (
                                <div className="mt-0.5 text-[0.6875rem] text-[var(--muted-foreground)]">{detail}</div>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="sticky -bottom-4 z-10 -mx-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--card)] px-5 py-3">
            <button
              type="button"
              role="switch"
              aria-checked={saveAsDefault}
              onClick={() => setSaveAsDefault((current) => !current)}
              className="flex items-center gap-2 text-xs text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
            >
              <span
                className={cn(
                  "flex h-4 w-7 items-center rounded-full p-0.5 transition-colors",
                  saveAsDefault ? "bg-[var(--primary)] justify-end" : "bg-[var(--muted)] justify-start",
                )}
              >
                <span className="h-3 w-3 rounded-full bg-white shadow-sm" />
              </span>
              Save as default
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={updateMetadata.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-[var(--primary)] px-3.5 py-1.5 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {updateMetadata.isPending ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : (
                  <Check size="0.75rem" aria-hidden="true" />
                )}
                Confirm Choices
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
