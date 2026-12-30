import type {
  ActivationCondition,
  LorebookActivationTrace,
  LorebookActivationTraceEntry,
  LorebookActivationTraceReason,
  LorebookEntry,
  LorebookEntryTimingState,
  LorebookFilterMode,
  LorebookMatchingSource,
} from "../../contracts/types/lorebook";
import {
  prepareKeywordMatcher,
  testPreparedPrimaryKeysAsync,
  testPreparedSecondaryKeysAsync,
  type PreparedKeywordMatcher,
} from "../../shared/regex/lorebook-keyword-matching";
import { vmRegexExecutor } from "./regex-timeout";

export interface ScanMessage {
  role: string;
  content: string;
}

export interface ActivatedEntry {
  entry: LorebookEntry;
  rawContent?: string;
  matchedKeys: string[];
  matchedLatestUserMessage?: boolean;
  injectionOrder: number;
  sticky?: boolean;
}

export type EntryTimingState = LorebookEntryTimingState;

export interface LorebookActivationTraceResult {
  activatedEntries: ActivatedEntry[];
  trace: LorebookActivationTrace;
}

export interface TrackerStateForScanning {
  date?: string | null;
  time?: string | null;
  location?: string | null;
  weather?: string | null;
  temperature?: string | number | null;
  [key: string]: unknown;
}

export interface ScanOptions {
  scanDepth?: number;
  gameState?: TrackerStateForScanning | null;
  timingStates?: Map<string, EntryTimingState>;
  currentMessageIndex?: number;
  ignoreTiming?: boolean;
  chatEmbedding?: number[] | null;
  semanticThreshold?: number;
  activeCharacterIds?: string[];
  activeCharacterTags?: string[];
  generationTriggers?: string[];
  additionalMatchingSourceText?: Partial<Record<LorebookMatchingSource, string>>;
  random?: () => number;
  recursionPass?: number;
  recursionText?: string;
  takenGroups?: ReadonlySet<string>;
}

const DEFAULT_SEMANTIC_THRESHOLD = 0.3;

interface CachedEntryMatchers {
  primarySignature: string;
  primaryMatcher: PreparedKeywordMatcher;
  secondarySignature: string;
  secondaryMatcher: PreparedKeywordMatcher;
}

const entryMatcherCache = new WeakMap<LorebookEntry, CachedEntryMatchers>();

function matcherSignature(keys: readonly string[], entry: LorebookEntry): string {
  return `${entry.useRegex ? 1 : 0}:${entry.matchWholeWords ? 1 : 0}:${entry.caseSensitive ? 1 : 0}\u0000${keys.join("\u001f")}`;
}

function getEntryMatchers(entry: LorebookEntry): {
  primaryMatcher: PreparedKeywordMatcher;
  secondaryMatcher: PreparedKeywordMatcher;
} {
  const primaryKeys = Array.isArray(entry.keys) ? entry.keys : [];
  const secondaryKeys = Array.isArray(entry.secondaryKeys) ? entry.secondaryKeys : [];
  const primarySignature = matcherSignature(primaryKeys, entry);
  const secondarySignature = matcherSignature(secondaryKeys, entry);

  const cached = entryMatcherCache.get(entry);
  if (cached && cached.primarySignature === primarySignature && cached.secondarySignature === secondarySignature) {
    return {
      primaryMatcher: cached.primaryMatcher,
      secondaryMatcher: cached.secondaryMatcher,
    };
  }

  const options = {
    useRegex: Boolean(entry.useRegex),
    matchWholeWords: Boolean(entry.matchWholeWords),
    caseSensitive: Boolean(entry.caseSensitive),
  };
  const primaryMatcher =
    cached && cached.primarySignature === primarySignature
      ? cached.primaryMatcher
      : prepareKeywordMatcher(primaryKeys, options);
  const secondaryMatcher =
    cached && cached.secondarySignature === secondarySignature
      ? cached.secondaryMatcher
      : prepareKeywordMatcher(secondaryKeys, options);

  entryMatcherCache.set(entry, {
    primarySignature,
    primaryMatcher,
    secondarySignature,
    secondaryMatcher,
  });

  return { primaryMatcher, secondaryMatcher };
}

