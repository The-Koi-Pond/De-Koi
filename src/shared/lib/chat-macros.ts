import { resolveMacros, type MacroContext } from "../../engine/shared/macros/macro-engine";
import { normalizeChatCharacterIds } from "./chat-display";

interface MacroCharacterData {
  name?: string;
  description?: string;
  personality?: string;
  backstory?: string;
  appearance?: string;
  scenario?: string;
  example?: string;
  systemPrompt?: string;
  postHistoryInstructions?: string;
}

interface MacroPersonaData {
  id?: string;
  personaId?: string;
  name?: string;
  description?: string;
  personality?: string;
  backstory?: string;
  appearance?: string;
  scenario?: string;
}

interface MessageMacroContextInput {
  userName?: string;
  persona?: MacroPersonaData | null;
  primaryCharacter?: MacroCharacterData | null;
  characters?: readonly MacroCharacterData[];
  lastInput?: string;
  chatId?: string;
  variables?: Record<string, string>;
}

interface ChatMacroSource {
  id?: string;
  characterIds?: unknown;
  personaId?: string | null;
  mode?: string;
}

interface CharacterRowLike {
  id: string;
  data: unknown;
}

const PROMPT_PREVIEW_MACRO_RE = /^\{\{\s*(?:prompt|prompt_preview|preview_prompt)\s*\}\}$/i;

