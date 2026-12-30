import { formatZonedDate, formatZonedIsoDateTime, formatZonedTime, getZonedWeekdayName } from "../time/timezone";

export interface MacroContext {
  user: string;
  char: string;
  characters: string[];
  characterProfiles?: Array<{
    name: string;
    description?: string;
    personality?: string;
    backstory?: string;
    appearance?: string;
    scenario?: string;
    example?: string;
    systemPrompt?: string;
    postHistoryInstructions?: string;
  }>;
  variables: Record<string, string>;
  lastInput?: string;
  lastMessage?: string;
  lastUserMessage?: string;
  lastCharMessage?: string;
  idleSince?: string | Date | number | null;
  chatId?: string;
  model?: string;
  agentData?: Record<string, string>;
  timeZone?: string;
  groupNotMuted?: string[];
  characterFields?: {
    description?: string;
    personality?: string;
    backstory?: string;
    appearance?: string;
    scenario?: string;
    example?: string;
    systemPrompt?: string;
    postHistoryInstructions?: string;
  };
  personaFields?: {
    description?: string;
    personality?: string;
    backstory?: string;
    appearance?: string;
    scenario?: string;
  };
}

export interface ResolveMacroOptions {
  trimResult?: boolean;
  deferCharacterMacros?: "names" | "all";
}

export interface SupportedMacroDefinition {
  syntax: string;
  description: string;
  category: string;
}

type CharacterProfile = NonNullable<MacroContext["characterProfiles"]>[number];

const MAX_CHARACTER_FIELD_RESOLUTION_DEPTH = 4;
const MAX_VARIABLE_EXPANSION_DEPTH = 8;
const MAX_TOTAL_VARIABLE_SIZE = 1_000_000;
const MAX_DICE_ROLL_COUNT = 10_000;
const MAX_DICE_SIDES = 1_000_000;
const MAX_RANDOM_RANGE = 1_000_000;

const DEFERRED_PREFIX = "\x1eMARINARA_DEFERRED_CHARACTER_";
const DEFERRED_SUFFIX = "\x1f";
const DEFERRED_IF_PREFIX = `${DEFERRED_PREFIX}IF:`;

const DEFERRED_FIELD_TOKENS = {
  CHAR: `${DEFERRED_PREFIX}CHAR${DEFERRED_SUFFIX}`,
  DESCRIPTION: `${DEFERRED_PREFIX}DESCRIPTION${DEFERRED_SUFFIX}`,
  PERSONALITY: `${DEFERRED_PREFIX}PERSONALITY${DEFERRED_SUFFIX}`,
  BACKSTORY: `${DEFERRED_PREFIX}BACKSTORY${DEFERRED_SUFFIX}`,
  APPEARANCE: `${DEFERRED_PREFIX}APPEARANCE${DEFERRED_SUFFIX}`,
  SCENARIO: `${DEFERRED_PREFIX}SCENARIO${DEFERRED_SUFFIX}`,
  EXAMPLE: `${DEFERRED_PREFIX}EXAMPLE${DEFERRED_SUFFIX}`,
  SYSTEM_PROMPT: `${DEFERRED_PREFIX}SYSTEM_PROMPT${DEFERRED_SUFFIX}`,
  POST_HISTORY: `${DEFERRED_PREFIX}POST_HISTORY${DEFERRED_SUFFIX}`,
} as const;

