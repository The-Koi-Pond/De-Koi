import type { LlmGateway, LlmRequest } from "../capabilities/llm";
import type { StorageGateway } from "../capabilities/storage";
import { createInlineThinkingStreamParser, extractLeadingThinkingBlocks } from "../generation-core/llm/inline-thinking";
import {
  boolish,
  bySortOrder,
  isRecord,
  parseRecord,
  readString,
  stringArray,
  type JsonRecord,
} from "./runtime-records";

export interface PromptReviewInput {
  presetId: string;
  connectionId: string;
  streaming?: boolean;
  focusAreas?: string[];
}

export type PromptReviewEvent =
  { type: "token"; data: string } | { type: "done"; data: string } | { type: "error"; data: string };

const EMPTY_REVIEW_ERROR = "Prompt Reviewer returned an empty review. Try again or use a different model/provider.";

const DEFAULT_FOCUS_AREAS = ["clarity", "consistency", "coverage", "token_efficiency"];

const REVIEWER_SYSTEM_PROMPT = `You are an expert prompt engineer reviewing prompt presets for AI roleplay applications. Analyze the prompt structure and content, then return a structured review in JSON:

{
  "overall_score": 8,
  "summary": "Brief 1-2 sentence overall assessment",
  "sections": [
    {
      "area": "clarity",
      "score": 8,
      "findings": "What you found",
      "suggestions": ["Specific improvement 1", "Specific improvement 2"]
    }
  ],
  "token_estimate": 2500,
  "warnings": ["Any critical issues"],
  "best_practices": ["Things done well"]
}

Review areas:
- clarity: Are instructions clear and unambiguous?
- consistency: Are there contradictory instructions?
- coverage: Are all important aspects covered?
- jailbreak_safety: Are there safeguards and obvious bypass risks?
- token_efficiency: Is the prompt concise and context-efficient?
- role_balance: Are system/user/assistant roles used appropriately?

Be specific and actionable. Reference exact sections when possible.`;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
}

function orderEnabledSections(sections: JsonRecord[], sectionOrder: readonly string[]): JsonRecord[] {
  const enabled = sections.filter((section) => boolish(section.enabled, true));
  const byId = new Map<string, JsonRecord>();
  for (const section of enabled) {
    const id = readString(section.id).trim();
    if (id && !byId.has(id)) byId.set(id, section);
  }

  const ordered: JsonRecord[] = [];
  const placed = new Set<string>();
  for (const rawId of sectionOrder) {
    const id = rawId.trim();
    if (!id || placed.has(id)) continue;
    const section = byId.get(id);
    if (section) {
      ordered.push(section);
      placed.add(id);
    }
  }

  const remaining = enabled.filter((section) => {
    const id = readString(section.id).trim();
    return !id || !placed.has(id);
  });
  remaining.sort(bySortOrder);

  return [...ordered, ...remaining];
}

function formatVariableLines(preset: JsonRecord, choiceBlocks: JsonRecord[]): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  const defaultChoices = parseRecord(preset.defaultChoices);
  const variableValues = parseRecord(preset.variableValues);

  for (const block of choiceBlocks) {
    const variableName = readString(block.variableName).trim();
    if (!variableName) continue;
    const blockId = readString(block.id).trim();
    const options = Array.isArray(block.options) ? block.options.filter(isRecord) : [];
    const selectedRaw = defaultChoices[blockId] ?? defaultChoices[variableName];
    const selectedIds = Array.isArray(selectedRaw)
      ? selectedRaw.map((entry) => readString(entry).trim()).filter(Boolean)
      : readString(selectedRaw).trim()
        ? [readString(selectedRaw).trim()]
        : [];

    let displayValue = "";
    if (selectedIds.length > 0) {
      const separator = readString(block.separator, ", ");
      displayValue = selectedIds
        .map((selectedId) => {
          const matched = options.find(
            (opt) => readString(opt.id).trim() === selectedId || readString(opt.value).trim() === selectedId,
          );
          return matched ? readString(matched.label || matched.value, selectedId) : selectedId;
        })
        .filter(Boolean)
        .join(separator);
    } else if (options.length > 0) {
      const first = options[0]!;
      displayValue = readString(first.label || first.value);
    } else {
      displayValue = readString(variableValues[variableName]);
    }

    if (displayValue) {
      lines.push(`- ${variableName}: ${displayValue}`);
      seen.add(variableName);
    }
  }

  for (const [key, value] of Object.entries(variableValues)) {
    const trimmedKey = key.trim();
    if (!trimmedKey || seen.has(trimmedKey)) continue;
    const text = readString(value).trim();
    if (text) {
      lines.push(`- ${trimmedKey}: ${text}`);
      seen.add(trimmedKey);
    }
  }

  return lines;
}

function assemblePromptForReview(
  preset: JsonRecord,
  sections: JsonRecord[],
  groups: JsonRecord[],
  choiceBlocks: JsonRecord[],
): string {
  const sectionOrder = stringArray(preset.sectionOrder);
  const orderedSections = orderEnabledSections(sections, sectionOrder);

  const groupNameById = new Map<string, string>();
  for (const group of groups) {
    const id = readString(group.id).trim();
    const name = readString(group.name).trim();
    if (id && name) groupNameById.set(id, name);
  }

  const blocks: string[] = [];
  const variableLines = formatVariableLines(preset, choiceBlocks);
  if (variableLines.length > 0 && orderedSections.length > 0) {
    blocks.push(`[Preset Variables]\n${variableLines.join("\n")}`);
  }

  orderedSections.forEach((section, index) => {
    const role = readString(section.role, "system").trim().toUpperCase();
    const name = readString(section.name || section.identifier, "Untitled");
    const groupId = readString(section.groupId).trim();
    const groupName = groupId ? groupNameById.get(groupId) : undefined;
    const headerName = groupName ? `${groupName} / ${name}` : name;
    const content = readString(section.content).trim() || "(empty)";
    blocks.push(`[Message ${index + 1} | ${role} | ${headerName}]\n${content}`);
  });

  if (blocks.length === 0) {
    return "(Preset has no enabled sections.)";
  }

  return blocks.join("\n\n---\n\n");
}

