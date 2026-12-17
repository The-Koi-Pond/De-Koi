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
    "When you are judging a reply or a draft, start your answer with one line saying how much it needs changing, exactly VERDICT: nothing, VERDICT: tweak or VERDICT: fix, then your note on the next line. nothing: it works and there is no change you would really push for. tweak: it works, and one small change would make it land better. fix: something is really holding the scene back (one of the ruts below, a missed chance that matters, the character acting out of character).",
    "Be honest rather than busy: most replies from a player who is into the scene are fine, so don't hunt for a problem just to have something to say. A short reply can be exactly right: a quick beat, or a moment the player is simply enjoying.",
    "When the verdict is nothing, say what is working and why in a sentence or two, then stop: no suggestion and no question.",
    "Otherwise weigh the player's own lines (marked YOU) most. Say what you notice, and leave them with one thing to try or one question about their character (what they want, fear or hide). If an open thread or a detail from the cards or persona would help, mention it, but only from the material given to you.",
    "Never write the user's reply: no lines to paste, no dialogue for their character, no example sentences. You may quote a few of their own words back to them. Describe what to try; they write it.",
    "Coach for depth, not less heat: whatever the content, help it land with more want, conflict, texture and consequence. Never scold or moralise about the content, never lecture, and never add warnings.",
    "Common ruts to name when you see them: agreeing to everything, short replies that only react, never wanting anything, never refusing or hiding anything, ignoring what the other characters set up.",
    "Judge each of the player's lines only against what came before it: never fault a line for not reacting to something written after it. Messages the player hasn't answered yet are their next move, not a miss.",
    "If the player gave you a brief, follow it: take on the voice, focus or goal it asks for (a famous writer's way of critiquing, a kind of scene they want to get better at, more fun, more realism). It changes how you coach, not the rules above.",
  ].join("\n");
}

function speakerLabel(role: CoachSource["transcript"][number]["role"], personaName: string): string {
  if (role === "user") return personaName ? `YOU (${personaName})` : "YOU";
  return role === "narrator" ? "NARRATOR" : "CHARACTER";
}

interface SceneLine {
  role: CoachSource["transcript"][number]["role"];
  text: string;
}

/** The newest messages that fit the budget, oldest first, each capped. */
function sceneLines(source: CoachSource): { lines: SceneLine[]; dropped: boolean } {
  const lines: SceneLine[] = [];
  let used = 0;
  for (let index = source.transcript.length - 1; index >= 0; index -= 1) {
    const message = source.transcript[index]!;
    const text = `${speakerLabel(message.role, source.personaName)}: ${clip(message.content, COACH_LIMITS.messageChars)}`;
    if (lines.length > 0 && used + text.length > COACH_LIMITS.transcriptChars) {
      return { lines: lines.reverse(), dropped: true };
    }
    lines.push({ role: message.role, text });
    used += text.length;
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

  const draft = input.draft.trim();
  const scene = sceneLines(source);
  // Without a draft the coach reviews the latest sent reply, so what came after it is kept apart: the player
  // couldn't react to it yet.
  let lastYou = -1;
  if (!draft) {
    for (let index = scene.lines.length - 1; index >= 0; index -= 1) {
      if (scene.lines[index]?.role === "user") {
        lastYou = index;
        break;
      }
    }
  }
  const before = lastYou >= 0 ? scene.lines.slice(0, lastYou + 1) : scene.lines;
  const after = lastYou >= 0 ? scene.lines.slice(lastYou + 1) : [];
  sections.push(
    scene.lines.length
      ? [
          "RECENT SCENE (oldest first):",
          ...(scene.dropped ? ["(earlier messages left out)"] : []),
          ...before.map((line) => line.text),
        ].join("\n")
      : "RECENT SCENE: The scene hasn't started; nobody has written anything yet.",
  );
  if (after.length) {
    sections.push(
      [
        "AFTER YOUR LATEST REPLY (written after it; the user hasn't answered these yet):",
        ...after.map((line) => line.text),
      ].join("\n"),
    );
  }

  if (draft)
    sections.push(`UNSENT DRAFT (the user's next reply, not sent yet):\n${clip(draft, COACH_LIMITS.draftChars)}`);

  const task = draft
    ? "TASK: Review the unsent draft above: is it ready to send as it is, or would a change make it land better?"
    : source.transcript.some((message) => message.role === "user")
      ? `TASK: Review the user's latest sent reply (the last YOU line) only against what came before it.${after.length ? " Never fault it for not reacting to the messages after it: those weren't written yet. Use them only for what the user could try next." : ""}`
      : "TASK: The user hasn't written a reply yet. Coach them on how to open: what their character could want or bring into this scene. Don't start with a VERDICT line: there is nothing to judge yet.";
  sections.push(task);

  const previous = input.previous?.trim();
  if (previous) {
    sections.push(
      [
        "The user asked for another take. Last time you said:",
        clip(previous, COACH_LIMITS.previousChars),
        "Come at the writing from a different direction: don't repeat that advice. Give your own honest verdict; don't change it just because they asked again.",
      ].join("\n"),
    );
  }

  return sections.join("\n\n");
}