export const SUPPORTED_MACROS: SupportedMacroDefinition[] = [
  { syntax: "{{user}}", description: "Active persona or user display name.", category: "Identity" },
  { syntax: "{{userName}}", description: "Alias for {{user}}.", category: "Identity" },
  { syntax: "{{char}}", description: "Active character name.", category: "Identity" },
  { syntax: "{{charName}}", description: "Alias for {{char}}.", category: "Identity" },
  { syntax: "{{characters}}", description: "Comma-separated list of characters in the chat.", category: "Identity" },
  { syntax: "{{group}}", description: "Comma-separated list of group characters.", category: "Identity" },
  {
    syntax: "{{groupNotMuted}}",
    description: "Comma-separated list of active non-muted characters.",
    category: "Identity",
  },
  { syntax: "{{notChar}}", description: "Other participants in the chat besides {{char}}.", category: "Identity" },

  { syntax: "{{description}}", description: "Character description.", category: "Character" },
  { syntax: "{{personality}}", description: "Character personality.", category: "Character" },
  { syntax: "{{backstory}}", description: "Character backstory.", category: "Character" },
  { syntax: "{{appearance}}", description: "Character appearance.", category: "Character" },
  { syntax: "{{scenario}}", description: "Scene or character scenario.", category: "Character" },
  { syntax: "{{example}}", description: "Character example dialogue.", category: "Character" },
  { syntax: "{{mesExamples}}", description: "Alias for {{example}}.", category: "Character" },
  { syntax: "{{mesExamplesRaw}}", description: "Raw character example dialogue.", category: "Character" },
  { syntax: "{{charSysInfo}}", description: "Character system prompt override.", category: "Character" },
  { syntax: "{{charPostHistory}}", description: "Character post-history instructions.", category: "Character" },

  { syntax: "{{persona}}", description: "Active persona description.", category: "Persona" },
  { syntax: "{{personaDescription}}", description: "Active persona description.", category: "Persona" },
  { syntax: "{{personaPersonality}}", description: "Active persona personality.", category: "Persona" },
  { syntax: "{{personaBackstory}}", description: "Active persona backstory.", category: "Persona" },
  { syntax: "{{personaAppearance}}", description: "Active persona appearance.", category: "Persona" },
  { syntax: "{{personaScenario}}", description: "Active persona scenario.", category: "Persona" },

  { syntax: "{{input}}", description: "Latest user input.", category: "Chat & History" },
  { syntax: "{{lastMessage}}", description: "Most recent visible message.", category: "Chat & History" },
  { syntax: "{{lastUserMessage}}", description: "Most recent visible user message.", category: "Chat & History" },
  { syntax: "{{lastCharMessage}}", description: "Most recent visible character message.", category: "Chat & History" },
  {
    syntax: "{{idle_duration}}",
    description: "Humanized time elapsed since the prior user message.",
    category: "Chat & History",
  },
  { syntax: "{{model}}", description: "Active model identifier.", category: "Chat & History" },
  { syntax: "{{chatId}}", description: "Current chat identifier.", category: "Chat & History" },
  { syntax: "{{agent::TYPE}}", description: "Context payload from the named agent type.", category: "Chat & History" },

  { syntax: "{{date}}", description: "Current local date (YYYY-MM-DD).", category: "Date & Time" },
  { syntax: "{{isodate}}", description: "Current ISO date (YYYY-MM-DD).", category: "Date & Time" },
  { syntax: "{{time}}", description: "Current local time (HH:MM).", category: "Date & Time" },
  { syntax: "{{datetime}}", description: "Current ISO date and time with offset.", category: "Date & Time" },
  { syntax: "{{isotime}}", description: "Current ISO date and time with offset.", category: "Date & Time" },
  { syntax: "{{weekday}}", description: "Current weekday name.", category: "Date & Time" },

  { syntax: "{{random::A::B}}", description: "Pick a random option (supports @weight).", category: "Random & Dice" },
  {
    syntax: "{{random:a,b,c}}",
    description: "Pick a random item from a comma-separated list.",
    category: "Random & Dice",
  },
  { syntax: "{{random:1:10}}", description: "Pick a random integer in an inclusive range.", category: "Random & Dice" },
  {
    syntax: "{{pick::A::B}}",
    description: "Deterministically pick an option per chat and position.",
    category: "Random & Dice",
  },
  {
    syntax: "{{roll:1d20+5}}",
    description: "Roll dice notation (e.g. d20, 2d6-1, or {{roll 6}}).",
    category: "Random & Dice",
  },

  { syntax: "{{setvar::name::value}}", description: "Store a macro variable.", category: "Variables" },
  { syntax: "{{getvar::name}}", description: "Read a macro variable.", category: "Variables" },
  {
    syntax: "{{addvar::name::value}}",
    description: "Add to a numeric variable or append text.",
    category: "Variables",
  },
  { syntax: "{{incvar::name}}", description: "Increment a numeric variable by 1.", category: "Variables" },
  { syntax: "{{decvar::name}}", description: "Decrement a numeric variable by 1.", category: "Variables" },

  { syntax: "{{#if cond}}...{{else}}...{{/if}}", description: "Conditional block.", category: "Logic & Formatting" },
  {
    syntax: "{{uppercase}}...{{/uppercase}}",
    description: "Convert enclosed text to uppercase.",
    category: "Logic & Formatting",
  },
  {
    syntax: "{{lowercase}}...{{/lowercase}}",
    description: "Convert enclosed text to lowercase.",
    category: "Logic & Formatting",
  },
  { syntax: "{{newline}}", description: "Insert a line break.", category: "Logic & Formatting" },
  { syntax: "{{trim}}", description: "Trim surrounding whitespace.", category: "Logic & Formatting" },
  { syntax: "{{// comment}}", description: "Comment stripped before generation.", category: "Logic & Formatting" },
  { syntax: "{{noop}}", description: "Expands to nothing.", category: "Logic & Formatting" },
];

const CHARACTER_MACRO_DETECT_RE =
  /\{\{\s*(?:char|charName|description|personality|backstory|appearance|scenario|example|mesExamples|mesExamplesRaw|charSysInfo|charPostHistory)\s*\}\}/i;

const CHARACTER_NAME_IDENTIFIERS = new Set(["char", "charname", "character", "speaker"]);
const CHARACTER_FIELD_IDENTIFIERS = new Set([
  "description",
  "personality",
  "backstory",
  "appearance",
  "scenario",
  "example",
  "mesexamples",
  "mesexamplesraw",
  "charsysinfo",
  "charposthistory",
]);

const FALSY_LITERALS = new Set(["", "false", "0", "no", "off", "null", "undefined"]);

function fnv1aMurmurHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

function unquoteOperand(raw: string): { quoted: boolean; value: string } {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === "\u201c" && last === "\u201d") ||
      (first === "\u2018" && last === "\u2019")
    ) {
      return { quoted: true, value: trimmed.slice(1, -1) };
    }
  }
  return { quoted: false, value: trimmed };
}

