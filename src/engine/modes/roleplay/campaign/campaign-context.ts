// What the writer sees of a campaign on each reply: the table rules and the current situation, never the whole plan.
import type { GenerationContextAttributionItem } from "../../../contracts/types/chat";
import type {
  CampaignPacing,
  CampaignProgress,
  CampaignSituation,
  RoleplayCampaignState,
} from "../../../contracts/types/roleplay-campaign";
import { readString, type JsonRecord } from "../../../generation/runtime-records";
import { currentProgress, currentSituation, readCampaign, unplannedUnwanted, unwantedThreads } from "./campaign-state";

export interface CampaignPromptContext {
  block: string;
  attributionItems: GenerationContextAttributionItem[];
}

const MAX_FACTS = 6;
const MAX_CLUES = 2;
const MAX_BETWEEN = 6;

const ENSEMBLE_LINE =
  "The people here are in the room with each other, not only with the player. Let them talk across the player, needle, interrupt, take sides and react to one another the way the lines above say, each in their own voice. Keep it tight: the player's move still matters most, and the reply ends on something for the player to answer.";

const CROWD_SPOTLIGHT_LINE =
  "This room is crowded: give the floor to one lead speaker and at most one reactor in this reply. Let everyone else stay in the background instead of chiming in at once, and introduce at most one new name, term, or thread per reply.";

const WAITING_LINE =
  "This reply: the situation above has not started. Stay in the scene the player is in and react fully to what they do there. Don't cut to the situation, and nobody acts as if it were already happening; let it come only when this moment has run its course.";

const REDO_LINE =
  "The player threw away an earlier version of this reply and wants a different one. Bring in nobody and nothing new that they didn't ask for: no arrival, interruption, message or errand. Stay with who and what is already in the scene.";

/** Thrown-away versions of one reply after which moving the story on was the problem, not the wording. */
const REDOS_AGAINST_TURN = 2;

/** Hours since the last story reply after which the next reply first grounds a returning player. */
const BREAK_HOURS = 6;

/** Lines that say the player is lost, overwhelmed or unsure what to do, in or out of character. */
const LOST_PATTERN =
  /\b(?:confus\w*|overwhelm\w*|(?:i'?m|i am|so|bit|kinda|feel(?:ing)?|getting) lost|lost me|who(?:'s| is| are| was) (?:that|this|he|she|they|these|those|all|everyone)|what(?:'s| is) (?:going on|happening)|what (?:do|should|can) i (?:do|say)|wait,? what|wait a sec(?:ond)?|hold on|slow (?:it )?down|go slow|too (?:fast|much)|one thing at a time|from the top|start over|back up|i don'?t (?:get it|understand|follow)|remind me)\b/i;

const LOST_LINE =
  "The player sounds lost or overwhelmed. Never scold, lecture, or argue with the player about the pace. If they asked out of character, answer briefly out of character first. Then, in the fiction and in a few plain sentences: where they are, who is with them (each with a few plain words), and what they are trying to do; then one clear thing they can act on. Keep this reply short, with at most two characters speaking, and nothing new: no new names, threads or reveals. The world keeps moving, gently.";

const RECENTLY_LOST_LINE =
  "The player asked to slow down on the previous turn. Keep this reply calm, readable, and focused on one thread at a time: at most two characters speaking, and no sudden pile-on of new names, jargon, or stacked hooks.";

function previousUserWasLost(messages: readonly JsonRecord[]): boolean {
  let lastAssistantIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (readString(messages[index]!.role).trim() === "assistant") {
      lastAssistantIndex = index;
      break;
    }
  }
  if (lastAssistantIndex <= 0) return false;
  for (let index = lastAssistantIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (readString(message.role).trim() !== "user") continue;
    return LOST_PATTERN.test(readString(message.content));
  }
  return false;
}

function hoursSinceLastReply(messages: readonly JsonRecord[], nowMs: number): number | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (readString(message.role).trim() !== "assistant") continue;
    const at = Date.parse(readString(message.createdAt));
    return Number.isFinite(at) ? (nowMs - at) / 3_600_000 : null;
  }
  return null;
}

function breakLine(hours: number): string {
  const span = hours >= 48 ? `${Math.round(hours / 24)} days` : `${Math.round(hours)} hours`;
  return `The player is coming back after a break of about ${span}. Open this reply with two or three plain sentences in the fiction that ground them: where they are, who is with them, and what was happening when they left off. Then carry on from their message.`;
}

/**
 * The pacing this reply gets: the snapshot's, except that pressure the player just swiped away, or that may come from
 * a thread they don't want, isn't brought in again, and a move to the next situation they threw away twice waits.
 */
