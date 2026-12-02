// The campaign's stored state and the pure rules that move it. Nothing here calls a model or storage.
import type {
  CampaignPacing,
  CampaignProgress,
  CampaignSituation,
  RoleplayCampaignState,
} from "../../../contracts/types/roleplay-campaign";
import { boolish, parseRecord, readString, type JsonRecord } from "../../../generation/runtime-records";
import { storedCampaignSchema, type CampaignTick } from "./campaign-schemas";

export const CAMPAIGN_METADATA_KEY = "roleplayCampaign";
export const START_KEY = "start";

/** Snapshots kept besides `start`: enough to roll back a few regenerations, edits or deletes. */
const KEPT_SNAPSHOTS = 8;
const MAX_FACTS = 20;
const MAX_DEBTS = 8;
const MAX_SWIPED_AWAY = 6;
const MAX_NOT_INTERESTED = 10;
/** Replies a situation may sit still before the pressure is brought in regardless. */
const PATIENCE = { short: 2, medium: 3, long: 5 } as const;
/**
 * Replies after which an unsettled situation is left behind (the moment passes, and the plan moves on) unless the
 * player is plainly enjoying it there. Also how long a situation that hasn't begun waits before it is brought in.
 */
const LINGER_LIMIT = { short: 5, medium: 7, long: 10 } as const;
/** User turns this short count as passive; three in a row and the pressure comes in. */
const PASSIVE_USER_CHARS = 60;
const PASSIVE_TURNS = 3;
/** Fewest replies between two replans. */
const REPLAN_GAP = 6;

/** The chat's campaign, or null when it has none or what is stored is not a campaign this version can read. */
export function readCampaign(metadata: unknown): RoleplayCampaignState | null {
  const raw = parseRecord(metadata)[CAMPAIGN_METADATA_KEY];
  if (raw === undefined || raw === null) return null;
  const parsed = storedCampaignSchema.safeParse(raw);
  if (!parsed.success) {
    console.warn("[campaign] stored campaign could not be read", parsed.error.issues.slice(0, 3));
    return null;
  }
  const state = parsed.data as RoleplayCampaignState;
  return state.progress[0]?.key === START_KEY ? state : null;
}

