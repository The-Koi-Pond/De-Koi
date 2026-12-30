import { toast } from "sonner";
import { startRoleplayScene } from "../../engine/modes/roleplay/scene/scene-start";
import { isActiveSceneChat, SCENE_INSIDE_SCENE_REFUSAL } from "../../engine/modes/roleplay/scene/scene-status";
import { SUPPORTED_MACROS, type SupportedMacroDefinition } from "../../engine/shared/macros/macro-engine";
import {
  buildAmendGenerationInstructionMessage,
  buildNarratorInstructionMessage,
  type GenerationGuideSource,
} from "../../engine/shared/text/generation-guide";
import { isRecord, readString } from "../../engine/shared/value-readers";
import { spriteApi } from "../api/image-generation-api";
import { llmApi } from "../api/llm-api";
import { chatMetadataStorageApi, chatTranscriptStorageApi, storageApi } from "../api/storage-api";
import { useChatStore } from "../stores/chat.store";
import { useUIStore } from "../stores/ui.store";
import { toUserMessage } from "./error-message";

interface SlashCommandResult {
  handled: boolean;
  feedback?: string;
}

interface SlashGenerateParams {
  chatId: string;
  connectionId?: string | null;
  userMessage?: string;
  forCharacterId?: string | null;
  regenerateMessageId?: string | null;
  generationGuide?: string | null;
  generationGuideSource?: GenerationGuideSource | null;
  impersonate?: boolean;
  impersonatePresetId?: string | null;
  impersonateConnectionId?: string | null;
  impersonateBlockAgents?: boolean;
  impersonatePromptTemplate?: string | null;
  onUserMessageAccepted?: () => void;
  [key: string]: unknown;
}

export interface SlashCommandContext {
  chatId: string;
  mode: string;
  generate: (params: SlashGenerateParams) => void | Promise<unknown>;
  createMessage: (data: {
    role: "user" | "assistant" | "system" | "narrator";
    content: string;
    characterId?: string | null;
  }) => void | Promise<unknown>;
  invalidate: () => void;
  characterNames: string[];
  latestAssistantMessage?: { id: string; content: string } | null;
  illustrate?: (input: { forMessageId: string; guidance?: string }) => void | Promise<unknown>;
  characters?: Array<{ id: string; name: string }>;
  setSpriteExpression?: (characterId: string, expression: string) => void | Promise<void>;
}

export interface SlashCommand {
  name: string;
  aliases: string[];
  usage: string;
  description: string;
  execute: (args: string, ctx: SlashCommandContext) => Promise<SlashCommandResult>;
}

const SCENE_ALREADY_ACTIVE_FEEDBACK =
  "This conversation already has an active scene. Conclude or discard that scene first.";

function parseRecordField(value: unknown): Record<string, unknown> {
  if (isRecord(value)) return value;
  if (typeof value === "string" && value.trim()) {
    try {
      const parsed: unknown = JSON.parse(value);
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function stripSurroundingQuotes(value: string): string {
  const trimmed = value.trim();
  const pairs: ReadonlyArray<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ["\u201c", "\u201d"],
    ["\u2018", "\u2019"],
  ];
  for (const [open, close] of pairs) {
    if (trimmed.length >= 2 && trimmed.startsWith(open) && trimmed.endsWith(close)) {
      return trimmed.slice(open.length, trimmed.length - close.length).trim();
    }
  }
  return trimmed;
}

function tokenizeQuotedArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quoteClose: string | null = null;

  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index]!;
    if (quoteClose !== null) {
      if (ch === "\\" && index + 1 < input.length) {
        current += input[index + 1]!;
        index += 1;
        continue;
      }
      if (ch === quoteClose) {
        quoteClose = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "\u201c" || ch === "\u2018") {
      quoteClose = ch === "\u201c" ? "\u201d" : ch === "\u2018" ? "\u2019" : ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }

    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function extractSpriteExpressions(response: unknown): string[] {
  const list = Array.isArray(response)
    ? response
    : isRecord(response) && Array.isArray(response.sprites)
      ? response.sprites
      : [];
  const expressions: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const raw =
      typeof item === "string" ? item : isRecord(item) && typeof item.expression === "string" ? item.expression : "";
    const trimmed = raw.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    expressions.push(trimmed);
  }
  return expressions;
}

function parseMessagePositions(input: string): number[] | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const positions = new Set<number>();
  const segments = trimmed.split(",");
  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (!segment) return null;

    const rangeMatch = segment.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = Number.parseInt(rangeMatch[2]!, 10);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
        return null;
      }
      for (let pos = start; pos <= end; pos += 1) {
        positions.add(pos);
      }
      continue;
    }

    if (!/^\d+$/.test(segment)) return null;
    const pos = Number.parseInt(segment, 10);
    if (!Number.isInteger(pos) || pos < 1) return null;
    positions.add(pos);
  }

  return Array.from(positions).sort((a, b) => a - b);
}