function stripBannedMacros(template: string): string {
  let out = "";
  let i = 0;
  while (i < template.length) {
    if (template[i] === "{" && template[i + 1] === "{") {
      const rest = template.slice(i + 2);
      const match = rest.match(/^\s*banned(?=\s|\}\})/i);
      if (match) {
        let depth = 1;
        let cursor = i + 2 + match[0].length;
        while (cursor < template.length && depth > 0) {
          if (template[cursor] === "{" && template[cursor + 1] === "{") {
            depth += 1;
            cursor += 2;
          } else if (template[cursor] === "}" && template[cursor + 1] === "}") {
            depth -= 1;
            cursor += 2;
          } else {
            cursor += 1;
          }
        }
        if (depth === 0) {
          i = cursor;
          continue;
        }
      }
    }
    out += template[i]!;
    i += 1;
  }
  return out;
}

function conditionDependsOnCharacter(condition: string, mode: "names" | "all"): boolean {
  if (/\{\{\s*(?:char|charName)\s*\}\}/i.test(condition)) return true;
  if (mode === "all" && CHARACTER_MACRO_DETECT_RE.test(condition)) return true;

  const strippedQuotes = condition
    .replace(/"[^"]*"/g, " ")
    .replace(/'[^']*'/g, " ")
    .replace(/\u201c[^\u201d]*\u201d/g, " ")
    .replace(/\u2018[^\u2019]*\u2019/g, " ");
  const tokens = strippedQuotes.match(/[A-Za-z_][\w.-]*/g) ?? [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (CHARACTER_NAME_IDENTIFIERS.has(lower)) return true;
    if (mode === "all" && CHARACTER_FIELD_IDENTIFIERS.has(lower)) return true;
  }
  return false;
}

function resolveConditionOperand(raw: string, ctx: MacroContext): string {
  const { quoted, value } = unquoteOperand(raw);
  if (quoted) {
    return value.includes("{{") ? resolveMacrosInternal(value, ctx, { trimResult: false }, 1) : value;
  }
  if (value.includes("{{")) {
    return resolveMacrosInternal(value, ctx, { trimResult: false }, 1);
  }
  const lower = value.toLowerCase();
  if (CHARACTER_NAME_IDENTIFIERS.has(lower)) return ctx.char;
  if (lower === "user" || lower === "username") return ctx.user;
  if (lower === "model") return ctx.model ?? "";
  if (lower === "chatid") return ctx.chatId ?? "";
  if (lower === "input") return ctx.lastInput ?? "";
  if (lower === "description") return ctx.characterFields?.description ?? "";
  if (lower === "personality") return ctx.characterFields?.personality ?? "";
  if (lower === "backstory") return ctx.characterFields?.backstory ?? "";
  if (lower === "appearance") return ctx.characterFields?.appearance ?? "";
  if (lower === "scenario") return ctx.characterFields?.scenario ?? "";
  if (lower === "example" || lower === "mesexamples" || lower === "mesexamplesraw") {
    return ctx.characterFields?.example ?? "";
  }
  if (lower === "charsysinfo") return ctx.characterFields?.systemPrompt ?? "";
  if (lower === "charposthistory") return ctx.characterFields?.postHistoryInstructions ?? "";
  if (Object.prototype.hasOwnProperty.call(ctx.variables, value)) {
    return ctx.variables[value] ?? "";
  }
  return value;
}

function isTruthyConditionValue(value: string): boolean {
  return !FALSY_LITERALS.has(value.trim().toLowerCase());
}

const CONDITION_OPERATOR_RE =
  /^([\s\S]+?)\s+(is\s+not|not\s+contains|not\s+includes|contains|includes|is)\s+([\s\S]+)$/i;
const CONDITION_SYMBOL_OPERATOR_RE = /^([\s\S]+?)\s*(!=|==|=)\s*([\s\S]+)$/;

function evaluateCondition(condition: string, ctx: MacroContext): boolean {
  const trimmed = condition.trim();
  if (!trimmed) return false;

  const symbolMatch = trimmed.match(CONDITION_SYMBOL_OPERATOR_RE);
  if (symbolMatch) {
    const left = resolveConditionOperand(symbolMatch[1]!, ctx);
    const op = symbolMatch[2]!;
    const right = resolveConditionOperand(symbolMatch[3]!, ctx);
    const eq = left.trim().toLowerCase() === right.trim().toLowerCase();
    return op === "!=" ? !eq : eq;
  }

  const wordMatch = trimmed.match(CONDITION_OPERATOR_RE);
  if (wordMatch) {
    const left = resolveConditionOperand(wordMatch[1]!, ctx);
    const op = wordMatch[2]!.toLowerCase().replace(/\s+/g, " ");
    const right = resolveConditionOperand(wordMatch[3]!, ctx);
    if (op === "is") return left.trim().toLowerCase() === right.trim().toLowerCase();
    if (op === "is not") return left.trim().toLowerCase() !== right.trim().toLowerCase();
    if (op === "contains" || op === "includes") return left.toLowerCase().includes(right.toLowerCase());
    if (op === "not contains" || op === "not includes") return !left.toLowerCase().includes(right.toLowerCase());
  }

  const resolved = resolveConditionOperand(trimmed, ctx);
  return isTruthyConditionValue(resolved);
}

