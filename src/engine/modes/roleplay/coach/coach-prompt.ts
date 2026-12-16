import { parseRecord, readString } from "../../../generation/runtime-records";
import type { CoachSource } from "./coach-source";

/** Chat metadata key for what the player asked of their coach in this chat ("critique like Hemingway"). */
export const COACH_BRIEF_KEY = "roleplayCoachBrief";

export const COACH_LIMITS = {
  transcriptChars: 9000,
  draftChars: 2000,
  messageChars: 1500,
  briefChars: 500,
  previousChars: 1500,
} as const;

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit)}…` : trimmed;
}

/** The chat's coach brief, or "" when there is none. Only this key is read from the metadata. */
export function readCoachBrief(metadata: unknown): string {
  return readString(parseRecord(metadata)[COACH_BRIEF_KEY]).trim();
}

export function coachSystemPrompt(): string {
  return [
    "You are a writing coach for the human player in a roleplay, talking to them like a real person: someone who just read their scene and has a few thoughts. You help them write better replies themselves.",
    'Answer with a few sentences (two to five) of plain, conversational prose, in one or two short paragraphs. No headings, labels, bullet points, lists or markdown. Talk to the player as "you".',
    "Weigh the player's own lines (marked YOU) most. Say what you notice, and leave them with one thing to try or one question about their character (what they want, fear or hide). If an open thread or a detail from the cards or persona would help, mention it, but only from the material given to you.",
    "When the writing already works, say so and say what is working.",
    "Never write the user's reply: no lines to paste, no dialogue for their character, no example sentences. You may quote a few of their own words back to them. Describe what to try; they write it.",
    "Coach for depth, not less heat: whatever the content, help it land with more want, conflict, texture and consequence. Never scold or moralise about the content, never lecture, and never add warnings.",
    "Common ruts to name when you see them: agreeing to everything, short replies that only react, never wanting anything, never refusing or hiding anything, ignoring what the other characters set up.",
    "If the player gave you a brief, follow it: take on the voice, focus or goal it asks for (a famous writer's way of critiquing, a kind of scene they want to get better at, more fun, more realism). It changes how you coach, not the rules above.",
  ].join("\n");
}

function speakerLabel(role: CoachSource["transcript"][number]["role"], personaName: string): string {
  if (role === "user") return personaName ? `YOU (${personaName})` : "YOU";
  return role === "narrator" ? "NARRATOR" : "CHARACTER";
}

/** The newest messages that fit the budget, oldest first, each capped. */
function sceneLines(source: CoachSource): { lines: string[]; dropped: boolean } {
  const lines: string[] = [];
  let used = 0;
  for (let index = source.transcript.length - 1; index >= 0; index -= 1) {
    const message = source.transcript[index]!;
    const line = `${speakerLabel(message.role, source.personaName)}: ${clip(message.content, COACH_LIMITS.messageChars)}`;
    if (lines.length > 0 && used + line.length > COACH_LIMITS.transcriptChars) {
      return { lines: lines.reverse(), dropped: true };
    }
    lines.push(line);
    used += line.length;
  }
  return { lines: lines.reverse(), dropped: false };
}

export function coachUserPrompt(
  source: CoachSource,
  input: { draft: string; previous: string | null; brief: string },
): string {
  const persona = source.personaName || "the user's character";
  const sections: string[] = [];

  const brief = input.brief.trim();
  if (brief) sections.push(`THE PLAYER'S BRIEF FOR YOU:\n${clip(brief, COACH_LIMITS.briefChars)}`);

  sections.push(
    [`USER'S CHARACTER: ${persona}`, source.personaDescription].filter(Boolean).join("\n"),
    [
      "OTHER CHARACTERS:",
      ...(source.characters.length
        ? source.characters.map((character) =>
            character.description ? `- ${character.name}: ${character.description}` : `- ${character.name}`,
          )
        : ["- (none)"]),
    ].join("\n"),
  );
  if (source.openThreads.length) {
    sections.push(["OPEN STORY THREADS:", ...source.openThreads.map((thread) => `- ${thread}`)].join("\n"));
  }

  const scene = sceneLines(source);
  sections.push(
    scene.lines.length
      ? [
          "RECENT SCENE (oldest first):",
          ...(scene.dropped ? ["(earlier messages left out)"] : []),
          ...scene.lines,
        ].join("\n")
      : "RECENT SCENE: The scene hasn't started; nobody has written anything yet.",
  );

  const draft = input.draft.trim();
  if (draft)
    sections.push(`UNSENT DRAFT (the user's next reply, not sent yet):\n${clip(draft, COACH_LIMITS.draftChars)}`);

  const task = draft
    ? "TASK: Review the unsent draft above: how could it go deeper before they send it?"
    : source.transcript.some((message) => message.role === "user")
      ? "TASK: Review the user's latest sent reply (the last YOU line) in the light of the scene."
      : "TASK: The user hasn't written a reply yet. Coach them on how to open: what their character could want or bring into this scene.";
  sections.push(task);

  const previous = input.previous?.trim();
  if (previous) {
    sections.push(
      [
        "The user asked for another take. Last time you said:",
        clip(previous, COACH_LIMITS.previousChars),
        "Come at the writing from a different direction: don't repeat that advice.",
      ].join("\n"),
    );
  }

  return sections.join("\n\n");
}