function replyPacing(
  progress: CampaignProgress,
  thrownAway: number,
  unwantedInPlan: boolean,
  lost: boolean,
): CampaignPacing {
  if (progress.pacing === "press" && (thrownAway > 0 || unwantedInPlan || lost)) return "hold";
  if (progress.pacing === "turn" && !progress.begun && thrownAway >= REDOS_AGAINST_TURN) return "hold";
  return progress.pacing;
}

function pacingLine(
  pacing: CampaignPacing,
  situation: CampaignSituation,
  progress: CampaignProgress,
  state: RoleplayCampaignState,
): string {
  switch (pacing) {
    case "hold":
      if (!progress.begun) return WAITING_LINE;
      return "This reply: stay in the moment. Let the player linger, talk, touch and explore. React fully to what they did; bring no new pressure unless they invite it.";
    case "press": {
      const step = situation.pressure[Math.min(progress.clock, situation.pressure.length - 1)];
      return `This reply: bring the pressure in now. Something happens that the player has to answer: ${step}`;
    }
    case "turn": {
      const last = progress.outcomes.at(-1);
      return [
        "This reply: move the story on.",
        last ? `Show what the player's last choice led to (${last.text}),` : "Close what just happened,",
        "then carry them into the new situation below. One smooth bridge; no summary, no time-skip unless it fits.",
      ].join(" ");
    }
    case "land": {
      const ending = state.plan.endings.find((candidate) => candidate.id === progress.endingId);
      return [
        "This reply: an ending has been reached.",
        ending ? `Land it (${ending.tone}): ${ending.condition}.` : "Land it.",
        "Pay off what the player actually did, answer the main question, and leave a moment of afterglow. Do not invent a new threat.",
      ].join(" ");
    }
  }
}

