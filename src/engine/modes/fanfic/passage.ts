// ──────────────────────────────────────────────
// Fanfic passage rewrites: change one stretch of a chapter, leave the rest as written
// ──────────────────────────────────────────────
import type { LlmGateway, LlmMessage } from "../../capabilities/llm";
import type { StorageGateway } from "../../capabilities/storage";
import type { FanficModelRecord, FanficState } from "../../contracts/types/fanfic";
import { effectiveMaxContext } from "../../generation/context-window";
import { loadCharacters, loadPersona } from "../../generation/prompt-assembly";
import { isRecord, parseRecord, readString, type JsonRecord } from "../../generation/runtime-records";
import {
  assertNoFanficUnfinishedChapter,
  fanficCanonLine,
  fanficChapterLayout,
  fanficChaptersBefore,
  fanficExtraPlace,
  type FanficChapterRef,
} from "./chapter-refs";
import { locateFanficPassage } from "./continuity";
import {
  fanficChapterTextKey,
  fanficLedgerBefore,
  fanficLedgerStatus,
  readFanficLedger,
  renderFanficLedgerState,
} from "./ledger";
import { loadConnectionRow } from "../../generation/helper-connection";
import { cleanFanficReply, fanficCallBudget, fanficMessageChars, FanficWindowTooSmallError } from "./llm-json";
import { untilAborted } from "../../shared/until-aborted";
import {
  buildFanficChapterGuide,
  buildFanficExtraGuide,
  buildFanficSystemSegments,
  FANFIC_PROSE_RULES,
  fanficContentRules,
  fanficInvolvesPersona,
  fanficUserReplacement,
  renderFanficCastCards,
  renderFanficRequestForPrompt,
  renderFanficVoiceSheets,
  stripFanficChapterHeading,
} from "./prompts";
import {
  completeWithFanficPhraseBans,
  FANFIC_DEFAULT_BANNED_PHRASES,
  fanficConnectionSupportsPhraseBans,
  repairFanficBannedPhrases,
} from "./phrase-bans";
import { buildFanficRepetitionGuide, detectFanficRepetition, fanficRepetitionNames } from "./repetition";
import { fanficTitle, readFanficState } from "./request";
import { fanficModelRecord, fanficRewrittenVersion } from "./versions";
import { userFacingError } from "../../shared/user-facing-error";

/** The chapter around the passage, sent whole when it fits: the rewrite must keep every fact it sets up. */
const BEFORE_CHARS = 30_000;
const AFTER_CHARS = 12_000;
const MAX_PASSAGE_CHARS = 16_000;
const REWRITE_MAX_TOKENS = 8000;

export interface FanficPassageSpan {
  start: number;
  end: number;
}