export function entryInclusionGroups(entry: Pick<LorebookEntry, "group">): string[] {
  const raw = typeof entry.group === "string" ? entry.group : "";
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  const groups: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    groups.push(trimmed);
  }
  return groups;
}

export function hintForTraceReason(reason: LorebookActivationTraceReason): string {
  switch (reason) {
    case "keyword_match":
      return "Activated by keyword match.";
    case "constant":
      return "Always included as a constant entry.";
    case "sticky":
      return "Kept active by sticky duration.";
    case "semantic_match":
      return "Activated by semantic similarity.";
    case "primary_key_miss":
      return "Edit this entry's keys or increase scan depth.";
    case "secondary_key_miss":
      return "Secondary selective filter did not match.";
    case "disabled":
      return "Enable this entry to allow activation.";
    case "scope_filter":
      return "Blocked by character, tag, or generation trigger filter.";
    case "condition_miss":
      return "Activation conditions did not match the current state.";
    case "schedule_miss":
      return "Outside this entry's active time, date, or location schedule.";
    case "timing_blocked":
      return "Waiting on delay or cooldown before activating again.";
    case "probability_failed":
      return "Matched keys but did not pass its probability roll.";
    case "group_loser":
      return "Another entry in the same inclusion group was selected.";
    case "budget_lorebook":
      return "Raise this lorebook's token budget or shorten higher-priority entries.";
    case "budget_chat":
      return "Raise the chat lorebook token budget or shorten higher-priority entries.";
    case "budget_both":
      return "Exceeds both this lorebook's token budget and the chat lorebook token budget.";
    case "folder_disabled":
      return "Re-enable this entry's folder to allow activation.";
    case "empty_content":
      return "Add content to this entry before it can be injected.";
    case "position_disabled":
      return "This entry's injection position is not included in the active prompt preset.";
    case "recursion_blocked":
      return "Prevented from triggering further recursive scans.";
    case "recursion_excluded":
      return "Excluded from activating during recursive scans.";
    case "recursion_delayed":
      return "Waits for a recursive scan pass before activating.";
    case "unscanned":
      return "Not evaluated during this scan.";
  }
}

function passesFilterList(
  mode: LorebookFilterMode | undefined,
  configured: readonly string[] | undefined,
  active: readonly string[] | undefined,
  caseInsensitive: boolean,
): boolean {
  if (!mode || mode === "any") return true;
  const normalizedConfigured = (configured ?? [])
    .map((item) => (caseInsensitive ? item.trim().toLowerCase() : item.trim()))
    .filter(Boolean);
  if (normalizedConfigured.length === 0) return true;

  const activeSet = new Set(
    (active ?? []).map((item) => (caseInsensitive ? item.trim().toLowerCase() : item.trim())).filter(Boolean),
  );
  const anyMatch = normalizedConfigured.some((item) => activeSet.has(item));

  if (mode === "include") return anyMatch;
  if (mode === "exclude") return !anyMatch;
  return true;
}

export function lorebookEntryPassesContextFilters(
  entry: Pick<
    LorebookEntry,
    | "characterFilterMode"
    | "characterFilterIds"
    | "characterTagFilterMode"
    | "characterTagFilters"
    | "generationTriggerFilterMode"
    | "generationTriggerFilters"
  >,
  context: Pick<ScanOptions, "activeCharacterIds" | "activeCharacterTags" | "generationTriggers">,
): boolean {
  if (!passesFilterList(entry.characterFilterMode, entry.characterFilterIds, context.activeCharacterIds, false)) {
    return false;
  }
  if (!passesFilterList(entry.characterTagFilterMode, entry.characterTagFilters, context.activeCharacterTags, true)) {
    return false;
  }
  if (
    !passesFilterList(
      entry.generationTriggerFilterMode,
      entry.generationTriggerFilters,
      context.generationTriggers,
      true,
    )
  ) {
    return false;
  }
  return true;
}

