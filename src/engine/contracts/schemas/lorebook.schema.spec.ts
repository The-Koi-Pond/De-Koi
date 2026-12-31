import { describe, expect, it } from "vitest";

import {
  createLorebookEntrySchema,
  createLorebookFolderSchema,
  createLorebookSchema,
  updateLorebookSchema,
} from "./lorebook.schema";

describe("lorebook save schemas", () => {
  it("preserves generatedBy and other lorebook fields editors send", () => {
    const created = createLorebookSchema.parse({
      name: "Lore",
      generatedBy: "lorebook-maker",
      imagePath: null,
      chatId: null,
      sourceAgentId: null,
    });
    expect(created).toMatchObject({
      generatedBy: "lorebook-maker",
      imagePath: null,
      chatId: null,
      sourceAgentId: null,
    });
    expect(
      updateLorebookSchema.parse({
        characterId: null,
        characterIds: ["char-1"],
        personaId: null,
        personaIds: [],
        isGlobal: false,
        scope: { mode: "specific", chatIds: ["chat-1"] },
      }),
    ).toMatchObject({ characterIds: ["char-1"] });
  });

  it("preserves entry source metadata and folder order", () => {
    expect(
      createLorebookEntrySchema.parse({
        lorebookId: "lb-1",
        name: "Draft",
        sourceChatId: "chat-1",
        sourceMessageId: "msg-1",
        enabled: false,
      }),
    ).toMatchObject({ sourceChatId: "chat-1", sourceMessageId: "msg-1" });
    expect(createLorebookFolderSchema.parse({ lorebookId: "lb-1", name: "New Folder", order: 3 }).order).toBe(3);
  });
});
