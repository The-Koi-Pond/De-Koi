import { describe, expect, it } from "vitest";
import type { StorageEntity, StorageGateway, StorageListOptions } from "../capabilities/storage";
import { resolveMacros, type MacroContext } from "../shared/macros/macro-engine";
import { assembleGenerationPrompt } from "./prompt-assembly";
import type { JsonRecord } from "./runtime-records";

function asStorageValue<T>(value: unknown): T {
  return value as T;
}

function macroContext(): MacroContext {
  return {
    user: "User",
    char: "Mira",
    characters: ["Mira"],
    variables: {},
  };
}

function promptAssemblyStorage(args: { sections: JsonRecord[]; character?: JsonRecord; characters?: JsonRecord[]; groups?: JsonRecord[] }): StorageGateway {
  const preset = {
    id: "preset-1",
    name: "Depth preset",
    wrapFormat: "xml",
    parameters: { strictRoleFormatting: true },
  };
  const characterRows = args.characters ?? [
    args.character ?? {
      id: "char-1",
      name: "Mira",
      description: "A friend who likes music.",
      tags: [],
    },
  ];

  return {
    async list<T = unknown>(entity: StorageEntity, options?: StorageListOptions): Promise<T[]> {
      if (entity === "prompts") return asStorageValue<T[]>([preset]);
      if (entity === "prompt-sections") {
        const presetId = String(options?.filters?.presetId ?? "");
        return asStorageValue<T[]>(
          args.sections.filter((section) => !presetId || String(section.presetId) === presetId),
        );
      }
      if (entity === "prompt-groups") return asStorageValue<T[]>(args.groups ?? []);
      if (entity === "prompt-variables") return [];
      if (entity === "personas") return [];
      if (entity === "regex-scripts") return [];
      if (entity === "lorebooks") return [];
      if (entity === "agents") return [];
      return [];
    },
    async get<T = unknown>(entity: StorageEntity, id: string): Promise<T | null> {
      if (entity === "characters") {
        const character = characterRows.find((row) => row.id === id);
        if (character) return asStorageValue<T>(character);
      }
      if (entity === "prompts" && id === preset.id) return asStorageValue<T>(preset);
      return null;
    },
    async create() {
      throw new Error("create should not be called");
    },
    async update() {
      throw new Error("update should not be called");
    },
    async delete() {
      return { deleted: false };
    },
    async listChatMessages() {
      return [];
    },
    async getChatMessage() {
      return null;
    },
    async createChatMessage() {
      throw new Error("createChatMessage should not be called");
    },
    async updateChatMessage() {
      throw new Error("updateChatMessage should not be called");
    },
    async deleteChatMessage() {
      return { deleted: false };
    },
    async patchChatMessageExtra<T = unknown>() {
      return asStorageValue<T>({});
    },
    async addChatMessageSwipe<T = unknown>() {
      return asStorageValue<T>({});
    },
    async patchChatMetadata<T = unknown>() {
      return asStorageValue<T>({});
    },
    async patchChatSummaries<T = unknown>() {
      return asStorageValue<T>({});
    },
    async listChatMemories() {
      return [];
    },
    async getWorldState() {
      return null;
    },
    async saveTrackerSnapshot<T = unknown>() {
      return asStorageValue<T>({});
    },
    async listLorebookEntries() {
      return [];
    },
    async listLorebookEntriesByLorebookIds() {
      return [];
    },
    async createLorebookEntries() {
      return [];
    },
    async promptFull<T = unknown>(presetId: string): Promise<T | null> {
      if (presetId !== preset.id) return null;
      return asStorageValue<T>({
        preset,
        sections: args.sections,
        groups: args.groups ?? [],
        choiceBlocks: [],
      });
    },
  };
}

describe("prompt assembly macros", () => {
  it("strips every legacy-supported banned macro form before generation", () => {
    const result = resolveMacros(
      [
        'keep {{banned "straight double"}}',
        "{{banned 'single'}}",
        "{{banned \u201ctypographic double\u201d}}",
        "{{banned unquoted text}}",
        "{{banned}}",
        "{{BANNED {{char}}}}",
        "{{banished text}} keep",
      ].join(" "),
      macroContext(),
    );

    expect(result).toBe("keep       {{banished text}} keep");
  });
});