export function buildFanficPassageRewriteMessages(args: {
  state: FanficState;
  /** "3", or "3.5" for an extra. */
  chapterLabel: string;
  /** Where things stand going into this chapter, from the story ledger. */
  ledgerState: string;
  /** The story's facts as of the end of this chapter as first written, and what later chapters do with them. */
  ledgerAfter?: string;
  /** What the fic already overuses (pet names, details, phrases), from the repetition detector. */
  overused?: string;
  before: string;
  passage: string;
  after: string;
  instruction: string;
}): LlmMessage[] {
  const { request } = args.state;
  const system = [
    `You revise one passage of chapter ${args.chapterLabel} of a requested ${request.fandom ? `${request.fandom} ` : ""}fanfic. The rest of the chapter stays exactly as written, so the new passage has to join the text before and after it without a seam: same point of view, tense, names, and what each character knows at that moment.`,
    ...FANFIC_PROSE_RULES,
    `## Content rules\n${fanficContentRules(request)}`,
    `## The request\n${renderFanficRequestForPrompt(request)}`,
    renderFanficVoiceSheets(args.state.voices),
    args.ledgerState.trim()
      ? `## Where things stand going into chapter ${args.chapterLabel}\n${args.ledgerState.trim()}`
      : "",
    args.ledgerAfter?.trim()
      ? `## Facts that must still hold\nAs of the end of this chapter, and what the chapters after it build on. The rewrite can't contradict these.\n${args.ledgerAfter.trim()}`
      : "",
    args.overused?.trim() ?? "",
    "## Keep the story straight\nKeep every fact the rest of the chapter and the story set up: injuries and bandages, clothing, objects, who knows what, what is scheduled or cancelled, the time of day. A new complication must fit those facts and not start anything later chapters would contradict or have to follow up: let it play out inside the passage, or keep it small enough that the story as written still works.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const user = [
    args.before.trim() ? `## The chapter before the passage\n…${args.before}` : "## The passage opens the chapter.",
    `## The passage to rewrite\n${args.passage}`,
    args.after.trim() ? `## The chapter after the passage\n${args.after}…` : "## The passage ends the chapter.",
    `## What to change\n${args.instruction.trim()}`,
    "Rewrite only the passage. Keep what it has to do for the story unless the change says otherwise, keep about the same length unless the change needs more or less room, and make its first and last lines meet the text around it. Output only the new passage: no heading, no notes, no quotation marks around it.",
  ].join("\n\n");
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** The model's passage without the wrappers models sometimes add (code fences, a heading, surrounding quotes). */
export function cleanFanficPassageReply(raw: string): string {
  let text = cleanFanficReply(raw).trim();
  const fenced = text.match(/^```[a-z]*\n([\s\S]*?)\n```$/i);
  if (fenced?.[1]) text = fenced[1].trim();
  text = text.replace(/^#{1,6}\s*(?:the )?(?:new |rewritten )?passage[^\n]*\n+/i, "");
  if (/^"""[\s\S]*"""$/.test(text)) text = text.slice(3, -3).trim();
  return text;
}

export interface FanficChapterForEdit {
  state: FanficState;
  chapter: FanficChapterRef;
  /** The instruction the chapter was written from, for passes that rerun its prompt. */
  chapterGuide: string;
  /** The message's raw content (heading kept, if it has one); spans index into this. */
  raw: string;
  /** Where the stripped chapter text starts inside `raw`. */
  offset: number;
  ledgerState: string;
  ledgerAfter: string;
  overused: string;
  /** The fic's banned phrases when the connection can keep them out while writing (a local model); else empty. */
  phraseBans: string[];
  connectionId: string;
  /** The record of the connection rewrites run on, for the version they save. */
  rewriter: FanficModelRecord;
  /** The chapter message as loaded; its version on screen is the one an edit changes. */
  source: JsonRecord;
  window: number;
}

/** The phrases a fic bans: its own list, or the defaults until the requester edits it. */
export function fanficBannedPhrases(state: FanficState): string[] {
  return state.bannedPhrases ?? [...FANFIC_DEFAULT_BANNED_PHRASES];
}

/** Loads a chapter for editing and checks it is still the text the caller looked at. */
export async function loadFanficChapterForEdit(
  storage: StorageGateway,
  input: { chatId: string; messageId: string; textKey: string; connectionId?: string | null },
): Promise<FanficChapterForEdit> {
  const chat = await storage.get("chats", input.chatId);
  if (!isRecord(chat)) throw new Error("Chat was not found.");
  if (readString(chat.mode) !== "fanfic") throw new Error("Passage edits are only for fanfic chats.");
  const state = readFanficState(parseRecord(chat.metadata));
  if (!state) throw userFacingError("Fill in the fanfic request first.");
  const connectionId = readString(input.connectionId).trim() || readString(chat.connectionId).trim();
  if (!connectionId || connectionId === "random") throw userFacingError("Pick a connection for this fic first.");
  const connection = await loadConnectionRow(storage, connectionId);
  if (!isRecord(connection))
    throw userFacingError("That connection no longer exists. Pick another connection for this fic.");
  const messages = (await storage.listChatMessages<JsonRecord>(input.chatId)).filter(isRecord);
  // Every edit loaded here ends in a new version.
  assertNoFanficUnfinishedChapter(messages);
  const message = messages.find((entry) => readString(entry.id) === input.messageId);
  const layout = fanficChapterLayout(messages);
  const chapter = layout.chapters.find((entry) => entry.messageId === input.messageId);
  if (!message || !chapter || layout.orphans.includes(chapter)) {
    throw userFacingError("That chapter is no longer in this fic.");
  }
  if (fanficChapterTextKey(chapter.content) !== input.textKey) {
    throw userFacingError("The chapter changed since then. Look at it again before rewriting.");
  }
  const raw = readString(message.content);
  // The ledger runs over the canon line: a side story gets the facts going into it, and no entries of its own.
  const ledger = readFanficLedger(chat.metadata);
  const line = fanficCanonLine(layout);
  const chaptersBefore = fanficChaptersBefore(messages, layout, chapter);
  // After a side story of its own chain, the state is the one going into that chain.
  const known = fanficLedgerBefore(ledger, line, chaptersBefore);
  const before = known.entries.length === known.onLine ? known.entries.at(-1)?.entry : undefined;
  const at = line.indexOf(chapter);
  const fresh = at < 0 ? [] : fanficLedgerStatus(ledger, line).fresh;
  const current = fresh[at];
  const later = fresh.slice(at + 1).map((entry, index) => `Chapter ${line[at + 1 + index]!.label}: ${entry.summary}`);
  const ownChain = chapter.extra ? chapter.mainNumber : null;
  return {
    state,
    chapter,
    chapterGuide: chapter.extra
      ? buildFanficExtraGuide(state, fanficExtraPlace(layout, chapter.mainNumber, chapter.extra.index))
      : buildFanficChapterGuide(state, chapter.mainNumber),
    raw,
    offset: raw.length - stripFanficChapterHeading(raw).length,
    ledgerState: before ? renderFanficLedgerState(before) : "",
    ledgerAfter: [
      current ? renderFanficLedgerState(current) : "",
      later.length ? `What happens next:\n${later.join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    overused: buildFanficRepetitionGuide(
      detectFanficRepetition(
        // What the chapter's own write sees: the canon line and, for an extra, its own chain.
        layout.chapters
          .filter((entry) => !layout.orphans.includes(entry))
          .filter((entry) => !entry.extra || entry.extra.canon || entry.mainNumber === ownChain)
          .map((entry) => entry.content),
        { names: fanficRepetitionNames(state.request) },
      ),
    ),
    phraseBans: fanficConnectionSupportsPhraseBans(connection) ? fanficBannedPhrases(state) : [],
    connectionId,
    rewriter: fanficModelRecord(connection),
    source: message,
    window: effectiveMaxContext(connection, {}),
  };
}

/**
 * One rewritten passage: the chapter text around it goes along for flow, and only the passage comes back. Spans index
 * into the chapter text without its heading (`chapter.content`).
 */
export async function rewriteFanficPassageText(
  llm: LlmGateway,
  target: FanficChapterForEdit,
  text: string,
  span: FanficPassageSpan,
  instruction: string,
  signal?: AbortSignal,
): Promise<string> {
  const passage = text.slice(span.start, span.end);
  if (!passage.trim()) throw userFacingError("Pick some text to rewrite.");
  if (passage.length > MAX_PASSAGE_CHARS)
    throw userFacingError("That passage is too long to rewrite in one go. Pick less.");
  if (!instruction.trim()) throw userFacingError("Say what should change.");
  const build = (before: number, after: number) =>
    buildFanficPassageRewriteMessages({
      state: target.state,
      chapterLabel: target.chapter.label,
      ledgerState: target.ledgerState,
      ledgerAfter: target.ledgerAfter,
      overused: target.overused,
      before: text.slice(Math.max(0, span.start - before), span.start),
      passage,
      after: text.slice(span.end, span.end + after),
      instruction,
    });
  const budget = fanficCallBudget(target.window, {
    maxReplyTokens: Math.min(REWRITE_MAX_TOKENS, Math.ceil(passage.length / 2) + 1500),
    fixedChars: fanficMessageChars(build(0, 0)),
    defaultChars: BEFORE_CHARS + AFTER_CHARS,
    what: "rewriting this passage",
  });
  // As much of the chapter around the passage as the window allows, most of it from before.
  const room = Math.min(budget.proseChars, BEFORE_CHARS + AFTER_CHARS);
  const messages = build(Math.min(BEFORE_CHARS, Math.round(room * 0.7)), Math.min(AFTER_CHARS, Math.round(room * 0.3)));
  // The reply has to hold the passage at its length or a bit more.
  if (target.window > 0 && budget.replyTokens * 3 < passage.length) {
    throw new FanficWindowTooSmallError("rewriting a passage this long");
  }
  // On a local model the fic's banned phrases are kept out while it writes (backtrack and resample).
  const raw = target.phraseBans.length
    ? (
        await completeWithFanficPhraseBans(
          llm,
          { connectionId: target.connectionId, messages, maxTokens: budget.replyTokens, temperature: 0.9 },
          target.phraseBans,
          { signal },
        )
      ).text
    : // Settles on Stop even when the gateway can't cancel a request already sent.
      await untilAborted(
        llm.complete(
          {
            connectionId: target.connectionId,
            messages,
            parameters: { maxTokens: budget.replyTokens, temperature: 0.9 },
          },
          signal,
        ),
        signal,
      );
  const rewritten = cleanFanficPassageReply(raw);
  if (!rewritten) throw userFacingError("The rewrite came back empty. Try again.");
  return rewritten;
}

/**
 * Splices replacements into the chapter text (spans must not overlap) and saves it as a new version, credited to the
 * edited version's models and then the model that wrote the replacements.
 */
export async function saveFanficPassageEdits(
  storage: StorageGateway,
  input: {
    chatId: string;
    target: FanficChapterForEdit;
    edits: Array<FanficPassageSpan & { text: string }>;
    /** What the change was asked to do ("" when nobody asked in words), and the model that wrote it. */
    rewrite: { notes: string; rewriter: FanficModelRecord };
  },
): Promise<{ textKey: string }> {
  const { target } = input;
  const ordered = [...input.edits].sort((a, b) => b.start - a.start);
  let text = target.chapter.content;
  let floor = Infinity;
  for (const edit of ordered) {
    if (edit.end > floor || edit.start < 0 || edit.end > target.chapter.content.length || edit.start >= edit.end) {
      throw userFacingError("Those passages overlap or fall outside the chapter. Select them again.");
    }
    text = `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.end)}`;
    floor = edit.start;
  }
  const content = `${target.raw.slice(0, target.offset)}${text}`;
  const fanficVersion = fanficRewrittenVersion(target.source, input.rewrite.rewriter, input.rewrite.notes);
  await storage.addChatMessageSwipe(input.chatId, target.chapter.messageId, content, {
    activate: true,
    extra: { fanficVersion },
  });
  return { textKey: fanficChapterTextKey(stripFanficChapterHeading(content)) };
}

// ── Paragraph edits: a passage the requester selected ──

/** Where the requester's selection sits in the chapter; it has to be found exactly once (whole words). */
export function locateFanficSelection(text: string, selected: string): FanficPassageSpan {
  const trimmed = selected.trim();
  if (trimmed.split(/\s+/).length < 3) throw userFacingError("Select at least a few words to rewrite.");
  const span = locateFanficPassage(text, trimmed);
  if (!span) {
    throw userFacingError(
      "That passage couldn't be pinned down in the chapter (it may appear twice). Select a little more.",
    );
  }
  return withSelectedPunctuation(text, trimmed, span);
}

const QUOTE_FOLD: Record<string, string> = { "“": '"', "”": '"', "‘": "'", "’": "'" };
const fold = (char: string | undefined) => (char === undefined ? "" : (QUOTE_FOLD[char] ?? char));

/**
 * Word matching leaves out the punctuation at either end of a selection (a closing period, an opening quote mark);
 * take it back in where the chapter has it, so a rewrite doesn't leave a stray mark behind.
 */
function withSelectedPunctuation(text: string, selected: string, span: FanficPassageSpan): FanficPassageSpan {
  const lead = selected.match(/^[^\p{L}\p{N}]+/u)?.[0] ?? "";
  const trail = selected.match(/[^\p{L}\p{N}]+$/u)?.[0] ?? "";
  let { start, end } = span;
  for (let index = lead.length - 1; index >= 0 && start > 0; index -= 1) {
    if (/\s/.test(lead[index]!) || fold(text[start - 1]) !== fold(lead[index])) break;
    start -= 1;
  }
  for (const char of trail) {
    if (/\s/.test(char) || fold(text[end]) !== fold(char)) break;
    end += 1;
  }
  return { start, end };
}

/** Earlier tries go along so another try comes out different. */
function withEarlierTries(instruction: string, tries: readonly string[]): string {
  const earlier = tries.filter((entry) => entry.trim()).slice(-3);
  if (earlier.length === 0) return instruction;
  return `${instruction.trim()}\n\nEarlier tries the requester passed on (write something different from these):\n${earlier
    .map((entry, index) => `${index + 1}. """${entry.trim()}"""`)
    .join("\n")}`;
}

export interface FanficPassageSuggestion extends FanficPassageSpan {
  /** The passage as it reads in the chapter now. */
  original: string;
  text: string;
  /** The requester's note this version followed, and the model that wrote it; the saved version credits them. */
  instruction: string;
  rewriter: FanficModelRecord;
}

/**
 * A rewrite of the passage the requester selected, following their note. Nothing is saved: the requester can ask for
 * more versions and pick one (applyFanficPassageRewrite).
 */
export async function suggestFanficPassageRewrite(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: {
    chatId: string;
    messageId: string;
    /** The chapter text the selection was made in. */
    textKey: string;
    selected: string;
    instruction: string;
    /** Versions already offered for this passage. */
    earlierTries?: string[];
    connectionId?: string | null;
  },
  options: { signal?: AbortSignal } = {},
): Promise<FanficPassageSuggestion> {
  const target = await loadFanficChapterForEdit(deps.storage, input);
  const text = target.chapter.content;
  const span = locateFanficSelection(text, input.selected);
  const rewritten = await rewriteFanficPassageText(
    deps.llm,
    target,
    text,
    span,
    withEarlierTries(input.instruction, input.earlierTries ?? []),
    options.signal,
  );
  return {
    ...span,
    original: text.slice(span.start, span.end),
    text: rewritten,
    instruction: input.instruction,
    rewriter: target.rewriter,
  };
}

/** Puts the chosen version in place and saves the chapter as a new version (the current one stays one tap back). */
export async function applyFanficPassageRewrite(
  storage: StorageGateway,
  input: { chatId: string; messageId: string; textKey: string; suggestion: FanficPassageSuggestion },
): Promise<{ textKey: string }> {
  const target = await loadFanficChapterForEdit(storage, input);
  const { start, end, original, text, instruction, rewriter } = input.suggestion;
  if (target.chapter.content.slice(start, end) !== original) {
    throw userFacingError("The chapter changed since this version was written. Select the passage again.");
  }
  return saveFanficPassageEdits(storage, {
    chatId: input.chatId,
    target,
    edits: [{ start, end, text }],
    rewrite: { notes: instruction, rewriter },
  });
}

// ── Phrase bans on a finished chapter (local models) ──

/**
 * Takes the fic's banned phrases out of a chapter on a local model: each one is backed up to, resampled with its
 * opening banned, and only that sentence changes. Runs on the chapter's own prompt (author rules, request, outline,
 * voice sheets) and saves a new version when anything changed.
 */
async function removeFanficBannedPhrases(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: { chatId: string; messageId: string; textKey: string; connectionId?: string | null },
  options: { signal?: AbortSignal } = {},
): Promise<{ repaired: number; remaining: number; textKey: string }> {
  const target = await loadFanficChapterForEdit(deps.storage, input);
  if (target.phraseBans.length === 0) {
    throw userFacingError(
      "Phrase bans work on a local model connection (the built-in local model or a llama.cpp server).",
    );
  }
  const chat = await deps.storage.get("chats", input.chatId);
  const [characters, persona] = isRecord(chat)
    ? await Promise.all([loadCharacters(deps.storage, chat), loadPersona(deps.storage, chat)])
    : [[], null];
  const fanficPersona = fanficInvolvesPersona(target.state.request, {
    explicitPersonaId: isRecord(chat) ? readString(chat.personaId).trim() || null : null,
    personaName: persona?.name ?? null,
  })
    ? persona
    : null;
  const castCards = renderFanficCastCards(
    characters,
    target.state.voices,
    fanficUserReplacement(target.state.request, fanficPersona),
  );
  const system = buildFanficSystemSegments({
    title: fanficTitle(isRecord(chat) ? chat : {}),
    state: target.state,
    castCards,
    worldInfo: "",
    persona: fanficPersona,
  })
    .map((segment) => segment.content)
    .join("\n\n");
  const messages: LlmMessage[] = [
    {
      role: "system",
      content: target.ledgerState
        ? `${system}\n\n## Where things stand going into this chapter\n${target.ledgerState}`
        : system,
    },
    { role: "user", content: target.chapterGuide },
  ];
  const result = await repairFanficBannedPhrases(
    deps.llm,
    { connectionId: target.connectionId, messages, maxTokens: 4096, temperature: 0.9 },
    target.chapter.content,
    target.phraseBans,
    { signal: options.signal },
  );
  if (result.repaired === 0) return { repaired: 0, remaining: result.remaining.length, textKey: input.textKey };
  const { textKey } = await saveFanficPassageEdits(deps.storage, {
    chatId: input.chatId,
    target,
    edits: [{ start: 0, end: target.chapter.content.length, text: result.text }],
    rewrite: { notes: "", rewriter: target.rewriter },
  });
  return { repaired: result.repaired, remaining: result.remaining.length, textKey };
}

/** Phrase bans on a chapter by message id (default: the last chapter), reading its current text first. */
export async function removeFanficBannedPhrasesFrom(
  deps: { storage: StorageGateway; llm: LlmGateway },
  input: { chatId: string; messageId?: string | null; connectionId?: string | null },
  options: { signal?: AbortSignal } = {},
): Promise<{ chapter: string; repaired: number; remaining: number }> {
  const layout = fanficChapterLayout((await deps.storage.listChatMessages<JsonRecord>(input.chatId)).filter(isRecord));
  const chapter = input.messageId
    ? layout.chapters.find((entry) => entry.messageId === input.messageId && !layout.orphans.includes(entry))
    : layout.mains.at(-1);
  if (!chapter) throw userFacingError("That chapter is no longer in this fic.");
  const result = await removeFanficBannedPhrases(
    deps,
    {
      chatId: input.chatId,
      messageId: chapter.messageId,
      textKey: fanficChapterTextKey(chapter.content),
      connectionId: input.connectionId,
    },
    options,
  );
  return { chapter: chapter.label, repaired: result.repaired, remaining: result.remaining };
}