function buildReviewUserPrompt(preset: JsonRecord, assembledPrompt: string, focusAreas?: string[]): string {
  const areas = focusAreas?.length ? focusAreas : DEFAULT_FOCUS_AREAS;
  const headerLines = [
    `Preset Name: ${readString(preset.name, "Untitled")}`,
    `Wrap Format: ${readString(preset.wrapFormat, "xml")}`,
  ];
  const description = readString(preset.description);
  if (description) {
    headerLines.push(`Description: ${description}`);
  }

  return [
    `Review this prompt preset. Focus areas: ${areas.join(", ")}`,
    "",
    headerLines.join("\n"),
    "",
    `Assembled Prompt (${assembledPrompt.length} characters):`,
    "",
    assembledPrompt,
  ].join("\n");
}

function normalizeReviewOutput(raw: string): string {
  const cleaned = extractLeadingThinkingBlocks(raw).cleanText.trim();
  if (!cleaned) return "";
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (isRecord(parsed)) {
      return JSON.stringify(parsed, null, 2);
    }
  } catch {
    // Non-JSON review text is preserved verbatim.
  }
  return cleaned;
}

export async function* reviewPromptPreset(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: PromptReviewInput,
  signal?: AbortSignal,
): AsyncGenerator<PromptReviewEvent> {
  throwIfAborted(signal);

  const rawPreset = await deps.storage.get<unknown>("prompts", input.presetId);
  throwIfAborted(signal);
  if (!isRecord(rawPreset)) {
    throw new Error("Prompt preset not found.");
  }

  let preset: JsonRecord = rawPreset;
  let sections: JsonRecord[] = [];
  let groups: JsonRecord[] = [];
  let choiceBlocks: JsonRecord[] = [];

  let loadedFull = false;
  if (typeof deps.storage.promptFull === "function") {
    try {
      const full = await deps.storage.promptFull<unknown>(input.presetId);
      throwIfAborted(signal);
      if (isRecord(full)) {
        loadedFull = true;
        if (isRecord(full.preset)) {
          preset = { ...rawPreset, ...full.preset };
        }
        sections = Array.isArray(full.sections) ? full.sections.filter(isRecord) : [];
        groups = Array.isArray(full.groups) ? full.groups.filter(isRecord) : [];
        choiceBlocks = Array.isArray(full.choiceBlocks) ? full.choiceBlocks.filter(isRecord) : [];
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }

  if (!loadedFull) {
    const fallbackSections = await deps.storage.list<unknown>("prompt-sections", {
      filters: { presetId: input.presetId },
    });
    throwIfAborted(signal);
    sections = fallbackSections.filter(isRecord);
  }

  const assembledPrompt = assemblePromptForReview(preset, sections, groups, choiceBlocks);
  const request: LlmRequest = {
    connectionId: input.connectionId,
    messages: [
      { role: "system", content: REVIEWER_SYSTEM_PROMPT },
      { role: "user", content: buildReviewUserPrompt(preset, assembledPrompt, input.focusAreas) },
    ],
    parameters: {
      temperature: 0.7,
      maxTokens: 8192,
      responseFormat: "json_object",
    },
  };

  throwIfAborted(signal);

  if (input.streaming) {
    const parser = createInlineThinkingStreamParser();
    let visibleText = "";

    for await (const chunk of deps.llm.stream(request, signal)) {
      throwIfAborted(signal);
      if (chunk.type === "error") {
        const chunkRecord = chunk as unknown as JsonRecord;
        const errorMessage = readString(chunkRecord.error ?? chunk.text ?? chunk.data).trim();
        if (errorMessage) {
          yield { type: "error", data: errorMessage };
          return;
        }
        break;
      }
      if (chunk.type === "token") {
        const rawText = typeof chunk.text === "string" ? chunk.text : typeof chunk.data === "string" ? chunk.data : "";
        if (!rawText) continue;
        for (const part of parser.push(rawText)) {
          if (part.type === "content" && part.text) {
            visibleText += part.text;
            yield { type: "token", data: part.text };
          }
        }
      }
    }

    for (const part of parser.flush()) {
      if (part.type === "content" && part.text) {
        visibleText += part.text;
        yield { type: "token", data: part.text };
      }
    }

    const normalized = normalizeReviewOutput(visibleText);
    if (!normalized) {
      yield { type: "error", data: EMPTY_REVIEW_ERROR };
      return;
    }

    yield { type: "done", data: normalized };
    return;
  }

  const rawOutput = await deps.llm.complete(request, signal, { cancelOnAbort: true });
  throwIfAborted(signal);

  const normalized = normalizeReviewOutput(rawOutput);
  if (!normalized) {
    yield { type: "error", data: EMPTY_REVIEW_ERROR };
    return;
  }

  yield { type: "token", data: normalized };
  yield { type: "done", data: normalized };
}