describe("prompt assembly connected conversation context", () => {
  it("injects linked game influences into conversation prompts", async () => {
    const prompt = await assembleGenerationPrompt(promptAssemblyStorage({ sections: [] }), {
      chat: {
        id: "conversation-1",
        mode: "conversation",
        connectedChatId: "game-1",
        notes: [
          {
            id: "note-1",
            type: "influence",
            targetChatId: "conversation-1",
            content: "The linked game has entered combat.",
            consumed: false,
          },
        ],
      },
      storedMessages: [{ role: "user", content: "What changed?" }],
      connection: { provider: "openai", model: "qa-model" },
      request: { promptPresetId: "preset-1" },
      latestUserInput: "What changed?",
    });

    expect(prompt.messages.some((message) => message.content.includes("<ooc_influences>"))).toBe(true);
    expect(prompt.messages.some((message) => message.content.includes("The linked game has entered combat."))).toBe(
      true,
    );
  });
});

describe("prompt assembly Spotify command", () => {
  it("offers [spotify: …] to Conversation characters only when it is available", async () => {
    const promptFor = async (spotifyCommandAvailable: boolean) => {
      const prompt = await assembleGenerationPrompt(promptAssemblyStorage({ sections: [] }), {
        chat: { id: "conversation-1", mode: "conversation", characterIds: ["char-1"], metadata: {} },
        storedMessages: [{ role: "user", content: "Play me something." }],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "Play me something.",
        spotifyCommandAvailable,
      });
      return prompt.messages.map((message) => message.content).join("\n");
    };

    expect(await promptFor(true)).toContain('[spotify: title="Song title", artist="Artist name"]');
    expect(await promptFor(false)).not.toContain("[spotify:");
  });
});