function readStateField(state: TrackerStateForScanning, fieldPath: string): unknown {
  if (Object.prototype.hasOwnProperty.call(state, fieldPath)) {
    return state[fieldPath];
  }
  const segments = fieldPath.split(".").filter(Boolean);
  let current: unknown = state;
  for (const segment of segments) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function parseStrictFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function evaluateCondition(condition: ActivationCondition, state: TrackerStateForScanning): boolean {
  const actual = readStateField(state, condition.field);
  const expected = condition.value ?? "";

  switch (condition.operator) {
    case "equals":
      if (actual === null || actual === undefined) return false;
      return String(actual).trim().toLowerCase() === expected.trim().toLowerCase();
    case "not_equals":
      if (actual === null || actual === undefined) return true;
      return String(actual).trim().toLowerCase() !== expected.trim().toLowerCase();
    case "contains":
      if (actual === null || actual === undefined) return false;
      return String(actual).toLowerCase().includes(expected.toLowerCase());
    case "not_contains":
      if (actual === null || actual === undefined) return true;
      return !String(actual).toLowerCase().includes(expected.toLowerCase());
    case "gt":
    case "lt": {
      const actualNum = parseStrictFiniteNumber(actual);
      const expectedNum = parseStrictFiniteNumber(expected);
      if (actualNum === null || expectedNum === null) return false;
      return condition.operator === "gt" ? actualNum > expectedNum : actualNum < expectedNum;
    }
  }
}

function passesActivationConditions(
  entry: LorebookEntry,
  gameState: TrackerStateForScanning | null | undefined,
): boolean {
  const conditions = entry.activationConditions;
  if (!Array.isArray(conditions) || conditions.length === 0) return true;
  if (!gameState) return false;
  return conditions.every((condition) => evaluateCondition(condition, gameState));
}

function matchesScheduleDimension(actual: unknown, allowed: readonly string[] | undefined): boolean {
  const targets = (allowed ?? []).map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (targets.length === 0) return true;
  if (typeof actual !== "string" && typeof actual !== "number") return false;
  const normalizedActual = String(actual).trim().toLowerCase();
  if (!normalizedActual) return false;
  return targets.some((target) => normalizedActual.includes(target));
}

function passesSchedule(entry: LorebookEntry, gameState: TrackerStateForScanning | null | undefined): boolean {
  const schedule = entry.schedule;
  if (!schedule) return true;
  const hasRules =
    (schedule.activeTimes?.length ?? 0) > 0 ||
    (schedule.activeDates?.length ?? 0) > 0 ||
    (schedule.activeLocations?.length ?? 0) > 0;
  if (!hasRules) return true;
  if (!gameState) return false;

  return (
    matchesScheduleDimension(gameState.time, schedule.activeTimes) &&
    matchesScheduleDimension(gameState.date, schedule.activeDates) &&
    matchesScheduleDimension(gameState.location, schedule.activeLocations)
  );
}

function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  if (left.length === 0 || left.length !== right.length) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (leftNorm <= 0 || rightNorm <= 0) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

function buildChatScanText(messages: readonly ScanMessage[], depth: number): string {
  const slice = depth > 0 ? messages.slice(-depth) : messages;
  return slice.map((message) => message.content).join("\n");
}

function buildAdditionalSourcesText(
  entry: LorebookEntry,
  sourceMap: Partial<Record<LorebookMatchingSource, string>> | undefined,
): string {
  if (!sourceMap || !Array.isArray(entry.additionalMatchingSources) || entry.additionalMatchingSources.length === 0) {
    return "";
  }
  const parts: string[] = [];
  for (const source of entry.additionalMatchingSources) {
    const text = sourceMap[source]?.trim();
    if (text) parts.push(text);
  }
  return parts.join("\n");
}

function buildTraceEntry(
  entry: LorebookEntry,
  status: LorebookActivationTraceEntry["status"],
  reason: LorebookActivationTraceReason,
  matchedKeys: string[] = [],
  extras: Partial<LorebookActivationTraceEntry> = {},
): LorebookActivationTraceEntry {
  return {
    entryId: entry.id,
    lorebookId: entry.lorebookId,
    name: entry.name,
    status,
    reason,
    hint: hintForTraceReason(reason),
    matchedKeys,
    tokenEstimate: Math.ceil((entry.content ?? "").length / 4),
    injection: {
      position: entry.position,
      role: entry.role,
      depth: entry.depth,
      order: entry.order,
    },
    ...extras,
  };
}

interface ScanCandidate {
  entry: LorebookEntry;
  matchedKeys: string[];
  injectionOrder: number;
  matchedLatestUserMessage: boolean;
  isSticky: boolean;
  reason: LorebookActivationTraceReason;
  traceExtras: Partial<LorebookActivationTraceEntry>;
  traceIndex: number;
}

function countNonBracketMatchedKeys(keys: readonly string[]): number {
  let count = 0;
  for (const key of keys) {
    if (key.startsWith("[") && key.endsWith("]")) continue;
    count += 1;
  }
  return count;
}

function selectGroupWinner(contenders: ScanCandidate[], random: () => number): ScanCandidate {
  let pool = contenders;

  const stickyContenders = pool.filter((candidate) => candidate.isSticky);
  if (stickyContenders.length > 0) {
    pool = stickyContenders;
  }

  if (pool.length > 1 && pool.some((candidate) => candidate.entry.useGroupScoring)) {
    let maxScore = -1;
    for (const candidate of pool) {
      const score = countNonBracketMatchedKeys(candidate.matchedKeys);
      if (score > maxScore) maxScore = score;
    }
    pool = pool.filter((candidate) => countNonBracketMatchedKeys(candidate.matchedKeys) === maxScore);
  }

  if (pool.length > 1) {
    const overrides = pool.filter((candidate) => candidate.entry.groupOverride);
    if (overrides.length > 0) {
      let maxOrder = Number.NEGATIVE_INFINITY;
      for (const candidate of overrides) {
        if (candidate.entry.order > maxOrder) maxOrder = candidate.entry.order;
      }
      pool = overrides.filter((candidate) => candidate.entry.order === maxOrder);
    }
  }

  if (pool.length === 1) {
    return pool[0]!;
  }

  const weights = pool.map((candidate) => {
    const raw = candidate.entry.groupWeight;
    return typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, raw) : 100;
  });
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

  if (totalWeight <= 0) {
    const index = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
    return pool[index]!;
  }

  let roll = random() * totalWeight;
  for (let index = 0; index < pool.length; index += 1) {
    roll -= weights[index]!;
    if (roll < 0) {
      return pool[index]!;
    }
  }

  return pool[pool.length - 1]!;
}