/** `text` as one sentence: trailing dots and spaces trimmed, one full stop added. */
function sentence(text: string): string {
  const trimmed = text.trim().replace(/[.\s]+$/, "");
  return /[!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function castLines(state: RoleplayCampaignState, situation: CampaignSituation, progress: CampaignProgress): string[] {
  return state.plan.cast
    .filter((member) => situation.present.includes(member.id))
    .map((member) => {
      const stance = progress.stances[member.id] ?? member.towardPlayer;
      const stage = member.ladder[progress.ladder[member.id] ?? 0];
      return [
        `- ${member.name} (${member.role}). Wants: ${sentence(member.want)}`,
        `With the player: ${sentence(stance)}`,
        stage
          ? `Closeness now: ${sentence(stage.looksLike)}${stage.opensNext ? ` Opens next when: ${sentence(stage.opensNext)}` : ""}`
          : "",
      ]
        .filter(Boolean)
        .join(" ");
    });
}

/**
 * How the present cast treat each other, for pairs who are both in the room. Takes everyone's first line before
 * anyone's second, so a big scene's cap doesn't leave the last cast members out.
 */
function betweenLines(state: RoleplayCampaignState, situation: CampaignSituation): string[] {
  const present = state.plan.cast.filter((member) => situation.present.includes(member.id));
  const nameById = new Map(present.map((member) => [member.id, member.name]));
  const perMember = present.map((member) =>
    member.towardCast
      .filter((relation) => relation.castId !== member.id && nameById.has(relation.castId))
      .map((relation) => `- ${member.name} toward ${nameById.get(relation.castId)}: ${sentence(relation.text)}`),
  );
  const rounds = Math.max(0, ...perMember.map((lines) => lines.length));
  const lines: string[] = [];
  for (let round = 0; round < rounds; round += 1) {
    for (const memberLines of perMember) if (memberLines[round]) lines.push(memberLines[round]);
  }
  return lines.slice(0, MAX_BETWEEN);
}

function clueLines(state: RoleplayCampaignState, situation: CampaignSituation, progress: CampaignProgress): string[] {
  const revealed = new Set(progress.revealedClueIds);
  return state.plan.clues
    .filter((clue) => situation.clueIds.includes(clue.id) && !revealed.has(clue.id))
    .slice(0, MAX_CLUES)
    .map((clue) => `- ${clue.text}`);
}

/** The prompt text for one reply, from the plan and the snapshot it continues from. */
function campaignBlock(
  state: RoleplayCampaignState,
  progress: CampaignProgress,
  player: { lost: boolean; recentlyLost: boolean; breakHours: number | null; thrownAway: number },
): string {
  const situation = currentSituation(state, progress);
  const pressureStep = situation.pressure[Math.min(progress.clock, situation.pressure.length - 1)];
  const cast = castLines(state, situation, progress);
  const between = betweenLines(state, situation);
  const clues = clueLines(state, situation, progress);
  const unwanted = unwantedThreads(state, progress);
  const unwantedInPlan = unplannedUnwanted(state, progress).length > 0;
  const pacing = replyPacing(progress, player.thrownAway, unwantedInPlan, player.lost);
  // Nothing the plan would push in: the player threw a version away, asked to slow down, or the plan still holds what they don't want.
  const quiet = player.thrownAway > 0 || unwantedInPlan || player.lost;
  // The story is still in the moment before this situation and the player is enjoying it: name what is coming, and
  // keep its cast, clues and pressure out of the scene they are in.
  const waiting = !progress.begun && pacing === "hold";
  const debt = progress.debts.find((candidate) => candidate.due === "soon") ?? progress.debts[0];
  const facts = progress.facts.slice(-MAX_FACTS);
  const limits = state.request.limits.length > 0 ? `Never: ${state.request.limits.join("; ")}.` : "";
  return [
    "<campaign>",
    "Private notes from the game master for this reply. Use them to decide what happens; never quote them, mention a plan or a game master, or let a character know something only these notes say.",
    `Table rules: ${state.plan.tableRules}${limits ? ` ${limits}` : ""}`,
    ...(unwanted.length > 0
      ? [
          `The player isn't interested in: ${unwanted.join("; ")}. That is over, whatever else these notes say: nobody brings it up, nobody who is only there for it appears, and nothing comes of it, unless the player goes back to it themselves.`,
        ]
      : []),
    "",
    waiting
      ? `Coming next, not started — ${situation.title}. How it will open: ${situation.happening}`
      : !progress.begun || progress.replies === 0
        ? `Situation — ${situation.title}. How it opens: ${situation.happening}`
        : `Situation — ${situation.title}, already under way (don't restage how it began): ${situation.happening}`,
    ...(waiting
      ? []
      : [
          `The open question for the player: ${situation.question}`,
          ...(quiet ? [] : [`If the player lets it ride: ${pressureStep}`]),
          ...(cast.length > 0 ? ["Present:", ...cast] : []),
          ...(between.length > 0 ? ["Between them (how it shows when they share the room):", ...between] : []),
          ...(clues.length > 0 ? ["May come out if the player looks or asks (show, don't explain):", ...clues] : []),
        ]),
    ...(situation.holds.length > 0 ? [`Keep hidden for now: ${situation.holds.join("; ")}.`] : []),
    ...(facts.length > 0 ? ["What has changed so far:", ...facts.map((fact) => `- ${fact}`)] : []),
    ...(debt && !quiet ? [`Owed to the player (bring it back when it fits): ${debt.text}`] : []),
    "",
    pacingLine(pacing, situation, progress, state),
    ...(player.thrownAway > 0 && pacing === "hold" ? [REDO_LINE] : []),
    ...(between.length > 0 && !player.lost && !player.recentlyLost && !waiting ? [ENSEMBLE_LINE] : []),
    ...(cast.length >= 3 && !player.lost && !player.recentlyLost && !waiting ? [CROWD_SPOTLIGHT_LINE] : []),
    ...(player.breakHours !== null && player.breakHours >= BREAK_HOURS ? [breakLine(player.breakHours)] : []),
    ...(player.lost ? [LOST_LINE] : player.recentlyLost ? [RECENTLY_LOST_LINE] : []),
    "Characters know the player only from what they have seen, heard or been told in play; the player's card is for you, not for them.",
    "The player's latest message wins over everything here. Never write the player's words, choices, thoughts or feelings. If they do something unexpected, play it straight with real consequences instead of steering them back.",
    "</campaign>",
  ].join("\n");
}

/**
 * The campaign block for the next reply, or null when the chat is not a playing campaign. `messages` is the history
 * the reply is built on, so a regenerated reply uses the snapshot from before the reply it replaces.
 */
export function buildCampaignContext(input: {
  chatId: string;
  chatMode: string;
  metadata: unknown;
  messages: readonly JsonRecord[];
  /** The message being answered; when it sounds lost, the reply reorients the player first. */
  latestUserInput?: string;
  /** How many versions of this reply the player has thrown away; above 0 when it is being redone. */
  thrownAwayVersions?: number;
  nowMs?: number;
}): CampaignPromptContext | null {
  if (input.chatMode !== "roleplay") return null;
  const state = readCampaign(input.metadata);
  if (!state || state.status !== "playing") return null;
  const progress = currentProgress(state, input.messages);
  const block = campaignBlock(state, progress, {
    lost: LOST_PATTERN.test(input.latestUserInput ?? ""),
    recentlyLost: previousUserWasLost(input.messages),
    breakHours: hoursSinceLastReply(input.messages, input.nowMs ?? Date.now()),
    thrownAway: input.thrownAwayVersions ?? 0,
  });
  return {
    block,
    attributionItems: [
      {
        kind: "campaign",
        // The snippet would spoil the campaign wherever attribution is shown; the plan is behind the screen.
        label: "Campaign game master notes (hidden)",
        status: "injected",
        sourceId: progress.key,
        sourceCollection: "chats",
        parentSourceId: input.chatId,
        snippet: null,
        metadata: { planRevision: state.plan.revision, turn: progress.turn, pacing: progress.pacing },
      },
    ],
  };
}