async function toggleMessagesHidden(
  args: string,
  ctx: SlashCommandContext,
  hide: boolean,
): Promise<SlashCommandResult> {
  const verb = hide ? "hide" : "unhide";
  const positions = parseMessagePositions(args);
  if (!positions || positions.length === 0) {
    return {
      handled: true,
      feedback: `Usage: /${verb} <message#> or /${verb} <start>-<end> (e.g., /${verb} 5 or /${verb} 2-5,9)`,
    };
  }

  const messages = await chatTranscriptStorageApi.listChatMessages<Record<string, unknown>>(ctx.chatId);
  if (!Array.isArray(messages) || messages.length === 0) {
    return { handled: true, feedback: "There are no messages in this chat." };
  }

  const outOfRange = positions.filter((pos) => pos > messages.length);
  if (outOfRange.length > 0) {
    return {
      handled: true,
      feedback: `Message position ${outOfRange[0]} is out of range (this chat has ${messages.length} message${messages.length === 1 ? "" : "s"}).`,
    };
  }

  let changedCount = 0;
  for (const pos of positions) {
    const message = messages[pos - 1];
    if (!message || typeof message.id !== "string") continue;
    const extra = parseRecordField(message.extra);
    const currentlyHidden = Boolean(extra.hiddenFromAI ?? extra.hiddenFromAi);
    if (currentlyHidden === hide) continue;
    await chatTranscriptStorageApi.patchChatMessageExtra(message.id, {
      hiddenFromAI: hide,
      hiddenFromAi: hide,
    });
    changedCount += 1;
  }

  if (changedCount === 0) {
    return {
      handled: true,
      feedback: hide ? "Selected messages are already hidden from AI." : "Selected messages are already visible to AI.",
    };
  }

  ctx.invalidate();
  const label = `${changedCount} message${changedCount === 1 ? "" : "s"}`;
  const summary = hide ? `Hid ${label} from AI context.` : `Restored ${label} to AI context.`;
  toast.success(summary);
  return { handled: true, feedback: summary };
}

function buildMacrosHelpText(): string {
  const categories = SUPPORTED_MACROS.reduce<Array<[string, SupportedMacroDefinition[]]>>((acc, macro) => {
    const existing = acc.find(([name]) => name === macro.category);
    if (existing) {
      existing[1].push(macro);
    } else {
      acc.push([macro.category, [macro]]);
    }
    return acc;
  }, []);

  const lines: string[] = ["Available Macros:"];
  for (const [category, items] of categories) {
    lines.push("", `${category}:`);
    for (const item of items) {
      lines.push(`  ${item.syntax} — ${item.description}`);
    }
  }
  lines.push("", "Input Preview:", "  {{prompt}} — Preview the assembled prompt without sending a message");
  return lines.join("\n");
}