export function updateTimingStatesForScan(
  entries: readonly LorebookEntry[],
  activatedEntries: readonly ActivatedEntry[],
  previousStates: ReadonlyMap<string, EntryTimingState>,
  currentMessageIndex: number,
): Map<string, EntryTimingState> {
  const nextStates = new Map<string, EntryTimingState>();
  const entryIds = new Set(entries.map((entry) => entry.id));

  for (const [id, state] of previousStates) {
    if (!entryIds.has(id)) {
      nextStates.set(id, { ...state });
    }
  }

  const activatedIds = new Set(activatedEntries.map((item) => item.entry.id));

  for (const entry of entries) {
    const prev = previousStates.get(entry.id);
    const stickyConfigured = typeof entry.sticky === "number" && entry.sticky > 0 ? Math.floor(entry.sticky) : 0;
    const cooldownConfigured =
      typeof entry.cooldown === "number" && entry.cooldown > 0 ? Math.floor(entry.cooldown) : 0;
    const delayConfigured = typeof entry.delay === "number" && entry.delay > 0 ? Math.floor(entry.delay) : 0;

    if (!prev && stickyConfigured === 0 && cooldownConfigured === 0 && delayConfigured === 0) {
      continue;
    }

    if (activatedIds.has(entry.id)) {
      let stickyCount: number;
      let cooldownRemaining: number;

      if (prev && prev.stickyCount > 0) {
        stickyCount = Math.max(0, prev.stickyCount - 1);
        cooldownRemaining = stickyCount === 0 ? cooldownConfigured : 0;
      } else {
        stickyCount = stickyConfigured;
        cooldownRemaining = stickyCount === 0 ? cooldownConfigured : 0;
      }

      if (stickyCount > 0 || cooldownRemaining > 0) {
        nextStates.set(entry.id, {
          lastActivatedAt: currentMessageIndex,
          stickyCount,
          cooldownRemaining,
          delayRemaining: 0,
        });
      }
      continue;
    }

    if (prev) {
      const stickyCount = Math.max(0, prev.stickyCount - 1);
      const cooldownRemaining = Math.max(0, prev.cooldownRemaining - 1);
      const delayRemaining = Math.max(0, prev.delayRemaining - 1);
      if (stickyCount > 0 || cooldownRemaining > 0 || delayRemaining > 0) {
        nextStates.set(entry.id, {
          lastActivatedAt: prev.lastActivatedAt,
          stickyCount,
          cooldownRemaining,
          delayRemaining,
        });
      }
    }
  }

  return nextStates;
}

