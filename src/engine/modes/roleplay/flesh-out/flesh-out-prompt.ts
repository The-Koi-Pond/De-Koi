import type { CoachSource } from "../coach/coach-source";

export const FLESH_OUT_LIMITS = {
  sketchChars: 2000,
  sceneChars: 6000,
  messageChars: 1500,
  /** How many of the player's own earlier replies are shown as style evidence. */
  styleSamples: 4,
  styleChars: 1200,
} as const;

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit)}…` : trimmed;
}

export function fleshOutSystemPrompt(): string {
  return [
    "You turn the player's quick sketch of their next roleplay reply into the full reply they would have written with more time and energy. You write as the player's character, in the player's own style.",
    "Keep everything in the sketch: every action, every line of dialogue (in their words; fix only obvious typos) and every choice, in the same order and with the same intent.",
    "Add only what fills it out: how things are done, body language, the senses, and what the character thinks and feels in the moment. Never add a new decision, a new action with consequences, or a reveal the sketch didn't make.",
    "Write only for the player's character: never act, speak or decide for any other character, and don't describe their reactions.",
    "Match the player's style from their earlier replies: person and tense, voice, how they write actions and dialogue, and how long they usually write. Don't copy phrases from them. Never pad: a sketch of one small beat stays a short reply.",
    "Whatever the scene's content, write it fully at the heat the sketch asks for: don't soften it, fade to black, moralise or add warnings.",
    "Output only the reply text: no speaker label, no quotation marks around the whole reply, no notes and no alternatives.",
  ].join("\n");
}

function speaker(role: CoachSource["transcript"][number]["role"], personaName: string): string {
  if (role === "user") return personaName ? `YOU (${personaName})` : "YOU";
  return role === "narrator" ? "NARRATOR" : "CHARACTER";
}

/** The newest messages that fit the budget, oldest first, each capped. */
function sceneLines(source: CoachSource): string[] {
  const lines: string[] = [];
  let used = 0;
  for (let index = source.transcript.length - 1; index >= 0; index -= 1) {
    const message = source.transcript[index]!;
    const line = `${speaker(message.role, source.personaName)}: ${clip(message.content, FLESH_OUT_LIMITS.messageChars)}`;
    if (lines.length > 0 && used + line.length > FLESH_OUT_LIMITS.sceneChars) break;
    lines.push(line);
    used += line.length;
  }
  return lines.reverse();
}

export function fleshOutUserPrompt(source: CoachSource, sketch: string): string {
  const persona = source.personaName || "the player's character";
  const sections: string[] = [[`YOUR CHARACTER: ${persona}`, source.personaDescription].filter(Boolean).join("\n")];
  if (source.characters.length) {
    sections.push(
      [
        "OTHER CHARACTERS (never write for them):",
        ...source.characters.map((character) =>
          character.description ? `- ${character.name}: ${character.description}` : `- ${character.name}`,
        ),
      ].join("\n"),
    );
  }

  const ownReplies = source.transcript
    .filter((message) => message.role === "user" && message.content.trim())
    .slice(-FLESH_OUT_LIMITS.styleSamples);
  if (ownReplies.length) {
    sections.push(
      [
        "THE PLAYER'S EARLIER REPLIES (style evidence only, oldest first):",
        ...ownReplies.map((message) => `- ${clip(message.content, FLESH_OUT_LIMITS.styleChars)}`),
      ].join("\n"),
    );
  }

  const scene = sceneLines(source);
  sections.push(
    scene.length
      ? ["RECENT SCENE (oldest first):", ...scene].join("\n")
      : "RECENT SCENE: The scene hasn't started yet.",
  );
  sections.push(`THE SKETCH (the player's next reply, in a hurry):\n${clip(sketch, FLESH_OUT_LIMITS.sketchChars)}`);
  sections.push(
    ownReplies.length
      ? "TASK: Write the full reply this sketch stands for, as the player would."
      : "TASK: Write the full reply this sketch stands for. The player has no earlier replies yet, so write in the same person and tense as the sketch.",
  );
  return sections.join("\n\n");
}