const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    name: "roll",
    aliases: ["r", "dice"],
    usage: "/roll [XdY+Z]",
    description: "Roll dice (default: 1d20)",
    execute: async (args, ctx) => {
      const notation = args.trim() || "1d20";
      const match = notation.match(/^(\d+)?d(\d+)([+-]\d+)?$/i);
      if (!match) {
        return { handled: true, feedback: "Invalid dice notation. Examples: /roll 1d20, /roll 2d6+3" };
      }

      const count = match[1] ? Number.parseInt(match[1], 10) : 1;
      const sides = Number.parseInt(match[2]!, 10);
      const modifier = match[3] ? Number.parseInt(match[3], 10) : 0;

      if (count < 1 || count > 100 || sides < 1 || sides > 10_000) {
        return { handled: true, feedback: "Dice count must be 1–100 and sides must be 1–10000." };
      }

      const rolls: number[] = [];
      let total = modifier;
      for (let index = 0; index < count; index += 1) {
        const value = Math.floor(Math.random() * sides) + 1;
        rolls.push(value);
        total += value;
      }

      const modifierText = modifier > 0 ? ` + ${modifier}` : modifier < 0 ? ` - ${Math.abs(modifier)}` : "";
      const detail = count > 1 || modifier !== 0 ? ` (${rolls.join(" + ")}${modifierText})` : "";
      await ctx.createMessage({
        role: "narrator",
        content: `🎲 **${notation}** → **${total}**${detail}`,
      });
      return { handled: true };
    },
  },
  {
    name: "sys",
    aliases: ["system"],
    usage: "/sys <message>",
    description: "Insert a system message into the chat",
    execute: async (args, ctx) => {
      const content = args.trim();
      if (!content) {
        return { handled: true, feedback: "Usage: /sys <message>" };
      }
      await ctx.createMessage({ role: "system", content });
      return { handled: true };
    },
  },
  {
    name: "guided",
    aliases: ["narrator", "narrate", "nar"],
    usage: "/guided <direction>",
    description: "Steer the next generated response with narrator direction",
    execute: async (args, ctx) => {
      const direction = args.trim();
      if (!direction) {
        return { handled: true, feedback: "Usage: /guided <direction>" };
      }
      await ctx.generate({
        chatId: ctx.chatId,
        connectionId: null,
        generationGuide: buildNarratorInstructionMessage(direction),
        generationGuideSource: "narrator",
      });
      return { handled: true };
    },
  },
  {
    name: "scene",
    aliases: ["rp"],
    usage: "/scene [description]",
    description: "Start a linked roleplay scene from this chat",
    execute: async (args, ctx) => {
      const chat = await storageApi.get<Record<string, unknown>>("chats", ctx.chatId);
      if (isActiveSceneChat(chat)) {
        return { handled: true, feedback: SCENE_INSIDE_SCENE_REFUSAL };
      }
      const metadata = parseRecordField(chat?.metadata);
      if (readString(metadata.activeSceneChatId).trim()) {
        return { handled: true, feedback: SCENE_ALREADY_ACTIVE_FEEDBACK };
      }

      const request = args.trim();
      if (!request) {
        const messages = await chatTranscriptStorageApi.listChatMessages<Record<string, unknown>>(ctx.chatId);
        if (!Array.isArray(messages) || messages.length === 0) {
          return {
            handled: true,
            feedback:
              "No conversation history to base a scene on. Provide a description or chat first: /scene <description>",
          };
        }
      }

      const toastId = toast.loading("Planning scene...", { icon: "🎬" });
      let started: Awaited<ReturnType<typeof startRoleplayScene>>;
      try {
        started = await startRoleplayScene(
          { storage: storageApi, llm: llmApi },
          {
            originChatId: ctx.chatId,
            request,
            initiatorCharId: null,
            connectionId: null,
          },
          {
            onPlanned: () => {
              toast.loading("Creating scene...", { id: toastId, icon: "🎬" });
            },
          },
        );
      } catch (error) {
        toast.dismiss(toastId);
        return {
          handled: true,
          feedback: toUserMessage(error, { fallback: "Couldn't start the scene. Try again." }),
        };
      }

      toast.success(`Scene created: ${started.scene.chatName}`, { id: toastId, icon: "🎬" });
      ctx.invalidate();
      useChatStore.getState().setActiveChatId(started.scene.chatId);

      let openingStarted = false;
      try {
        const generated = await ctx.generate({
          chatId: started.scene.chatId,
          connectionId: null,
          generationGuide: started.openingGenerationGuide,
          generationGuideSource: "narrator",
        });
        openingStarted = generated !== false;
      } catch {
        openingStarted = false;
      }

      if (!openingStarted) {
        return {
          handled: true,
          feedback: "Scene created, but its opening could not start. Send a message in the scene to continue.",
        };
      }
      return { handled: true };
    },
  },
  {
    name: "amend",
    aliases: ["revise"],
    usage: "/amend <instruction>",
    description: "Revise the latest assistant response with instructions",
    execute: async (args, ctx) => {
      const instruction = args.trim();
      if (!instruction) {
        return { handled: true, feedback: "Usage: /amend <instruction>" };
      }
      if (!ctx.latestAssistantMessage) {
        return { handled: true, feedback: "There is no assistant response to amend yet." };
      }
      await ctx.generate({
        chatId: ctx.chatId,
        connectionId: null,
        regenerateMessageId: ctx.latestAssistantMessage.id,
        generationGuide: buildAmendGenerationInstructionMessage(instruction, ctx.latestAssistantMessage.content),
        generationGuideSource: "amend",
      });
      return { handled: true };
    },
  },
  {
    name: "illustrate",
    aliases: [],
    usage: "/illustrate [guidance]",
    description: "Generate an illustration for the latest assistant scene",
    execute: async (args, ctx) => {
      if (!ctx.latestAssistantMessage) {
        return { handled: true, feedback: "There is no assistant scene to illustrate yet." };
      }
      if (!ctx.illustrate) {
        return { handled: true, feedback: "Illustration is not available in this chat." };
      }
      const guidance = args.trim();
      await ctx.illustrate({
        forMessageId: ctx.latestAssistantMessage.id,
        ...(guidance ? { guidance } : {}),
      });
      return { handled: true };
    },
  },
  {
    name: "continue",
    aliases: ["cont"],
    usage: "/continue",
    description: "Continue generating the conversation",
    execute: async (_args, ctx) => {
      await ctx.generate({ chatId: ctx.chatId, connectionId: null });
      return { handled: true };
    },
  },
  {
    name: "as",
    aliases: ["respond"],
    usage: "/as <character>",
    description: "Prompt a specific character to respond",
    execute: async (args, ctx) => {
      const query = args.trim();
      if (!query) {
        return { handled: true, feedback: "Usage: /as <character>" };
      }
      const lower = query.toLowerCase();
      const match =
        ctx.characterNames.find((name) => name.toLowerCase() === lower) ??
        ctx.characterNames.find((name) => name.toLowerCase().startsWith(lower));
      if (!match) {
        return {
          handled: true,
          feedback:
            ctx.characterNames.length > 0
              ? `Character "${query}" not found. Available: ${ctx.characterNames.join(", ")}`
              : `Character "${query}" not found in this chat.`,
        };
      }
      await ctx.generate({
        chatId: ctx.chatId,
        connectionId: null,
        userMessage: `[Respond as ${match}]`,
      });
      return { handled: true };
    },
  },
  {
    name: "emote",
    aliases: ["emotion", "sprite"],
    usage: '/emote [character|"all"] <expression>',
    description: "Set a character's sprite expression or list available emotes",
    execute: async (args, ctx) => {
      const characters = ctx.characters ?? [];
      if (characters.length === 0) {
        return { handled: true, feedback: "No characters available for sprite expressions in this chat." };
      }

      const tokens = tokenizeQuotedArgs(args.trim());
      let targetName: string | null = null;
      let targetExpression: string | null = null;
      const positional: string[] = [];

      for (const token of tokens) {
        const eqIndex = token.indexOf("=");
        if (eqIndex > 0) {
          const key = token.slice(0, eqIndex).trim().toLowerCase();
          const val = stripSurroundingQuotes(token.slice(eqIndex + 1));
          if (key === "name" || key === "character") {
            targetName = val;
            continue;
          }
          if (key === "expression" || key === "emotion" || key === "sprite") {
            targetExpression = val;
            continue;
          }
        }
        positional.push(token);
      }

      if (!targetName && !targetExpression) {
        if (positional.length === 1) {
          targetExpression = positional[0]!;
        } else if (positional.length >= 2) {
          targetName = positional[0]!;
          targetExpression = positional.slice(1).join(" ");
        }
      } else if (!targetExpression && positional.length > 0) {
        targetExpression = positional.join(" ");
      } else if (!targetName && positional.length > 0) {
        targetName = positional.join(" ");
      }

      const isListRequest =
        !targetExpression ||
        targetExpression.toLowerCase() === "list" ||
        targetExpression.toLowerCase() === "help" ||
        targetExpression === "?";

      let targets: Array<{ id: string; name: string }>;
      if (!targetName) {
        targets = isListRequest ? characters : [characters[0]!];
      } else if (targetName.toLowerCase() === "all" || targetName === "*") {
        targets = characters;
      } else {
        const lowerTarget = targetName.toLowerCase();
        const found =
          characters.find((c) => c.name.toLowerCase() === lowerTarget) ??
          characters.find((c) => c.name.toLowerCase().includes(lowerTarget));
        if (!found) {
          return {
            handled: true,
            feedback: `Character "${targetName}" not found. Available: ${characters.map((c) => c.name).join(", ")}`,
          };
        }
        targets = [found];
      }

      if (isListRequest || !targetExpression) {
        const lines: string[] = ["Available emotes:"];
        for (const character of targets) {
          const expressions = extractSpriteExpressions(await spriteApi.list(character.id));
          lines.push(`• ${character.name}: ${expressions.length > 0 ? expressions.join(", ") : "(none)"}`);
        }
        return { handled: true, feedback: lines.join("\n") };
      }

      if (!ctx.setSpriteExpression) {
        return { handled: true, feedback: "Sprite expressions are not active in this view." };
      }

      const query = targetExpression.trim().toLowerCase();
      const updated: string[] = [];
      const missing: string[] = [];

      for (const character of targets) {
        const expressions = extractSpriteExpressions(await spriteApi.list(character.id));
        const matched =
          expressions.find((expr) => expr.toLowerCase() === query) ??
          expressions.find((expr) => expr.toLowerCase().includes(query));
        if (matched) {
          await ctx.setSpriteExpression(character.id, matched);
          updated.push(`${character.name} → ${matched}`);
        } else {
          missing.push(
            expressions.length > 0
              ? `${character.name} (available: ${expressions.join(", ")})`
              : `${character.name} (no sprites)`,
          );
        }
      }

      if (updated.length > 0) {
        ctx.invalidate();
        return {
          handled: true,
          feedback:
            missing.length > 0
              ? `Updated: ${updated.join("; ")}. No match for "${targetExpression}" on: ${missing.join("; ")}.`
              : `Updated expression: ${updated.join("; ")}`,
        };
      }

      return {
        handled: true,
        feedback: `No sprite matching "${targetExpression}" found for ${missing.join("; ")}.`,
      };
    },
  },
  {
    name: "impersonate",
    aliases: ["imp"],
    usage: "/impersonate [direction]",
    description: "Generate a reply written as your persona",
    execute: async (args, ctx) => {
      const uiState = useUIStore.getState();
      const direction = args.trim();
      const trimmedPromptTemplate = (uiState.impersonatePromptTemplate ?? "").trim();

      await ctx.generate({
        chatId: ctx.chatId,
        connectionId: null,
        impersonate: true,
        ...(direction ? { userMessage: direction } : {}),
        ...(uiState.impersonatePresetId ? { impersonatePresetId: uiState.impersonatePresetId } : {}),
        ...(uiState.impersonateConnectionId ? { impersonateConnectionId: uiState.impersonateConnectionId } : {}),
        ...(uiState.impersonateBlockAgents ? { impersonateBlockAgents: true } : {}),
        ...(trimmedPromptTemplate ? { impersonatePromptTemplate: trimmedPromptTemplate } : {}),
      });
      return { handled: true };
    },
  },
  {
    name: "impersonate_prompt",
    aliases: ["imp_prompt"],
    usage: "/impersonate_prompt <prompt | reset>",
    description: "Set or reset this chat's custom impersonate prompt",
    execute: async (args, ctx) => {
      const trimmed = args.trim();
      if (!trimmed) {
        return { handled: true, feedback: "Usage: /impersonate_prompt <prompt | reset>" };
      }

      if (/^(?:reset|clear|default)$/i.test(trimmed)) {
        await chatMetadataStorageApi.patchChatMetadata(ctx.chatId, { impersonatePrompt: null });
        ctx.invalidate();
        return { handled: true, feedback: "Chat impersonate prompt reset to default." };
      }

      const promptValue = stripSurroundingQuotes(trimmed);
      await chatMetadataStorageApi.patchChatMetadata(ctx.chatId, { impersonatePrompt: promptValue });
      ctx.invalidate();
      return { handled: true, feedback: "Updated chat impersonate prompt." };
    },
  },
  {
    name: "remind",
    aliases: ["reminder", "timer"],
    usage: "/remind <duration> <message>",
    description: "Schedule a timed reminder (e.g., /remind 5m Check timer)",
    execute: async (args, ctx) => {
      const match = args.trim().match(/^((?:\d+[hms])+)\s+([\s\S]+)$/i);
      if (!match) {
        return { handled: true, feedback: "Usage: /remind <duration> <message> (e.g., /remind 5m Stretch)" };
      }

      const durationText = match[1]!;
      const reminderText = match[2]!.trim();
      let delayMs = 0;
      for (const token of durationText.matchAll(/(\d+)([hms])/gi)) {
        const amount = Number.parseInt(token[1]!, 10);
        const unit = token[2]!.toLowerCase();
        if (unit === "h") delayMs += amount * 3_600_000;
        else if (unit === "m") delayMs += amount * 60_000;
        else if (unit === "s") delayMs += amount * 1_000;
      }

      if (delayMs <= 0) {
        return { handled: true, feedback: "Reminder duration must be greater than zero." };
      }

      setTimeout(() => {
        void Promise.resolve(
          ctx.createMessage({
            role: "narrator",
            content: `⏰ **Reminder:** ${reminderText}`,
          }),
        ).finally(() => {
          ctx.invalidate();
        });
        toast.info(`Reminder: ${reminderText}`, { duration: 30_000 });
      }, delayMs);

      return { handled: true, feedback: `Reminder set for ${durationText}: ${reminderText}` };
    },
  },
  {
    name: "random",
    aliases: ["rand", "event"],
    usage: "/random [theme]",
    description: "Introduce a random event into the scene",
    execute: async (args, ctx) => {
      const theme = args.trim();
      const direction = theme
        ? `Introduce an unexpected random event related to: ${theme}`
        : "Introduce an unexpected random event that fits the current scene.";
      await ctx.generate({
        chatId: ctx.chatId,
        connectionId: null,
        generationGuide: buildNarratorInstructionMessage(direction),
        generationGuideSource: "narrator",
      });
      return { handled: true };
    },
  },
  {
    name: "goto",
    aliases: ["jump", "scroll"],
    usage: "/goto <message#>",
    description: "Scroll to a specific message number",
    execute: async (args, ctx) => {
      const trimmed = args.trim();
      if (!/^\d+$/.test(trimmed)) {
        return { handled: true, feedback: "Usage: /goto <positive message number>" };
      }
      const messageNumber = Number.parseInt(trimmed, 10);
      if (!Number.isInteger(messageNumber) || messageNumber < 1) {
        return { handled: true, feedback: "Usage: /goto <positive message number>" };
      }
      useChatStore.getState().requestGotoMessage(ctx.chatId, messageNumber);
      return { handled: true };
    },
  },
  {
    name: "help",
    aliases: ["?"],
    usage: "/help",
    description: "Show available slash commands",
    execute: async () => ({
      handled: true,
      feedback: buildSlashHelpText(),
    }),
  },
  {
    name: "hide",
    aliases: [],
    usage: "/hide <positions>",
    description: "Hide messages from AI context (e.g., /hide 5 or /hide 2-5,9)",
    execute: (args, ctx) => toggleMessagesHidden(args, ctx, true),
  },
  {
    name: "unhide",
    aliases: [],
    usage: "/unhide <positions>",
    description: "Restore hidden messages to AI context (e.g., /unhide 3-8)",
    execute: (args, ctx) => toggleMessagesHidden(args, ctx, false),
  },
  {
    name: "macros",
    aliases: ["macro"],
    usage: "/macros",
    description: "Show supported prompt and chat macros",
    execute: async () => ({
      handled: true,
      feedback: buildMacrosHelpText(),
    }),
  },
];

export function listSlashCommandHelp(): Array<{ usage: string; description: string }> {
  return SLASH_COMMANDS.map(({ usage, description }) => ({ usage, description }));
}

export function buildSlashHelpText(): string {
  return ["Available Commands:", ...SLASH_COMMANDS.map((cmd) => `${cmd.usage} — ${cmd.description}`)].join("\n");
}

export function matchSlashCommand(input: string): { command: SlashCommand; args: string } | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = trimmed.match(/^\/([^\s]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;

  const token = match[1]!.toLowerCase();
  const command = SLASH_COMMANDS.find((cmd) => cmd.name === token || cmd.aliases.includes(token));
  if (!command) return null;

  return {
    command,
    args: (match[2] ?? "").trim(),
  };
}

export function getSlashCompletions(partial: string): SlashCommand[] {
  const trimmed = partial.trim();
  if (!trimmed.startsWith("/")) return [];
  const query = trimmed.slice(1).toLowerCase();
  if (!query) return [...SLASH_COMMANDS];
  return SLASH_COMMANDS.filter(
    (cmd) => cmd.name.startsWith(query) || cmd.aliases.some((alias) => alias.startsWith(query)),
  );
}