export async function scanForActivatedEntriesWithTrace(
  messages: readonly ScanMessage[],
  entries: readonly LorebookEntry[],
  options: ScanOptions = {},
): Promise<LorebookActivationTraceResult> {
  const isRecursivePass = (options.recursionPass ?? 0) > 0;
  const recursionText = options.recursionText ?? "";
  const globalScanDepth =
    typeof options.scanDepth === "number" && Number.isFinite(options.scanDepth) && options.scanDepth > 0
      ? Math.floor(options.scanDepth)
      : 0;
  const semanticThreshold =
    typeof options.semanticThreshold === "number" && Number.isFinite(options.semanticThreshold)
      ? options.semanticThreshold
      : DEFAULT_SEMANTIC_THRESHOLD;
  const random = options.random ?? Math.random;

  let latestUserText = "";
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") {
      latestUserText = messages[index]!.content;
      break;
    }
  }

  const chatScanTextCache = new Map<number, string>();
  const getChatScanText = (depth: number): string => {
    const cached = chatScanTextCache.get(depth);
    if (cached !== undefined) return cached;
    const text = buildChatScanText(messages, depth);
    chatScanTextCache.set(depth, text);
    return text;
  };

  const traceEntries: LorebookActivationTraceEntry[] = [];
  const candidates: ScanCandidate[] = [];

  for (const entry of entries) {
    if (!entry.enabled) {
      traceEntries.push(buildTraceEntry(entry, "skipped", "disabled"));
      continue;
    }

    if (isRecursivePass && entry.excludeRecursion) {
      traceEntries.push(buildTraceEntry(entry, "skipped", "recursion_excluded"));
      continue;
    }

    if (!isRecursivePass && entry.delayUntilRecursion) {
      traceEntries.push(buildTraceEntry(entry, "skipped", "recursion_delayed"));
      continue;
    }

    if (!lorebookEntryPassesContextFilters(entry, options)) {
      traceEntries.push(buildTraceEntry(entry, "skipped", "scope_filter"));
      continue;
    }

    if (!passesActivationConditions(entry, options.gameState)) {
      traceEntries.push(buildTraceEntry(entry, "skipped", "condition_miss"));
      continue;
    }

    if (!passesSchedule(entry, options.gameState)) {
      traceEntries.push(buildTraceEntry(entry, "skipped", "schedule_miss"));
      continue;
    }

    const timing = options.timingStates?.get(entry.id);

    if (!options.ignoreTiming && timing && timing.stickyCount > 0) {
      const traceIndex = traceEntries.length;
      const traceExtras: Partial<LorebookActivationTraceEntry> = { timing: { ...timing } };
      traceEntries.push(buildTraceEntry(entry, "included", "sticky", ["[sticky]"], traceExtras));
      candidates.push({
        entry,
        matchedKeys: ["[sticky]"],
        injectionOrder: entry.order,
        matchedLatestUserMessage: false,
        isSticky: true,
        reason: "sticky",
        traceExtras,
        traceIndex,
      });
      continue;
    }

    if (!options.ignoreTiming) {
      const delayFromIndex =
        typeof entry.delay === "number" &&
        entry.delay > 0 &&
        typeof options.currentMessageIndex === "number" &&
        options.currentMessageIndex < entry.delay
          ? Math.ceil(entry.delay - options.currentMessageIndex)
          : 0;
      const delayRemaining = Math.max(timing?.delayRemaining ?? 0, delayFromIndex);
      const cooldownRemaining = timing?.cooldownRemaining ?? 0;

      if (delayRemaining > 0 || cooldownRemaining > 0) {
        traceEntries.push(
          buildTraceEntry(entry, "skipped", "timing_blocked", [], {
            timing: {
              lastActivatedAt: timing?.lastActivatedAt ?? null,
              stickyCount: timing?.stickyCount ?? 0,
              cooldownRemaining,
              delayRemaining,
            },
          }),
        );
        continue;
      }
    }

    if (entry.constant) {
      const traceIndex = traceEntries.length;
      traceEntries.push(buildTraceEntry(entry, "included", "constant", ["[constant]"]));
      candidates.push({
        entry,
        matchedKeys: ["[constant]"],
        injectionOrder: entry.order,
        matchedLatestUserMessage: false,
        isSticky: false,
        reason: "constant",
        traceExtras: {},
        traceIndex,
      });
      continue;
    }

    const effectiveDepth =
      entry.scanDepth === 0
        ? 0
        : typeof entry.scanDepth === "number" && Number.isFinite(entry.scanDepth) && entry.scanDepth > 0
          ? Math.floor(entry.scanDepth)
          : globalScanDepth;

    let scanText: string;
    if (isRecursivePass) {
      if (entry.delayUntilRecursion) {
        const parts = [
          getChatScanText(effectiveDepth),
          buildAdditionalSourcesText(entry, options.additionalMatchingSourceText),
          recursionText,
        ].filter(Boolean);
        scanText = parts.join("\n");
      } else {
        scanText = recursionText;
      }
    } else {
      const additional = buildAdditionalSourcesText(entry, options.additionalMatchingSourceText);
      const chatText = getChatScanText(effectiveDepth);
      scanText = additional ? `${chatText}\n${additional}` : chatText;
    }

    const { primaryMatcher, secondaryMatcher } = getEntryMatchers(entry);
    const primaryResult = await testPreparedPrimaryKeysAsync(primaryMatcher, scanText, {
      regexExecutor: vmRegexExecutor,
    });

    let matchedKeys = primaryResult.matchedKeys;
    let matchReason: LorebookActivationTraceReason = "keyword_match";
    let matchedLatestUserMessage = false;
    const traceExtras: Partial<LorebookActivationTraceEntry> = {};

    if (primaryResult.matched) {
      if (latestUserText && (!isRecursivePass || entry.delayUntilRecursion)) {
        const latestResult = await testPreparedPrimaryKeysAsync(primaryMatcher, latestUserText, {
          regexExecutor: vmRegexExecutor,
        });
        matchedLatestUserMessage = latestResult.matched;
      }
    } else {
      let semanticMatched = false;
      if (
        !isRecursivePass &&
        !entry.excludeFromVectorization &&
        Array.isArray(options.chatEmbedding) &&
        options.chatEmbedding.length > 0 &&
        Array.isArray(entry.embedding) &&
        entry.embedding.length > 0
      ) {
        const score = cosineSimilarity(options.chatEmbedding, entry.embedding);
        if (score >= semanticThreshold) {
          semanticMatched = true;
          matchReason = "semantic_match";
          matchedKeys = [`[semantic:${score.toFixed(3)}]`];
          traceExtras.semanticScore = score;
        }
      }

      if (!semanticMatched) {
        traceEntries.push(buildTraceEntry(entry, "skipped", "primary_key_miss"));
        continue;
      }
    }

    if (
      primaryResult.matched &&
      entry.selective &&
      Array.isArray(entry.secondaryKeys) &&
      entry.secondaryKeys.length > 0
    ) {
      const secondaryPassed = await testPreparedSecondaryKeysAsync(
        secondaryMatcher,
        scanText,
        entry.selectiveLogic ?? "and",
        { regexExecutor: vmRegexExecutor },
      );
      if (!secondaryPassed) {
        traceEntries.push(buildTraceEntry(entry, "skipped", "secondary_key_miss", matchedKeys, traceExtras));
        continue;
      }
    }

    const configuredProb = entry.probability;
    if (
      configuredProb !== null &&
      configuredProb !== undefined &&
      Number.isFinite(configuredProb) &&
      configuredProb < 100
    ) {
      const clamped = Math.max(0, Math.min(100, configuredProb));
      const roll = random() * 100;
      const passed = roll < clamped;
      traceExtras.probability = {
        configured: clamped,
        roll,
        passed,
      };
      if (!passed) {
        traceEntries.push(buildTraceEntry(entry, "skipped", "probability_failed", matchedKeys, traceExtras));
        continue;
      }
    }

    const traceIndex = traceEntries.length;
    traceEntries.push(buildTraceEntry(entry, "included", matchReason, matchedKeys, traceExtras));
    candidates.push({
      entry,
      matchedKeys,
      injectionOrder: entry.order,
      matchedLatestUserMessage,
      isSticky: false,
      reason: matchReason,
      traceExtras,
      traceIndex,
    });
  }

  const eliminated = new Set<ScanCandidate>();
  const candidateGroups = new Map<ScanCandidate, string[]>();
  const allGroups: string[] = [];
  const seenGroups = new Set<string>();

  for (const candidate of candidates) {
    const groups = entryInclusionGroups(candidate.entry);
    candidateGroups.set(candidate, groups);

    if (options.takenGroups && groups.some((group) => options.takenGroups!.has(group))) {
      eliminated.add(candidate);
      traceEntries[candidate.traceIndex] = buildTraceEntry(
        candidate.entry,
        "skipped",
        "group_loser",
        candidate.matchedKeys,
        candidate.traceExtras,
      );
      continue;
    }

    for (const group of groups) {
      if (!seenGroups.has(group)) {
        seenGroups.add(group);
        allGroups.push(group);
      }
    }
  }

  for (const group of allGroups) {
    const contenders = candidates.filter(
      (candidate) => !eliminated.has(candidate) && (candidateGroups.get(candidate)?.includes(group) ?? false),
    );
    if (contenders.length <= 1) continue;

    const winner = selectGroupWinner(contenders, random);
    for (const contender of contenders) {
      if (contender === winner) continue;
      eliminated.add(contender);
      traceEntries[contender.traceIndex] = buildTraceEntry(
        contender.entry,
        "skipped",
        "group_loser",
        contender.matchedKeys,
        contender.traceExtras,
      );
    }
  }

  const activatedEntries: ActivatedEntry[] = candidates
    .filter((candidate) => !eliminated.has(candidate))
    .map((candidate) => ({
      entry: candidate.entry,
      matchedKeys: candidate.matchedKeys,
      injectionOrder: candidate.injectionOrder,
      matchedLatestUserMessage: candidate.matchedLatestUserMessage,
      ...(candidate.isSticky ? { sticky: true } : {}),
    }))
    .sort((a, b) => a.injectionOrder - b.injectionOrder);

  return {
    activatedEntries,
    trace: { entries: traceEntries },
  };
}

export async function scanForActivatedEntries(
  messages: readonly ScanMessage[],
  entries: readonly LorebookEntry[],
  options: ScanOptions = {},
): Promise<ActivatedEntry[]> {
  const result = await scanForActivatedEntriesWithTrace(messages, entries, options);
  return result.activatedEntries;
}