interface ParsedIfBlock {
  start: number;
  end: number;
  condition: string;
  truthy: string;
  falsy: string;
}

function findNextIfBlock(template: string, fromIndex: number): ParsedIfBlock | null {
  const openRe = /\{\{\s*#if\s+([\s\S]*?)\}\}/gi;
  openRe.lastIndex = fromIndex;
  const openMatch = openRe.exec(template);
  if (!openMatch) return null;

  const start = openMatch.index;
  const condition = openMatch[1]!.trim();
  const bodyStart = openMatch.index + openMatch[0].length;

  const tokenRe = /\{\{\s*(?:#if\b[\s\S]*?|else|\/if)\s*\}\}/gi;
  tokenRe.lastIndex = bodyStart;

  let depth = 1;
  let elseStart = -1;
  let elseEnd = -1;

  while (depth > 0) {
    const token = tokenRe.exec(template);
    if (!token) return null;
    const raw = token[0];
    if (/^\{\{\s*#if\b/i.test(raw)) {
      depth += 1;
    } else if (/^\{\{\s*\/if\s*\}\}$/i.test(raw)) {
      depth -= 1;
      if (depth === 0) {
        const end = token.index + raw.length;
        const truthy = elseStart >= 0 ? template.slice(bodyStart, elseStart) : template.slice(bodyStart, token.index);
        const falsy = elseStart >= 0 ? template.slice(elseEnd, token.index) : "";
        return { start, end, condition, truthy, falsy };
      }
    } else if (depth === 1 && elseStart < 0 && /^\{\{\s*else\s*\}\}$/i.test(raw)) {
      elseStart = token.index;
      elseEnd = token.index + raw.length;
    }
  }

  return null;
}

function processConditionals(
  template: string,
  ctx: MacroContext,
  options: ResolveMacroOptions | undefined,
  characterFieldDepth: number,
): string {
  if (!/\{\{\s*#if\b/i.test(template)) return template;

  let out = "";
  let cursor = 0;

  while (cursor < template.length) {
    const block = findNextIfBlock(template, cursor);
    if (!block) {
      out += template.slice(cursor);
      break;
    }

    out += template.slice(cursor, block.start);

    if (options?.deferCharacterMacros && conditionDependsOnCharacter(block.condition, options.deferCharacterMacros)) {
      const resolvedTruthy = resolveMacrosInternal(
        block.truthy,
        ctx,
        { ...options, trimResult: false },
        characterFieldDepth,
      );
      const resolvedFalsy = resolveMacrosInternal(
        block.falsy,
        ctx,
        { ...options, trimResult: false },
        characterFieldDepth,
      );
      const payload = encodeURIComponent(
        JSON.stringify({
          condition: block.condition,
          truthy: resolvedTruthy,
          falsy: resolvedFalsy,
        }),
      );
      out += `${DEFERRED_IF_PREFIX}${payload}${DEFERRED_SUFFIX}`;
    } else {
      const branch = evaluateCondition(block.condition, ctx) ? block.truthy : block.falsy;
      out += processConditionals(branch, ctx, options, characterFieldDepth);
    }

    cursor = block.end;
  }

  return out;
}

function expandMultiCharacterBracketBlocks(
  template: string,
  ctx: MacroContext,
  options: ResolveMacroOptions | undefined,
  characterFieldDepth: number,
): string {
  if (options?.deferCharacterMacros || !ctx.characterProfiles || ctx.characterProfiles.length <= 1) {
    return template;
  }
  if (!template.includes("[") || !template.includes("]")) {
    return template;
  }

  return template.replace(/^\[[ \t]*\r?\n([\s\S]*?)\r?\n\][ \t]*$/gm, (fullMatch, inner: string) => {
    if (!CHARACTER_MACRO_DETECT_RE.test(inner)) {
      return fullMatch;
    }
    const expanded = ctx.characterProfiles!.map((profile) => {
      const profileCtx: MacroContext = {
        ...ctx,
        char: profile.name,
        characterProfiles: [profile],
        characterFields: {
          description: profile.description,
          personality: profile.personality,
          backstory: profile.backstory,
          appearance: profile.appearance,
          scenario: profile.scenario,
          example: profile.example,
          systemPrompt: profile.systemPrompt,
          postHistoryInstructions: profile.postHistoryInstructions,
        },
      };
      return resolveMacrosInternal(inner, profileCtx, { trimResult: false }, characterFieldDepth);
    });
    return expanded.join("\n");
  });
}

function totalVariablesSize(variables: Record<string, string>): number {
  let total = 0;
  for (const value of Object.values(variables)) {
    total += value.length;
  }
  return total;
}

function setBoundedVariable(variables: Record<string, string>, name: string, value: string): void {
  const currentTotal = totalVariablesSize(variables);
  const previousLength = Object.prototype.hasOwnProperty.call(variables, name) ? (variables[name]?.length ?? 0) : 0;
  const available = Math.max(0, MAX_TOTAL_VARIABLE_SIZE - (currentTotal - previousLength));
  variables[name] = value.length <= available ? value : value.slice(0, available);
}

function processVariableMacros(template: string, variables: Record<string, string>): string {
  const varMacroRe = /\{\{\s*(setvar|getvar|addvar|incvar|decvar)(?:::|:)([\w.-]+)(?:(?:::|:)([^{}]*))?\s*\}\}/gi;

  let current = template;
  for (let depth = 0; depth < MAX_VARIABLE_EXPANSION_DEPTH; depth += 1) {
    let changed = false;
    const next = current.replace(varMacroRe, (fullMatch, rawOp: string, name: string, rawValue?: string) => {
      const op = rawOp.toLowerCase();
      if (op === "setvar") {
        changed = true;
        setBoundedVariable(variables, name, rawValue ?? "");
        return "";
      }
      if (op === "getvar") {
        changed = true;
        return Object.prototype.hasOwnProperty.call(variables, name) ? (variables[name] ?? "") : "";
      }
      if (op === "addvar") {
        changed = true;
        const existing = Object.prototype.hasOwnProperty.call(variables, name) ? (variables[name] ?? "") : "";
        const addition = rawValue ?? "";
        const existingNum = existing.trim() === "" ? 0 : Number(existing);
        const additionNum = addition.trim() === "" ? NaN : Number(addition);
        const nextVal =
          Number.isFinite(existingNum) && Number.isFinite(additionNum)
            ? String(existingNum + additionNum)
            : existing + addition;
        setBoundedVariable(variables, name, nextVal);
        return "";
      }
      if (op === "incvar") {
        changed = true;
        const existing = Object.prototype.hasOwnProperty.call(variables, name) ? (variables[name] ?? "") : "";
        const existingNum = Number(existing);
        const nextVal = String((Number.isFinite(existingNum) ? existingNum : 0) + 1);
        setBoundedVariable(variables, name, nextVal);
        return nextVal;
      }
      if (op === "decvar") {
        changed = true;
        const existing = Object.prototype.hasOwnProperty.call(variables, name) ? (variables[name] ?? "") : "";
        const existingNum = Number(existing);
        const nextVal = String((Number.isFinite(existingNum) ? existingNum : 0) - 1);
        setBoundedVariable(variables, name, nextVal);
        return nextVal;
      }
      return fullMatch;
    });

    if (!changed) break;
    current = next.length > MAX_TOTAL_VARIABLE_SIZE ? next.slice(0, MAX_TOTAL_VARIABLE_SIZE) : next;
  }

  return current;
}

function rollDiceFormula(formula: string): string | null {
  const trimmed = formula.trim();
  const simpleMatch = trimmed.match(/^(\d+)$/);
  if (simpleMatch) {
    const sides = Math.min(MAX_DICE_SIDES, Math.max(1, Number(simpleMatch[1])));
    return String(Math.floor(Math.random() * sides) + 1);
  }

  const diceMatch = trimmed.match(/^(\d*)d(\d+)([+-]\d+)?$/i);
  if (!diceMatch) return null;

  const rawCount = diceMatch[1] ? Number(diceMatch[1]) : 1;
  const rawSides = Number(diceMatch[2]);
  const modifier = diceMatch[3] ? Number(diceMatch[3]) : 0;

  if (!Number.isFinite(rawCount) || !Number.isFinite(rawSides) || rawCount <= 0 || rawSides <= 0) {
    return "0";
  }

  const count = Math.min(MAX_DICE_ROLL_COUNT, Math.floor(rawCount));
  const sides = Math.min(MAX_DICE_SIDES, Math.floor(rawSides));

  let total = modifier;
  for (let i = 0; i < count; i += 1) {
    total += Math.floor(Math.random() * sides) + 1;
  }
  return String(total);
}

function pickWeightedRandom(items: string[]): string {
  const weighted = items.map((item) => {
    const weightMatch = item.match(/^([\s\S]*?)@(\d+(?:\.\d+)?)$/);
    if (weightMatch) {
      const weight = Number(weightMatch[2]);
      if (Number.isFinite(weight) && weight > 0) {
        return { text: weightMatch[1]!.trim(), weight };
      }
    }
    return { text: item.trim(), weight: 1 };
  });

  const totalWeight = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalWeight <= 0 || weighted.length === 0) return "";

  let target = Math.random() * totalWeight;
  for (const entry of weighted) {
    target -= entry.weight;
    if (target < 0) return entry.text;
  }
  return weighted[weighted.length - 1]!.text;
}

function resolveRandomMacro(separator: string, body: string): string {
  if (separator === "::") {
    const options = body.split("::");
    return pickWeightedRandom(options);
  }

  const rangeMatch = body.trim().match(/^(-?\d+):(-?\d+)$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const min = Math.min(a, b);
      const max = Math.min(Math.max(a, b), min + MAX_RANDOM_RANGE);
      const span = max - min + 1;
      return String(Math.floor(Math.random() * span) + min);
    }
  }

  const options = body.split(",").map((option) => option.trim());
  if (options.length === 0) return "";
  const index = Math.min(options.length - 1, Math.floor(Math.random() * options.length));
  return options[index] ?? "";
}

function resolveFieldValue(
  raw: string | undefined,
  ctx: MacroContext,
  options: ResolveMacroOptions | undefined,
  characterFieldDepth: number,
): string {
  if (!raw) return "";
  if (!raw.includes("{{") || characterFieldDepth >= MAX_CHARACTER_FIELD_RESOLUTION_DEPTH) {
    return raw;
  }
  return resolveMacrosInternal(raw, ctx, { ...options, trimResult: false }, characterFieldDepth + 1);
}

function lookupAgentData(agentData: Record<string, string> | undefined, type: string): string {
  if (!agentData) return "";
  if (Object.prototype.hasOwnProperty.call(agentData, type)) {
    return agentData[type] ?? "";
  }
  const lower = type.toLowerCase();
  for (const [key, value] of Object.entries(agentData)) {
    if (key.toLowerCase() === lower) return value;
  }
  return "";
}

function resolveCaseBlocks(template: string): string {
  let current = template;
  for (let pass = 0; pass < 8; pass += 1) {
    const next = current
      .replace(/\{\{\s*uppercase\s*\}\}([\s\S]*?)\{\{\s*\/uppercase\s*\}\}/gi, (_m, inner: string) =>
        inner.toUpperCase(),
      )
      .replace(/\{\{\s*lowercase\s*\}\}([\s\S]*?)\{\{\s*\/lowercase\s*\}\}/gi, (_m, inner: string) =>
        inner.toLowerCase(),
      );
    if (next === current) break;
    current = next;
  }
  return current;
}

function resolveMacrosInternal(
  template: string,
  ctx: MacroContext,
  options: ResolveMacroOptions | undefined,
  characterFieldDepth: number,
): string {
  let result = template.replace(/\{\{\s*\/\/[\s\S]*?\}\}/g, "");
  if (!result.includes("{{")) {
    return options?.trimResult === false ? result : result.trim();
  }

  // 1. Multi-character bracketed blocks
  result = expandMultiCharacterBracketBlocks(result, ctx, options, characterFieldDepth);

  // 2. Strip {{noop}} and {{banned ...}}
  result = result.replace(/\{\{\s*noop\s*\}\}/gi, "");
  result = stripBannedMacros(result);

  // 3. Conditionals (nested)
  result = processConditionals(result, ctx, options, characterFieldDepth);

  // 4. Character field macros
  const deferAll = options?.deferCharacterMacros === "all";
  const deferNames = options?.deferCharacterMacros === "names" || deferAll;

  result = result.replace(
    /\{\{\s*(description|personality|backstory|appearance|scenario|example|mesExamples|mesExamplesRaw|charSysInfo|charPostHistory)\s*\}\}/gi,
    (_m, rawName: string) => {
      const key = rawName.toLowerCase();
      if (deferAll) {
        switch (key) {
          case "description":
            return DEFERRED_FIELD_TOKENS.DESCRIPTION;
          case "personality":
            return DEFERRED_FIELD_TOKENS.PERSONALITY;
          case "backstory":
            return DEFERRED_FIELD_TOKENS.BACKSTORY;
          case "appearance":
            return DEFERRED_FIELD_TOKENS.APPEARANCE;
          case "scenario":
            return DEFERRED_FIELD_TOKENS.SCENARIO;
          case "example":
          case "mesexamples":
          case "mesexamplesraw":
            return DEFERRED_FIELD_TOKENS.EXAMPLE;
          case "charsysinfo":
            return DEFERRED_FIELD_TOKENS.SYSTEM_PROMPT;
          case "charposthistory":
            return DEFERRED_FIELD_TOKENS.POST_HISTORY;
        }
      }
      const fields = ctx.characterFields;
      switch (key) {
        case "description":
          return resolveFieldValue(fields?.description, ctx, options, characterFieldDepth);
        case "personality":
          return resolveFieldValue(fields?.personality, ctx, options, characterFieldDepth);
        case "backstory":
          return resolveFieldValue(fields?.backstory, ctx, options, characterFieldDepth);
        case "appearance":
          return resolveFieldValue(fields?.appearance, ctx, options, characterFieldDepth);
        case "scenario":
          return resolveFieldValue(fields?.scenario, ctx, options, characterFieldDepth);
        case "example":
        case "mesexamples":
        case "mesexamplesraw":
          return resolveFieldValue(fields?.example, ctx, options, characterFieldDepth);
        case "charsysinfo":
          return resolveFieldValue(fields?.systemPrompt, ctx, options, characterFieldDepth);
        case "charposthistory":
          return resolveFieldValue(fields?.postHistoryInstructions, ctx, options, characterFieldDepth);
        default:
          return "";
      }
    },
  );

  // 5. Identity, persona, chat, and agent macros
  result = result.replace(
    /\{\{\s*(user|userName|persona|personaDescription|personaPersonality|personaBackstory|personaAppearance|personaScenario|char|charName|characters|group|groupNotMuted|notChar|input|model|chatId|lastMessage|lastUserMessage|lastCharMessage|idle_duration)\s*\}\}/gi,
    (_m, rawName: string) => {
      switch (rawName.toLowerCase()) {
        case "user":
        case "username":
          return ctx.user;
        case "persona":
        case "personadescription":
          return resolveFieldValue(ctx.personaFields?.description, ctx, options, characterFieldDepth);
        case "personapersonality":
          return resolveFieldValue(ctx.personaFields?.personality, ctx, options, characterFieldDepth);
        case "personabackstory":
          return resolveFieldValue(ctx.personaFields?.backstory, ctx, options, characterFieldDepth);
        case "personaappearance":
          return resolveFieldValue(ctx.personaFields?.appearance, ctx, options, characterFieldDepth);
        case "personascenario":
          return resolveFieldValue(ctx.personaFields?.scenario, ctx, options, characterFieldDepth);
        case "char":
        case "charname":
          return deferNames ? DEFERRED_FIELD_TOKENS.CHAR : ctx.char;
        case "characters":
          return ctx.characters.join(", ");
        case "group":
          return ctx.characters.length > 0 ? ctx.characters.join(", ") : ctx.char;
        case "groupnotmuted": {
          const active = ctx.groupNotMuted ?? ctx.characters;
          return active.length > 0 ? active.join(", ") : ctx.char;
        }
        case "notchar": {
          const others = ctx.characters.filter((name) => name !== ctx.char);
          if (ctx.user && !others.includes(ctx.user)) {
            others.push(ctx.user);
          }
          return others.join(", ");
        }
        case "input":
          return ctx.lastInput ?? "";
        case "model":
          return ctx.model ?? "";
        case "chatid":
          return ctx.chatId ?? "";
        case "lastmessage":
          return ctx.lastMessage ?? "";
        case "lastusermessage":
          return ctx.lastUserMessage ?? "";
        case "lastcharmessage":
          return ctx.lastCharMessage ?? "";
        case "idle_duration":
          return humanizeIdleDuration(ctx.idleSince ?? null, new Date());
        default:
          return "";
      }
    },
  );

  // {{agent::TYPE}}
  result = result.replace(/\{\{\s*agent::([^\s{}]+)\s*\}\}/gi, (_m, agentType: string) =>
    lookupAgentData(ctx.agentData, agentType),
  );

  // 6. Zoned time macros (lazy: never constructs DateTimeFormat unless a date/time macro matches)
  let cachedNow: Date | null = null;
  const getNow = () => {
    cachedNow ??= new Date();
    return cachedNow;
  };
  result = result.replace(/\{\{\s*(date|isodate|time|datetime|isotime|weekday)\s*\}\}/gi, (_m, rawName: string) => {
    const now = getNow();
    switch (rawName.toLowerCase()) {
      case "date":
      case "isodate":
        return formatZonedDate(now, ctx.timeZone);
      case "time":
        return formatZonedTime(now, ctx.timeZone);
      case "datetime":
      case "isotime":
        return formatZonedIsoDateTime(now, ctx.timeZone);
      case "weekday":
        return getZonedWeekdayName(now, ctx.timeZone);
      default:
        return "";
    }
  });

  // 7. Random & deterministic pick macros
  const pickOccurrences = new Map<string, number>();
  result = result.replace(/\{\{\s*pick(::|:)([\s\S]*?)\}\}/gi, (_m, sep: string, body: string) => {
    const optionsList = sep === "::" ? body.split("::").map((s) => s.trim()) : body.split(",").map((s) => s.trim());
    if (optionsList.length === 0) return "";
    const occurrence = pickOccurrences.get(body) ?? 0;
    pickOccurrences.set(body, occurrence + 1);
    const seed = `${ctx.chatId ?? ""}\u001f${body}\u001f${occurrence}`;
    const hash = fnv1aMurmurHash(seed);
    return optionsList[hash % optionsList.length] ?? "";
  });

  result = result.replace(/\{\{\s*random\s*\}\}/gi, () => String(Math.random()));
  result = result.replace(/\{\{\s*random(::|:)([\s\S]*?)\}\}/gi, (_m, sep: string, body: string) =>
    resolveRandomMacro(sep, body),
  );

  // 8. Dice macros: {{roll:XdY±Z}} / {{roll N}}
  result = result.replace(/\{\{\s*roll(?:::|:|\s+)([^{}]+?)\s*\}\}/gi, (fullMatch, formula: string) => {
    const rolled = rollDiceFormula(formula);
    return rolled ?? fullMatch;
  });

  // 9. Left-to-right variables (getvar, setvar, addvar, incvar, decvar)
  result = processVariableMacros(result, ctx.variables);

  // 10. {{uppercase}}...{{/uppercase}}, {{lowercase}}...{{/lowercase}}
  result = resolveCaseBlocks(result);

  // 11. Whitespace macros: {{newline}} / {{\n}}, {{trim}}, {{trimStart}}, {{trimEnd}}
  result = result.replace(/\{\{\s*(?:newline|\\n)\s*\}\}/gi, "\n");
  result = result.replace(/[ \t]*\r?\n?[ \t]*\{\{\s*trim\s*\}\}[ \t]*\r?\n?[ \t]*/gi, "");
  result = result.replace(/\{\{\s*trimStart\s*\}\}[ \t\r\n]*/gi, "");
  result = result.replace(/[ \t\r\n]*\{\{\s*trimEnd\s*\}\}/gi, "");

  // 12. Catch-all {{word}} from ctx.variables, leaving unknown macros intact
  result = result.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (fullMatch, name: string) =>
    Object.prototype.hasOwnProperty.call(ctx.variables, name) ? (ctx.variables[name] ?? "") : fullMatch,
  );

  return options?.trimResult === false ? result : result.trim();
}

export function hasDeferredCharacterMacros(template: string): boolean {
  return template.includes(DEFERRED_PREFIX);
}

export function resolveDeferredCharacterMacros(
  template: string,
  profile: CharacterProfile,
  baseContext?: MacroContext,
): string {
  if (!hasDeferredCharacterMacros(template)) {
    return template;
  }

  const profileCtx: MacroContext = {
    user: baseContext?.user ?? "User",
    char: profile.name,
    characters: baseContext?.characters ?? [profile.name],
    characterProfiles: [profile],
    variables: baseContext?.variables ?? {},
    lastInput: baseContext?.lastInput,
    lastMessage: baseContext?.lastMessage,
    lastUserMessage: baseContext?.lastUserMessage,
    lastCharMessage: baseContext?.lastCharMessage,
    idleSince: baseContext?.idleSince,
    chatId: baseContext?.chatId,
    model: baseContext?.model,
    agentData: baseContext?.agentData,
    timeZone: baseContext?.timeZone,
    groupNotMuted: baseContext?.groupNotMuted,
    personaFields: baseContext?.personaFields,
    characterFields: {
      description: profile.description,
      personality: profile.personality,
      backstory: profile.backstory,
      appearance: profile.appearance,
      scenario: profile.scenario,
      example: profile.example,
      systemPrompt: profile.systemPrompt,
      postHistoryInstructions: profile.postHistoryInstructions,
    },
  };

  let current = template;
  const deferredIfRe = new RegExp(`${DEFERRED_IF_PREFIX}([^${DEFERRED_SUFFIX}]+)${DEFERRED_SUFFIX}`, "g");

  for (let pass = 0; pass < MAX_VARIABLE_EXPANSION_DEPTH; pass += 1) {
    if (!current.includes(DEFERRED_IF_PREFIX)) break;
    let changed = false;
    current = current.replace(deferredIfRe, (_m, encoded: string) => {
      changed = true;
      try {
        const parsed = JSON.parse(decodeURIComponent(encoded)) as {
          condition?: string;
          truthy?: string;
          falsy?: string;
        };
        const condition = typeof parsed.condition === "string" ? parsed.condition : "";
        const truthy = typeof parsed.truthy === "string" ? parsed.truthy : "";
        const falsy = typeof parsed.falsy === "string" ? parsed.falsy : "";
        return evaluateCondition(condition, profileCtx) ? truthy : falsy;
      } catch {
        return "";
      }
    });
    if (!changed) break;
  }

  const fieldValue = (raw: string | undefined) => resolveFieldValue(raw, profileCtx, undefined, 0);

  const tokenMap: Record<string, () => string> = {
    [DEFERRED_FIELD_TOKENS.CHAR]: () => profile.name,
    [DEFERRED_FIELD_TOKENS.DESCRIPTION]: () => fieldValue(profile.description),
    [DEFERRED_FIELD_TOKENS.PERSONALITY]: () => fieldValue(profile.personality),
    [DEFERRED_FIELD_TOKENS.BACKSTORY]: () => fieldValue(profile.backstory),
    [DEFERRED_FIELD_TOKENS.APPEARANCE]: () => fieldValue(profile.appearance),
    [DEFERRED_FIELD_TOKENS.SCENARIO]: () => fieldValue(profile.scenario),
    [DEFERRED_FIELD_TOKENS.EXAMPLE]: () => fieldValue(profile.example),
    [DEFERRED_FIELD_TOKENS.SYSTEM_PROMPT]: () => fieldValue(profile.systemPrompt),
    [DEFERRED_FIELD_TOKENS.POST_HISTORY]: () => fieldValue(profile.postHistoryInstructions),
  };

  const deferredFieldRe = new RegExp(`${DEFERRED_PREFIX}[A-Z_]+${DEFERRED_SUFFIX}`, "g");
  return current.replace(deferredFieldRe, (token) => {
    const resolver = tokenMap[token];
    return resolver ? resolver() : "";
  });
}

export function resolveMacros(template: string, ctx: MacroContext, options?: ResolveMacroOptions): string {
  return resolveMacrosInternal(template, ctx, options, 0);
}

export function humanizeIdleDuration(
  since: string | Date | number | null | undefined,
  now: Date | number | string = new Date(),
): string {
  if (since === null || since === undefined || since === "") {
    return "just now";
  }

  const sinceMs = since instanceof Date ? since.getTime() : typeof since === "number" ? since : Date.parse(since);
  const nowMs = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.parse(now);

  if (!Number.isFinite(sinceMs) || !Number.isFinite(nowMs)) {
    return "just now";
  }

  const seconds = Math.max(0, (nowMs - sinceMs) / 1000);
  if (seconds < 45) return "a few seconds";
  if (seconds < 90) return "a minute";

  const minutes = seconds / 60;
  if (minutes < 45) return `${Math.round(minutes)} minutes`;
  if (minutes < 90) return "an hour";

  const hours = minutes / 60;
  if (hours < 22) return `${Math.round(hours)} hours`;
  if (hours < 36) return "a day";

  const days = hours / 24;
  if (days < 26) return `${Math.round(days)} days`;
  if (days < 45) return "a month";
  if (days < 320) return `${Math.round(days / 30)} months`;
  if (days < 548) return "a year";

  return `${Math.round(days / 365)} years`;
}