function asRecord(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function isTruthyFlag(value: unknown): boolean {
  return value === true || value === "true";
}

function appendActivePersonaAltDescriptions(
  baseDescription: string | undefined,
  rawAltDescriptions: unknown,
): string | undefined {
  const parts: string[] = [];
  if (typeof baseDescription === "string" && baseDescription.length > 0) {
    parts.push(baseDescription);
  }

  if (Array.isArray(rawAltDescriptions)) {
    for (const entry of rawAltDescriptions) {
      const record = asRecord(entry);
      if (!isTruthyFlag(record.active)) continue;
      const content = typeof record.content === "string" ? record.content.trim() : "";
      if (content) {
        parts.push(content);
      }
    }
  }

  return parts.length > 0 ? parts.join("\n") : baseDescription;
}

function extractCharacterData(row: CharacterRowLike): MacroCharacterData {
  const data = asRecord(row.data);
  const extensions = asRecord(data.extensions);

  return {
    name: readOptionalString(data.name),
    description: readOptionalString(data.description),
    personality: readOptionalString(data.personality),
    backstory: readOptionalString(extensions.backstory) ?? readOptionalString(data.backstory),
    appearance: readOptionalString(extensions.appearance) ?? readOptionalString(data.appearance),
    scenario: readOptionalString(data.scenario),
    example: readOptionalString(data.mes_example) ?? readOptionalString(data.example),
    systemPrompt: readOptionalString(data.system_prompt) ?? readOptionalString(data.systemPrompt),
    postHistoryInstructions:
      readOptionalString(data.post_history_instructions) ?? readOptionalString(data.postHistoryInstructions),
  };
}

function extractPersonaData(raw: Record<string, unknown>): MacroPersonaData {
  const nested = asRecord(raw.data);
  const extensions = asRecord(nested.extensions ?? raw.extensions);
  const baseDescription = readOptionalString(nested.description) ?? readOptionalString(raw.description);
  const altSource = nested.altDescriptions ?? raw.altDescriptions ?? extensions.altDescriptions;

  return {
    id: readOptionalString(raw.id),
    name: readOptionalString(nested.name) ?? readOptionalString(raw.name),
    description: appendActivePersonaAltDescriptions(baseDescription, altSource),
    personality: readOptionalString(nested.personality) ?? readOptionalString(raw.personality),
    backstory: readOptionalString(nested.backstory) ?? readOptionalString(raw.backstory),
    appearance: readOptionalString(nested.appearance) ?? readOptionalString(raw.appearance),
    scenario: readOptionalString(nested.scenario) ?? readOptionalString(raw.scenario),
  };
}

export function getChatCharacterIds(chat: { characterIds?: unknown } | null | undefined): string[] {
  return normalizeChatCharacterIds(chat?.characterIds);
}

export function buildMessageMacroContext(input: MessageMacroContextInput): MacroContext {
  const primaryCharacter = input.primaryCharacter ?? input.characters?.[0] ?? null;
  const characterList =
    input.characters && input.characters.length > 0 ? input.characters : primaryCharacter ? [primaryCharacter] : [];

  const user = input.persona?.name?.trim() || input.userName?.trim() || "User";
  const char = primaryCharacter?.name?.trim() || "";

  const characterProfiles = characterList
    .filter((entry) => Boolean(entry.name?.trim()))
    .map((entry) => ({
      name: entry.name!.trim(),
      description: entry.description,
      personality: entry.personality,
      backstory: entry.backstory,
      appearance: entry.appearance,
      scenario: entry.scenario,
      example: entry.example,
      systemPrompt: entry.systemPrompt,
      postHistoryInstructions: entry.postHistoryInstructions,
    }));

  return {
    user,
    char,
    characters: characterProfiles.map((profile) => profile.name),
    characterProfiles: characterProfiles.length > 0 ? characterProfiles : undefined,
    variables: input.variables ? { ...input.variables } : {},
    lastInput: input.lastInput,
    chatId: input.chatId,
    characterFields: primaryCharacter
      ? {
          description: primaryCharacter.description,
          personality: primaryCharacter.personality,
          backstory: primaryCharacter.backstory,
          appearance: primaryCharacter.appearance,
          scenario: primaryCharacter.scenario,
          example: primaryCharacter.example,
          systemPrompt: primaryCharacter.systemPrompt,
          postHistoryInstructions: primaryCharacter.postHistoryInstructions,
        }
      : undefined,
    personaFields: input.persona
      ? {
          description: input.persona.description,
          personality: input.persona.personality,
          backstory: input.persona.backstory,
          appearance: input.persona.appearance,
          scenario: input.persona.scenario,
        }
      : undefined,
  };
}

export function resolveMessageMacros(template: string, input: MessageMacroContextInput): string {
  if (!template || !template.includes("{{")) {
    return template;
  }
  return resolveMacros(template, buildMessageMacroContext(input), { trimResult: false });
}

export function createMessageMacroResolver(input: MessageMacroContextInput): (template: string) => string {
  const baseContext = buildMessageMacroContext(input);
  return (template: string): string => {
    if (!template || !template.includes("{{")) {
      return template;
    }
    return resolveMacros(template, { ...baseContext, variables: { ...baseContext.variables } }, { trimResult: false });
  };
}

export function isPromptPreviewMacro(text: string): boolean {
  return PROMPT_PREVIEW_MACRO_RE.test(text.trim());
}

export function createInputMacroResolverForChat(
  chat: ChatMacroSource | null | undefined,
  characters: readonly CharacterRowLike[] | undefined,
  personas: readonly Record<string, unknown>[] | undefined,
  lastInput?: string,
): (template: string) => string {
  const charIds = getChatCharacterIds(chat);
  const characterById = new Map<string, CharacterRowLike>();
  if (characters) {
    for (const row of characters) {
      characterById.set(row.id, row);
    }
  }

  const selectedCharacters: MacroCharacterData[] = [];
  for (const id of charIds) {
    const row = characterById.get(id);
    if (row) {
      selectedCharacters.push(extractCharacterData(row));
    }
  }

  let matchedPersonaRow: Record<string, unknown> | undefined;
  if (personas && personas.length > 0) {
    if (chat?.personaId) {
      matchedPersonaRow = personas.find((entry) => entry.id === chat.personaId);
    }
    if (!matchedPersonaRow) {
      matchedPersonaRow = personas.find((entry) => isTruthyFlag(entry.isActive));
    }
  }

  const persona = matchedPersonaRow ? extractPersonaData(matchedPersonaRow) : null;

  return createMessageMacroResolver({
    chatId: chat?.id,
    persona,
    primaryCharacter: selectedCharacters[0] ?? null,
    characters: selectedCharacters,
    lastInput,
  });
}