/** A short stable hash (FNV-1a, 32-bit) of a reply's text. */
function hashText(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Identifies one version of one reply: a swipe or an edit gets a new key, so its snapshot no longer matches. */
export function replyKey(message: JsonRecord): string {
  return `${readString(message.id).trim()}#${hashText(readString(message.content))}`;
}

function hidden(message: JsonRecord): boolean {
  return boolish(message.hiddenFromAI, false) || boolish(parseRecord(message.extra).hiddenFromAI, false);
}

/** Visible user and assistant messages, oldest first. */
export function visibleTurns(messages: readonly JsonRecord[]): JsonRecord[] {
  return messages.filter((message) => {
    const role = readString(message.role).trim();
    return (role === "user" || role === "assistant") && !hidden(message) && readString(message.content).trim();
  });
}

/** The message id a snapshot key was made from (`replyKey` is `<id>#<hash>`). */
function keyMessageId(key: string): string {
  const cut = key.lastIndexOf("#");
  return cut > 0 ? key.slice(0, cut) : key;
}

/**
 * The snapshot that describes the chat as it stands: the newest one whose reply is still in `messages` exactly as it
 * was processed, with no earlier processed reply changed since. A regenerated or edited reply no longer matches, so
 * the campaign falls back to the point before it, even when later replies are untouched: they were read on top of
 * the old text. A reply that is missing (deleted, hidden, or older than a loaded page) is skipped. `start` always
 * matches.
 */
export function currentProgress(state: RoleplayCampaignState, messages: readonly JsonRecord[]): CampaignProgress {
  const keysById = new Map(
    visibleTurns(messages)
      .filter((message) => message.role === "assistant")
      .map((message) => [readString(message.id).trim(), replyKey(message)] as const),
  );
  let current = state.progress[0]!;
  for (let index = 1; index < state.progress.length; index += 1) {
    const snapshot = state.progress[index]!;
    const now = keysById.get(keyMessageId(snapshot.key));
    if (now === snapshot.key) current = snapshot;
    else if (now !== undefined) break;
  }
  return current;
}

/**
 * The assistant replies the runner has not read yet, with the user turns between them, or empty when the newest
 * reply is already processed. The opening message counts as read: the plan wrote it.
 */
export function unreadExchange(
  state: RoleplayCampaignState,
  messages: readonly JsonRecord[],
): { from: CampaignProgress; turns: JsonRecord[] } {
  const turns = visibleTurns(messages);
  const from = currentProgress(state, messages);
  const lastAssistant = [...turns].reverse().find((message) => message.role === "assistant");
  if (!lastAssistant || replyKey(lastAssistant) === from.key) return { from, turns: [] };
  const startIndex =
    from.key === START_KEY
      ? turns.findIndex((message) => message.role === "assistant") + 1
      : turns.findIndex((message) => message.role === "assistant" && replyKey(message) === from.key) + 1;
  const unread = turns.slice(Math.max(0, startIndex));
  // Only the opening exists (no user turn yet): nothing to read.
  return { from, turns: unread.some((message) => message.role === "user") ? unread : [] };
}

function situationById(state: RoleplayCampaignState, id: string): CampaignSituation | null {
  return state.plan.situations.find((situation) => situation.id === id) ?? null;
}

/** The situation in play or waited for. A replan may have rewritten a waited-for one: then the first unplayed one. */
export function currentSituation(state: RoleplayCampaignState, progress: CampaignProgress): CampaignSituation {
  const played = new Set(progress.outcomes.map((outcome) => outcome.situationId));
  return (
    situationById(state, progress.situationId) ??
    state.plan.situations.find((situation) => !played.has(situation.id)) ??
    state.plan.situations[0]!
  );
}

/** The situation that comes after `situation` when an exit names none: the next unplayed one in order. */
function nextSituationId(
  state: RoleplayCampaignState,
  situation: CampaignSituation,
  played: Set<string>,
): string | null {
  const ordered = state.plan.situations;
  const index = ordered.findIndex((candidate) => candidate.id === situation.id);
  const after = ordered.slice(index + 1).find((candidate) => !played.has(candidate.id));
  return after?.id ?? null;
}

function sameThread(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** `threads` plus the ones in `added` it doesn't name yet, newest kept. */
function addThreads(threads: readonly string[], added: readonly string[], max: number): string[] {
  const all = [...threads];
  for (const thread of added) if (!all.some((known) => sameThread(known, thread))) all.push(thread);
  return all.slice(-max);
}

/** Everything the player doesn't want in this campaign: what they said themselves, then what they showed in play. */
export function unwantedThreads(state: RoleplayCampaignState, progress: CampaignProgress): string[] {
  return addThreads(state.notInterested, progress.notInterested, 2 * MAX_NOT_INTERESTED);
}

/** The unwanted threads the plan may still hold: no replan has taken them out yet. */
export function unplannedUnwanted(state: RoleplayCampaignState, progress: CampaignProgress): string[] {
  return unwantedThreads(state, progress).filter(
    (thread) => !state.plannedWithout.some((done) => sameThread(done, thread)),
  );
}

/** The campaign with a thread the player doesn't want added. */
export function withoutThread(state: RoleplayCampaignState, thread: string, now: string): RoleplayCampaignState {
  const text = thread.replace(/\s+/g, " ").trim();
  if (!text) return state;
  return { ...state, notInterested: addThreads(state.notInterested, [text], MAX_NOT_INTERESTED), updatedAt: now };
}

/** The campaign with a turned-down thread allowed again, however it was turned down. The plan isn't put back. */
export function withThreadAllowed(state: RoleplayCampaignState, thread: string, now: string): RoleplayCampaignState {
  const drop = (threads: string[]) => threads.filter((candidate) => !sameThread(candidate, thread));
  return {
    ...state,
    notInterested: drop(state.notInterested),
    plannedWithout: drop(state.plannedWithout),
    progress: state.progress.map((snapshot) => ({
      ...snapshot,
      notInterested: drop(snapshot.notInterested),
      swipedAway: drop(snapshot.swipedAway),
    })),
    updatedAt: now,
  };
}

function newDebtId(progress: CampaignProgress, index: number): string {
  return `debt-${progress.turn + 1}-${index + 1}`;
}

export interface TickContext {
  /** The new reply's key. */
  key: string;
  /** Character counts of the user turns in the read exchange and before it, newest last. */
  recentUserLengths: number[];
  now: string;
}

/**
 * Applies the runner's read of one exchange and returns the next snapshot. The model proposes; these rules keep the
 * story moving and the state honest: unknown ids are dropped, a situation that sits still too long or a passive player
 * brings the pressure in, and a clock that ran out moves the story on once the player has had a reply to answer it.
 * The campaign never runs ahead of the page: a situation that has not begun there can't be settled, pressed or ended,
 * and one the player is enjoying, or the last one, is never taken away from them.
 */
export function applyTick(
  state: RoleplayCampaignState,
  from: CampaignProgress,
  tick: CampaignTick,
  context: TickContext,
) {
  const planned = currentSituation(state, from);
  const before = new Set(from.outcomes.map((outcome) => outcome.situationId));
  const shown = tick.onPage === undefined ? planned.id : tick.onPage;
  const onPage = shown !== null && !before.has(shown) ? situationById(state, shown) : null;
  // The player took the plan in another order: what is on the page is in play, and the one not settled stays unplayed.
  const followed = onPage !== null && onPage.id !== planned.id && (!from.begun || tick.situation === "ongoing");
  const situation = followed && onPage ? onPage : planned;
  const inPlay = from.begun && !followed;
  const clockBefore = followed ? 0 : from.clock;
  const castIds = new Set(state.plan.cast.map((member) => member.id));
  const clueIds = new Set(state.plan.clues.map((clue) => clue.id));
  const endingIds = new Set(state.plan.endings.map((ending) => ending.id));

  const revealed = [...new Set([...from.revealedClueIds, ...tick.revealedClueIds.filter((id) => clueIds.has(id))])];
  const facts = [...from.facts, ...tick.newFacts].slice(-MAX_FACTS);
  const paid = new Set(tick.debtsPaidIds);
  const debts = [
    ...from.debts.filter((debt) => !paid.has(debt.id)),
    ...tick.debtsCreated.map((debt, index) => ({ id: newDebtId(from, index), text: debt.text, due: debt.due })),
  ].slice(-MAX_DEBTS);
  const stances = { ...from.stances };
  for (const stance of tick.stances) if (castIds.has(stance.castId)) stances[stance.castId] = stance.text;
  const ladder = { ...from.ladder };
  for (const step of tick.ladder) {
    const member = state.plan.cast.find((candidate) => candidate.id === step.castId);
    if (!member || member.ladder.length === 0) continue;
    // Closeness moves one stage at a time, either way.
    const current = ladder[member.id] ?? 0;
    const target = Math.min(member.ladder.length - 1, Math.max(0, step.stage));
    ladder[member.id] = current + Math.sign(target - current);
  }

  const steps = situation.pressure.length;
  const following = nextSituationId(state, situation, new Set([...before, situation.id]));
  let clock = inPlay && tick.clockAdvanced ? Math.min(steps, clockBefore + 1) : clockBefore;
  let status = tick.situation;
  let outcomeText = tick.outcome;
  // Not on the page before this exchange: all that can happen to it is being dropped for the next one. Opening it and
  // the player's answer to it are never the same exchange.
  if (!inPlay && !(status === "left" && !onPage && following)) status = "ongoing";
  const canMoveOn = inPlay && status === "ongoing" && following !== null && tick.pacing !== "hold";
  // The last step landed in an earlier reply and the player has answered since: what happens when nobody acts has
  // happened.
  if (canMoveOn && clockBefore >= steps) {
    status = "left";
    outcomeText = `The pressure ran out: ${situation.pressure.at(-1)}`;
  }

  const passive =
    context.recentUserLengths.length >= PASSIVE_TURNS &&
    context.recentUserLengths.slice(-PASSIVE_TURNS).every((length) => length < PASSIVE_USER_CHARS);
  // Lingering past the limit without the player enjoying it here: the moment passes and the story moves on.
  if (canMoveOn && status === "ongoing" && from.replies + 1 >= LINGER_LIMIT[state.request.length]) {
    status = "left";
    outcomeText = "The moment passed before it was settled.";
  }

  let pacing: CampaignPacing = tick.pacing;
  // An ending closes a situation the player settled; a line that only sounds like one mid-scene is not an ending.
  let endingId = inPlay && status !== "ongoing" && tick.endingId && endingIds.has(tick.endingId) ? tick.endingId : null;
  if (pacing === "land" && !endingId) pacing = "hold";
  let situationId = situation.id;
  let begun = from.begun || onPage !== null;
  let replies = begun && !inPlay ? 1 : from.replies + 1;
  const outcomes = [...from.outcomes];

  if (status !== "ongoing") {
    const exit = situation.exits.find((candidate) => candidate.id === tick.exitId) ?? null;
    outcomes.push({
      situationId: situation.id,
      text: outcomeText || (exit ? exit.text : "Left behind."),
    });
    const played = new Set(outcomes.map((outcome) => outcome.situationId));
    const named =
      exit?.leadsTo && situationById(state, exit.leadsTo) && !played.has(exit.leadsTo) ? exit.leadsTo : null;
    const moved = onPage && !played.has(onPage.id) ? onPage.id : null;
    const next = moved ?? named ?? nextSituationId(state, situation, played);
    if (next) {
      situationId = next;
      begun = moved !== null;
      clock = 0;
      replies = 0;
      if (pacing !== "land") pacing = begun ? "hold" : "turn";
    } else {
      // Nothing left to play: land an ending.
      pacing = "land";
      endingId ??= state.plan.endings[0]?.id ?? null;
    }
  } else if (!begun) {
    // Still in the moment before it: leave the player there while they enjoy it, else carry them in.
    const waitedLong = replies % LINGER_LIMIT[state.request.length] === 0;
    pacing = pacing === "hold" && !waitedLong ? "hold" : "turn";
  } else {
    // "Turn" means moving on, which only a resolved situation does.
    if (pacing === "turn") pacing = "press";
    // One beat of pressure at a time while the player is enjoying it: the reply after one is theirs.
    const due = replies >= PATIENCE[state.request.length] || passive;
    if (pacing === "hold" && due && from.pacing !== "press") pacing = "press";
    // Every step has landed: nothing left to bring in, the player answers it.
    if (pacing === "press" && clock >= steps) pacing = "hold";
  }

  // What the player threw away doesn't come straight back: the situation's patience starts over, and nothing is pushed
  // until a replan has taken a thread they turned down out of the plan.
  const swipedAway = addThreads(from.swipedAway, tick.swipedAway, MAX_SWIPED_AWAY);
  const notInterested = addThreads(from.notInterested, tick.notInterested, MAX_NOT_INTERESTED);
  if (begun && status === "ongoing" && tick.swipedAway.length > 0) replies = 0;
  if (pacing === "press" && (tick.swipedAway.length > 0 || tick.notInterested.length > 0)) pacing = "hold";

  if (endingId) pacing = "land";

  const next: CampaignProgress = {
    key: context.key,
    situationId,
    begun,
    clock,
    replies,
    outcomes,
    facts,
    debts,
    revealedClueIds: revealed,
    stances,
    ladder,
    pacing,
    swipedAway,
    notInterested,
    endingId,
    turn: from.turn + 1,
  };
  return next;
}

/**
 * Stores a new snapshot after `from`: later snapshots (from replies that were replaced) are dropped, `start` is
 * always kept, and only the newest few are kept besides it.
 */
export function withProgress(
  state: RoleplayCampaignState,
  from: CampaignProgress,
  next: CampaignProgress,
  now: string,
): RoleplayCampaignState {
  const fromIndex = state.progress.indexOf(from);
  const kept = state.progress.slice(1, fromIndex >= 0 ? fromIndex + 1 : state.progress.length);
  const progress = [state.progress[0]!, ...[...kept, next].slice(-KEPT_SNAPSHOTS)];
  // A ending landed in the reply after `land` was asked for: the campaign is over.
  const ended = from.pacing === "land" && from.endingId !== null;
  return { ...state, progress, status: ended ? "ended" : state.status, updatedAt: now };
}

/**
 * The campaign switched off (the chat plays on as an ordinary roleplay, nothing deleted) or back on. An ended campaign
 * stays ended.
 */
export function campaignWithStatus(
  state: RoleplayCampaignState,
  status: "playing" | "off",
  now: string,
): RoleplayCampaignState {
  if (state.status === "ended") return state;
  return { ...state, status, updatedAt: now };
}

/**
 * Whether this snapshot asks for a replan and enough replies have passed since the last one. A thread the player
 * doesn't want is taken out of the plan without waiting.
 */
export function replanDue(state: RoleplayCampaignState, progress: CampaignProgress, asked: boolean): boolean {
  if (state.status !== "playing" || progress.endingId) return false;
  if (unplannedUnwanted(state, progress).length > 0) return true;
  if (!asked) return false;
  return progress.turn - state.lastReplanTurn >= REPLAN_GAP;
}

/** The situations a replan may not touch: everything already resolved, and the one in play once it has begun. */
export function playedSituationIds(progress: CampaignProgress): Set<string> {
  return new Set([
    ...progress.outcomes.map((outcome) => outcome.situationId),
    ...(progress.begun ? [progress.situationId] : []),
  ]);
}

/** After a replan, a story still waiting for a situation to begin waits for the first one of the new plan. */
export function progressAfterReplan(
  state: RoleplayCampaignState,
  latest: CampaignProgress,
  plan: RoleplayCampaignState["plan"],
): CampaignProgress[] {
  if (latest.begun) return state.progress;
  const played = playedSituationIds(latest);
  const first = plan.situations.find((situation) => !played.has(situation.id));
  if (!first) return state.progress;
  return state.progress.map((snapshot) =>
    snapshot === latest ? { ...snapshot, situationId: first.id, clock: 0, replies: 0 } : snapshot,
  );
}