describe("prompt assembly merged roleplay", () => {
  it("adds ensemble anti-repetition guidance without forcing a targeted turn", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [],
        characters: [
          { id: "harlequin", name: "Harlequin", description: "Harlequin core description.", tags: [] },
          { id: "jester", name: "Jester", description: "Jester core description.", tags: [] },
          { id: "pierrot", name: "Pierrot", description: "Pierrot core description.", tags: [] },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["harlequin", "jester", "pierrot"],
          metadata: { groupChatMode: "merged" },
        },
        storedMessages: [{ role: "user", content: "Continue." }],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "Continue.",
      },
    );

    const promptText = prompt.messages.map((message) => message.content).join("\n");

    expect(promptText).toContain("Keep the merged Game Master style");
    expect(promptText).toContain("Avoid echoing the same signature phrase");
    expect(promptText).not.toContain("Write this turn only from");
  });

  it("expires scene bootstrap context after six exchanges but keeps durable scene instructions", async () => {
    const storedMessages = Array.from({ length: 13 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `scene message ${index + 1}`,
    }));
    const prompt = await assembleGenerationPrompt(promptAssemblyStorage({ sections: [] }), {
      chat: {
        id: "scene-1",
        mode: "roleplay",
        characterIds: ["char-1"],
        metadata: {
          sceneStatus: "active",
          sceneRelationshipHistory: "Opening relationship state that the scene has since changed.",
          sceneConversationContext: "Conversation context used to launch the scene.",
          sceneScenario: "The characters are preparing to begin the original ritual.",
          sceneSystemPrompt: "Keep this durable scene-specific boundary in force.",
          lastRoleplaySceneSummary: "Current continuity says the ritual became a negotiation.",
        },
      },
      storedMessages,
      connection: { provider: "openai", model: "qa-model" },
      request: { promptPresetId: "preset-1" },
      latestUserInput: "scene message 13",
    });

    const promptText = prompt.messages.map((message) => message.content).join("\n");

    expect(promptText).not.toContain("Opening relationship state that the scene has since changed.");
    expect(promptText).not.toContain("Conversation context used to launch the scene.");
    expect(promptText).not.toContain("The characters are preparing to begin the original ritual.");
    expect(promptText).toContain("Keep this durable scene-specific boundary in force.");
    expect(promptText).toContain("Current continuity says the ritual became a negotiation.");
  });

  it("keeps scene bootstrap context through the first six exchanges", async () => {
    const visibleMessages = Array.from({ length: 12 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: `opening message ${index + 1}`,
    }));
    const storedMessages = [
      { role: "system", content: "Hidden processing row.", extra: { hiddenFromAI: true } },
      { role: "assistant", content: "" },
      ...visibleMessages,
    ];
    const prompt = await assembleGenerationPrompt(promptAssemblyStorage({ sections: [] }), {
      chat: {
        id: "scene-1",
        mode: "roleplay",
        characterIds: ["char-1"],
        metadata: {
          sceneStatus: "active",
          sceneRelationshipHistory: "Opening relationship state.",
          sceneConversationContext: "Conversation context used to launch the scene.",
          sceneScenario: "The characters are preparing to begin the ritual.",
          sceneSystemPrompt: "Keep this durable scene-specific boundary in force.",
        },
      },
      storedMessages,
      connection: { provider: "openai", model: "qa-model" },
      request: { promptPresetId: "preset-1" },
      latestUserInput: "opening message 12",
    });

    const promptText = prompt.messages.map((message) => message.content).join("\n");

    expect(promptText).toContain("Opening relationship state.");
    expect(promptText).toContain("Conversation context used to launch the scene.");
    expect(promptText).toContain("The characters are preparing to begin the ritual.");
    expect(promptText).toContain("Keep this durable scene-specific boundary in force.");
  });
});
describe("prompt assembly preset depth sections", () => {
  it("does not append character description extensions to prompt macros", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        character: {
          id: "char-1",
          name: "Mira",
          description: "A friend who likes music.",
          tags: [],
          extensions: {
            altDescriptions: [{ active: true, content: "Hidden combat-state description." }],
          },
        },
        sections: [
          {
            id: "description-macro",
            presetId: "preset-1",
            identifier: "descriptionMacro",
            name: "Description Macro",
            content: "{{description}}",
            role: "system",
            enabled: true,
            sortOrder: 10,
          },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
        },
        storedMessages: [{ role: "user", content: "hello" }],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "hello",
      },
    );

    const promptText = prompt.messages.map((message) => message.content).join("\n");
    expect(promptText).toContain("A friend who likes music.");
    expect(promptText).not.toContain("Hidden combat-state description.");
  });

  it("fills SillyTavern chat-history macros from the stored chat", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [
          {
            id: "history-macros",
            presetId: "preset-1",
            identifier: "historyMacros",
            name: "History Macros",
            content: "Last from user: {{lastUserMessage}} Last from {{char}}: {{lastCharMessage}} Idle: {{idle_duration}}",
            role: "system",
            enabled: true,
            sortOrder: 10,
          },
        ],
      }),
      {
        chat: { id: "chat-1", mode: "roleplay", characterIds: ["char-1"] },
        storedMessages: [
          { role: "user", content: "Did you hear that?", createdAt: new Date(Date.now() - 5 * 60_000).toISOString() },
          { role: "assistant", content: "Only the wind.", createdAt: new Date(Date.now() - 4 * 60_000).toISOString() },
          { role: "user", content: "Let's go look.", createdAt: new Date().toISOString() },
        ],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "Let's go look.",
      },
    );

    const promptText = prompt.messages.map((message) => message.content).join("\n");
    expect(promptText).toContain("Last from user: Let's go look. Last from Mira: Only the wind. Idle: 5 minutes");
  });

  it("injects depth-positioned preset sections at the requested chat-history depth", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [
          {
            id: "ordered-before",
            presetId: "preset-1",
            identifier: "orderedBefore",
            name: "Ordered Before",
            content: "Ordered before history.",
            role: "system",
            enabled: true,
            sortOrder: 10,
          },
          {
            id: "depth-reminder",
            presetId: "preset-1",
            identifier: "depthReminder",
            name: "Depth Reminder",
            content: "Depth preset reminder.",
            role: "system",
            enabled: true,
            sortOrder: 20,
            injectionPosition: "depth",
            injectionDepth: 2,
            injectionOrder: 5,
          },
          {
            id: "chat-history",
            presetId: "preset-1",
            identifier: "chatHistory",
            name: "Chat History",
            content: "",
            role: "system",
            enabled: true,
            sortOrder: 30,
            markerConfig: { type: "chat_history" },
          },
          {
            id: "ordered-after",
            presetId: "preset-1",
            identifier: "orderedAfter",
            name: "Ordered After",
            content: "Ordered after history.",
            role: "system",
            enabled: true,
            sortOrder: 40,
          },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
        },
        storedMessages: [
          { role: "user", content: "history-1" },
          { role: "assistant", content: "history-2" },
          { role: "user", content: "history-3" },
          { role: "assistant", content: "history-4" },
        ],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "history-4",
      },
    );

    const depthIndex = prompt.messages.findIndex((message) => message.content.includes("Depth preset reminder."));
    const history2Index = prompt.messages.findIndex((message) => message.content === "history-2");
    const history3Index = prompt.messages.findIndex((message) => message.content === "history-3");
    const orderedBeforeIndex = prompt.messages.findIndex((message) => message.content.includes("Ordered before history."));
    const orderedAfterIndex = prompt.messages.findIndex((message) => message.content.includes("Ordered after history."));

    expect(orderedBeforeIndex).toBeLessThan(history2Index);
    expect(history2Index).toBeLessThan(depthIndex);
    expect(depthIndex).toBeLessThan(history3Index);
    expect(orderedAfterIndex).toBeGreaterThan(history3Index);
  });

  it("does not add the fallback system prompt for depth-only presets with resolved content", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [
          {
            id: "depth-only",
            presetId: "preset-1",
            identifier: "depthOnly",
            name: "Depth Only",
            content: "Depth-only preset instruction.",
            role: "system",
            enabled: true,
            sortOrder: 10,
            injectionPosition: "depth",
            injectionDepth: 1,
            injectionOrder: 5,
          },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
        },
        storedMessages: [
          { role: "user", content: "history-1" },
          { role: "assistant", content: "history-2" },
        ],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "history-2",
      },
    );

    expect(prompt.messages.some((message) => message.content.includes("Depth-only preset instruction."))).toBe(true);
    expect(prompt.messages.some((message) => message.content === "history-1")).toBe(true);
    expect(prompt.messages.some((message) => message.content === "history-2")).toBe(true);
    expect(prompt.messages.some((message) => message.contextKind === "prompt")).toBe(false);
  });

  it("still falls back when depth-positioned preset sections resolve empty", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [
          {
            id: "empty-depth-only",
            presetId: "preset-1",
            identifier: "emptyDepthOnly",
            name: "Empty Depth Only",
            content: "{{banned empty depth section}}",
            role: "system",
            enabled: true,
            sortOrder: 10,
            injectionPosition: "depth",
            injectionDepth: 1,
            injectionOrder: 5,
          },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
        },
        storedMessages: [{ role: "user", content: "history-1" }],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "history-1",
      },
    );

    expect(prompt.messages.some((message) => message.content.includes("empty depth section"))).toBe(false);
    expect(prompt.messages.some((message) => message.contextKind === "prompt")).toBe(true);
  });

  it("keeps committed tracker context before the latest history message in strict-role prompts", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({ sections: [] }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
          metadata: {
            activeAgentIds: ["world-state"],
          },
          gameState: {
            location: "Library",
            weather: "Rain",
          },
        },
        storedMessages: [
          { role: "user", content: "Where are we?" },
          { role: "assistant", content: "You step inside." },
          { role: "user", content: "What do I see?" },
        ],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "What do I see?",
      },
    );

    const providerPrompt = prompt.messages.map((message) => message.content).join("\n\n");
    expect(providerPrompt).toContain("Trackers:\n<world_state>");
    expect(providerPrompt.indexOf("Trackers:\n<world_state>")).toBeLessThan(
      providerPrompt.indexOf("[History]\nWhat do I see?"),
    );
  });

  it("keeps committed tracker context after history and before a later last-message block", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [
          {
            id: "setup",
            presetId: "preset-1",
            identifier: "setup",
            name: "Setup",
            content: "Follow the current scene.",
            role: "system",
            enabled: true,
            sortOrder: 10,
          },
          {
            id: "chat-history",
            presetId: "preset-1",
            identifier: "chatHistory",
            name: "Chat History",
            content: "",
            role: "system",
            enabled: true,
            sortOrder: 20,
            markerConfig: { type: "chat_history" },
          },
          {
            id: "last-message",
            presetId: "preset-1",
            identifier: "lastMessage",
            name: "Last Message",
            content: "Assistant final beat.",
            role: "system",
            enabled: true,
            sortOrder: 30,
          },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
          metadata: {
            activeAgentIds: ["world-state"],
          },
          gameState: {
            location: "Library",
            weather: "Rain",
          },
        },
        storedMessages: [
          { role: "user", content: "Where are we?" },
          { role: "assistant", content: "You step inside." },
          { role: "user", content: "What do I see?" },
        ],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "What do I see?",
      },
    );

    const providerPrompt = prompt.messages.map((message) => message.content).join("\n\n");
    const historyIndex = providerPrompt.indexOf("[History]\nWhat do I see?");
    const trackerIndex = providerPrompt.indexOf("Trackers:\n<world_state>");
    const lastMessageIndex = providerPrompt.indexOf("<last_message>");

    expect(historyIndex).toBeGreaterThanOrEqual(0);
    expect(trackerIndex).toBeGreaterThan(historyIndex);
    expect(trackerIndex).toBeLessThan(lastMessageIndex);
  });

  it("dedupes older last-message prompt wrappers before injecting tracker context", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [
          {
            id: "old-last-message",
            presetId: "preset-1",
            identifier: "oldLastMessage",
            name: "Last Message",
            content: "Stale last-message block.",
            role: "system",
            enabled: true,
            sortOrder: 10,
          },
          {
            id: "chat-history",
            presetId: "preset-1",
            identifier: "chatHistory",
            name: "Chat History",
            content: "",
            role: "system",
            enabled: true,
            sortOrder: 20,
            markerConfig: { type: "chat_history" },
          },
          {
            id: "current-last-message",
            presetId: "preset-1",
            identifier: "currentLastMessage",
            name: "Last Message",
            content: "Current last-message block.",
            role: "system",
            enabled: true,
            sortOrder: 30,
          },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
          metadata: {
            activeAgentIds: ["world-state"],
          },
          gameState: {
            location: "Library",
          },
        },
        storedMessages: [{ role: "user", content: "What do I see?" }],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "What do I see?",
      },
    );

    const providerPrompt = prompt.messages.map((message) => message.content).join("\n\n");

    expect(providerPrompt).toContain("Stale last-message block.");
    expect(providerPrompt).toContain("<last_message>\n    Current last-message block.");
    expect(providerPrompt.match(/<last_message>/g)).toHaveLength(1);
  });

  it("dedupes older last-message wrappers inside grouped preset sections", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        groups: [
          {
            id: "group-1",
            presetId: "preset-1",
            name: "Context Group",
            enabled: true,
          },
        ],
        sections: [
          {
            id: "old-last-message",
            presetId: "preset-1",
            identifier: "oldLastMessage",
            name: "Last Message",
            content: "Grouped stale last-message block.",
            role: "system",
            enabled: true,
            sortOrder: 10,
            groupId: "group-1",
          },
          {
            id: "chat-history",
            presetId: "preset-1",
            identifier: "chatHistory",
            name: "Chat History",
            content: "",
            role: "system",
            enabled: true,
            sortOrder: 20,
            markerConfig: { type: "chat_history" },
          },
          {
            id: "current-last-message",
            presetId: "preset-1",
            identifier: "currentLastMessage",
            name: "Last Message",
            content: "Current last-message block.",
            role: "system",
            enabled: true,
            sortOrder: 30,
          },
        ],
      }),
      {
        chat: {
          id: "chat-1",
          mode: "roleplay",
          characterIds: ["char-1"],
          metadata: {
            activeAgentIds: ["world-state"],
          },
          gameState: {
            location: "Library",
          },
        },
        storedMessages: [{ role: "user", content: "What do I see?" }],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "What do I see?",
      },
    );

    const providerPrompt = prompt.messages.map((message) => message.content).join("\n\n");

    expect(providerPrompt).toContain("Grouped stale last-message block.");
    expect(providerPrompt).toContain("<last_message>\n    Current last-message block.");
    expect(providerPrompt.match(/<last_message>/g)).toHaveLength(1);
  });

  it("keeps all-done active quest identity in quest tracker prompt context", async () => {
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({ sections: [] }),
      {
        chat: {
          id: "chat-1",
          mode: "game",
          characterIds: ["char-1"],
          metadata: {
            activeAgentIds: ["quest"],
          },
          gameState: {
            playerStats: {
              status: "Ready to report back.",
              stats: [],
              attributes: null,
              skills: {},
              inventory: [],
              activeQuests: [
                {
                  questEntryId: "river-shrine",
                  name: "Restore the River Shrine",
                  currentStage: 2,
                  objectives: [{ objectiveId: "done", text: "Repair the sluice gate", completed: true }],
                  rewards: ["Village renown"],
                  notes: "The elder is waiting for confirmation.",
                  completed: false,
                },
              ],
            },
          },
        },
        storedMessages: [
          { role: "user", content: "I fixed the sluice gate." },
          { role: "assistant", content: "The restored water rushes through the shrine." },
        ],
        connection: { provider: "openai", model: "qa-model" },
        request: { promptPresetId: "preset-1" },
        latestUserInput: "I fixed the sluice gate.",
      },
    );

    const providerPrompt = prompt.messages.map((message) => message.content).join("\n\n");

    expect(providerPrompt).toContain("<quest_tracker>");
    expect(providerPrompt).toContain("Restore the River Shrine");
    expect(providerPrompt).toContain("Village renown");
    expect(providerPrompt).not.toContain("Repair the sluice gate");
  });
});

