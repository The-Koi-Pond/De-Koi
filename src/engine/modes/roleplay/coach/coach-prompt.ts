import type { CoachSource } from "./coach-source";

/** One card of advice on the user's own writing. */
export interface CoachAdvice {
  /** "good" when the user's writing is already doing the work. */
  verdict: "rut" | "good";
  whatISee: string;
  askYourself: string;
  /** A thread, card or persona detail from this story to pull in; null when nothing fits. */
  tieItBack: string | null;
  tryNext: string;
}

export const COACH_LIMITS = { transcriptChars: 9000, draftChars: 2000, messageChars: 1500 } as const;

function clip(text: string, limit: number): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit)}…` : trimmed;
}

export function coachSystemPrompt(): string {
  return [
    "You are a writing coach for the human player in a roleplay. You help them write deeper replies themselves.",
    "Read the scene, weigh the player's own lines (marked YOU) most, and give one card of advice.",
    "Never write the user's reply: no lines to paste, no dialogue for their character, no example sentences. Describe what to try; they write it.",
    "Coach for depth, not less heat: whatever the content, help it land with more want, conflict, texture and consequence. Never scold or moralise about the content, never lecture, and never add warnings.",
    "Common ruts to name when you see them: agreeing to everything, short replies that only react, never wanting anything, never refusing or hiding anything, ignoring what the other characters set up.",
    'When the writing already works, say so: set verdict to "good" and use whatISee to name what is working.',
    "Each field is one or two plain, friendly sentences.",
    "whatISee: what you notice in the player's recent writing. askYourself: one question about their character (what they want, what they fear, what they hide). tryNext: one concrete thing to try in the next reply.",
    "tieItBack: one open thread, character card detail or persona detail from the material given to you that the player could pull in. Use only what is given; if nothing fits, use null.",
    'Return only JSON: {"verdict":"rut"|"good","whatISee":"string","askYourself":"string","tieItBack":"string or null","tryNext":"string"}',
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

export function coachUserPrompt(source: CoachSource, input: { draft: string; previous: CoachAdvice | null }): string {
  const persona = source.personaName || "the user's character";
  const sections: string[] = [];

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

  if (input.previous) {
    sections.push(
      [
        "The user asked for a different angle. Your last card said:",
        `- What I see: ${input.previous.whatISee}`,
        `- Try next: ${input.previous.tryNext}`,
        "Give a different angle on the writing: don't repeat that advice.",
      ].join("\n"),
    );
  }

  return sections.join("\n\n");
}
