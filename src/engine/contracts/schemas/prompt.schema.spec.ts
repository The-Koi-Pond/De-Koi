import { describe, expect, it } from "vitest";

import { createPromptPresetSchema, createPromptSectionSchema, updatePromptPresetSchema } from "./prompt.schema";

describe("prompt save schemas", () => {
  it("preserves default choices and variable fields on preset updates", () => {
    const parsed = updatePromptPresetSchema.parse({
      defaultChoices: { tone: "soft", tags: ["a", "b"] },
      variableGroups: [{ name: "tone", label: "Tone", options: [{ label: "Soft", value: "soft" }] }],
      variableValues: { tone: "soft" },
    });
    expect(parsed).toMatchObject({
      defaultChoices: { tone: "soft", tags: ["a", "b"] },
      variableGroups: [{ name: "tone", label: "Tone" }],
      variableValues: { tone: "soft" },
    });
    expect(createPromptPresetSchema.parse({ name: "Preset" })).toMatchObject({
      variableGroups: [],
      variableValues: {},
    });
  });

  it("preserves marker config fields when sections are created or duplicated", () => {
    const section = createPromptSectionSchema.parse({
      presetId: "preset-1",
      name: "Character",
      markerConfig: {
        type: "character",
        characterFields: ["name"],
        lorebookFormat: "full",
        chatHistoryOptions: { maxMessages: 5, includeSystemMessages: false },
      },
    });
    expect(section.markerConfig).toMatchObject({
      characterFields: ["name"],
      lorebookFormat: "full",
      chatHistoryOptions: { maxMessages: 5, includeSystemMessages: false },
    });
  });
});
