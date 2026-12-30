import type { CharacterData, CharacterSceneBackground } from "../../../../engine/contracts/types/character";
import type { StarterCharacter } from "../../../../engine/modes/roleplay/starter-characters";

export type CharacterCreateInput = {
  name: string;
  format: "chara_card_v2";
  data: CharacterData;
};

export function blankCharacterCreateInput(name: string, description = ""): CharacterCreateInput {
  return {
    name,
    format: "chara_card_v2",
    data: {
      name,
      description,
      personality: "",
      scenario: "",
      first_mes: "",
      mes_example: "",
      creator_notes: "",
      system_prompt: "",
      post_history_instructions: "",
      tags: [],
      creator: "",
      character_version: "1.0",
      alternate_greetings: [],
      character_book: null,
      extensions: {
        talkativeness: 0.5,
        fav: false,
        world: "",
        depth_prompt: { prompt: "", depth: 4, role: "system" },
        backstory: "",
        appearance: "",
      },
    },
  };
}

export function starterCharacterCreateInput(starter: StarterCharacter): CharacterCreateInput {
  const base = blankCharacterCreateInput(starter.name, starter.description);
  const stagingExtensions: { sceneBackgrounds?: CharacterSceneBackground[]; startsStaged?: boolean } = starter.staging
    ? {
        sceneBackgrounds: starter.staging.scenes.map((scene) => ({
          background: scene.background,
          name: scene.name,
          keywords: [...scene.keywords],
        })),
        startsStaged: true,
      }
    : {};

  return {
    ...base,
    data: {
      ...base.data,
      personality: starter.personality,
      scenario: starter.scenario,
      first_mes: starter.firstMessage,
      tags: [...starter.tags],
      creator: "De-Koi",
      creator_notes: starter.hook,
      extensions: {
        ...base.data.extensions,
        ...stagingExtensions,
      },
    },
  };
}