describe("prompt assembly strict role preservation", () => {
  it("never relabels an assistant rant as user after a mid-history system depth note in conversation mode", async () => {
    const rant = "ASSISTANT_WHOLE_RANT I cannot believe the printer ate my thesis three times in a row.";
    const reply = "USER_SHORT_REPLY damn that's rough";
    const prompt = await assembleGenerationPrompt(
      promptAssemblyStorage({
        sections: [],
        character: {
          id: "char-1",
          name: "Mira",
          description: "A friend who vents over text.",
          extensions: {
            depth_prompt: {
              prompt: "Stay grounded and casual.",
              depth: 3,
              role: "system",
            },
          },
          tags: [],
        },
      }),
      {
        chat: {
          id: "conversation-strict-depth",
          mode: "conversation",
          characterIds: ["char-1"],
          metadata: {},
        },
        storedMessages: [
          { role: "user", content: "how was work?" },
          { role: "assistant", characterId: "char-1", content: rant },
          { role: "user", content: reply },
        ],
        connection: { provider: "anthropic", model: "claude-sonnet-4-5" },
        request: {},
        latestUserInput: reply,
      },
    );

    const rantMessage = prompt.messages.find((message) => message.content.includes(rant));
    const replyMessage = prompt.messages.find((message) => message.content.includes(reply));

    expect(rantMessage?.role).toBe("assistant");
    expect(replyMessage?.role).toBe("user");
    expect(replyMessage?.content).not.toContain(rant);
  });

  it("never relabels a leading assistant greeting or merges the user reply onto it in conversation mode", async () => {
    const greetingRant = "ASSISTANT_GREETING_RANT Okay sit down because you will not believe what just happened.";
    const reply = "USER_FIRST_REPLY what happened?!";
    const prompt = await assembleGenerationPrompt(promptAssemblyStorage({ sections: [] }), {
      chat: {
        id: "conversation-leading-assistant",
        mode: "conversation",
        characterIds: ["char-1"],
        metadata: {},
      },
      storedMessages: [
        { role: "assistant", characterId: "char-1", content: greetingRant },
        { role: "user", content: reply },
      ],
      connection: { provider: "anthropic", model: "claude-sonnet-4-5" },
      request: {},
      latestUserInput: reply,
    });

    const nonSystem = prompt.messages.filter((message) => message.role !== "system");
    expect(nonSystem[0]?.role).toBe("user");
    const greetingMessage = prompt.messages.find((message) => message.content.includes(greetingRant));
    const replyMessage = prompt.messages.find((message) => message.content.includes(reply));

    expect(greetingMessage?.role).toBe("assistant");
    expect(replyMessage?.role).toBe("user");
    expect(replyMessage?.content).not.toContain(greetingRant);
  });

  it("never merges an assistant rant into the following user turn when a depth note sits right before it without commands", async () => {
    const rant = "ASSISTANT_RANT_WITHOUT_COMMANDS Here is a five-paragraph vent about the landlord.";
    const reply = "USER_SHORT_REPLY yeah that's awful";
    const prompt = await assembleGenerationPrompt(promptAssemblyStorage({ sections: [] }), {
      chat: {
        id: "conversation-depth-no-commands",
        mode: "conversation",
        characterIds: ["char-1"],
        metadata: {
          conversationCommandsEnabled: false,
          authorNotes: "Keep replies grounded.",
          authorNotesDepth: 2,
          authorNotesRole: "system",
        },
      },
      storedMessages: [
        { role: "user", content: "what's wrong?" },
        { role: "assistant", characterId: "char-1", content: rant },
        { role: "user", content: reply },
      ],
      connection: { provider: "openai", model: "qa-model" },
      request: {},
      latestUserInput: reply,
    });

    const rantMessage = prompt.messages.find((message) => message.content.includes(rant));
    const replyMessage = prompt.messages.find((message) => message.content.includes(reply));

    expect(rantMessage?.role).toBe("assistant");
    expect(replyMessage?.role).toBe("user");
    expect(replyMessage?.content).not.toContain(rant);
  });
});
