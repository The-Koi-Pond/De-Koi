import {
  buildGeneratedCharacterPublicProfile,
  characterLorebookContent,
  nameKeywords,
  type GeneratedCharacterData,
} from "../../lib/character-maker-model";

type BuildCharacterPayloadInput = {
  generated: GeneratedCharacterData;
  finalName: string;
  referenceTags: string[];
  savedTags: string[];
  nameHint: string;
  preserveNameSpelling: boolean;
  declensionHint: string;
};

type BuildLorebookEntryPayloadInput = {
  lorebookId: string;
  charId: string;
  generated: GeneratedCharacterData;
  finalName: string;
  savedTags: string[];
};

export function buildCharacterMakerPayload({
  generated,
  finalName,
  referenceTags,
  savedTags,
  nameHint,
  preserveNameSpelling,
  declensionHint,
}: BuildCharacterPayloadInput): Record<string, unknown> {
  const publicProfile = buildGeneratedCharacterPublicProfile(generated, finalName);

  return {
    data: {
      name: finalName,
      description: generated.description ?? "",
      personality: generated.personality ?? "",
      scenario: generated.scenario ?? "",
      first_mes: generated.first_mes ?? "",
      mes_example: generated.mes_example ?? "",
      creator_notes: generated.creator_notes ?? "",
      system_prompt: generated.system_prompt ?? "",
      post_history_instructions: generated.post_history_instructions ?? "",
      tags: savedTags,
      creator: "AI Character Maker",
      character_version: "1.0",
      alternate_greetings: [],
      character_book: null,
      extensions: {
        talkativeness: 0.5,
        fav: false,
        world: "",
        depth_prompt: { prompt: "", depth: 4, role: "system" as const },
        backstory: generated.backstory ?? "",
        appearance: generated.appearance ?? "",
        publicProfile,
        marinara: {
          aiCharacterMaker: {
            referenceTags,
            nameHint: nameHint.trim(),
            preserveNameSpelling,
            declensionHint: declensionHint.trim(),
          },
        },
      },
    },
  };
}

export function buildCharacterMakerLorebookEntryPayload({
  lorebookId,
  charId,
  generated,
  finalName,
  savedTags,
}: BuildLorebookEntryPayloadInput): { lorebookId: string } & Record<string, unknown> {
  return {
    lorebookId,
    name: finalName,
    content: characterLorebookContent(generated, finalName),
    description: generated.description ?? generated.personality ?? "",
    keys: nameKeywords(finalName),
    secondaryKeys: savedTags,
    enabled: true,
    tag: "character",
    characterFilterMode: "include",
    characterFilterIds: [charId],
    additionalMatchingSources: ["character_name", "character_description", "character_tags"],
    order: 100,
  };
}
