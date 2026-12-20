import type { LlmGateway } from "../capabilities/llm";
import type {
  ChatMemoryChunk,
  MemoryCaptureReport,
  MemoryCaptureSkip,
  MemoryCaptureSkipReason,
} from "../contracts/types/chat";
import type { StorageGateway } from "../capabilities/storage";
import type {
  CanonicalMemoryInput,
  CanonicalMemoryPatch,
  CanonicalMemoryRecord,
  KnowledgeEdgeInput,
  MemoryKind,
  MemoryScope,
} from "../contracts/types/memory";
import {
  canonicalInputCleanupSource,
  chatMemoryCleanupSource,
  cleanupScope,
} from "../entities/memory-maintenance-sources";
import {
  capturedLifespan,
  isMemoryExpired,
  mayRetireMemory,
  mergeLifespanPayload,
  expiredMemoryPayload,
} from "../entities/memory-lifespan";
import { formatZonedDate, getZonedWeekdayName } from "../shared/time/timezone";
import { reviewMemoryValues } from "./memory-value-review";
import { isRecord, parseRecord, readString } from "./runtime-records";
import { sha256MemoryId } from "./deterministic-memory-id";

type AutomaticMemoryCandidate = {
  kind?: unknown;
  content?: unknown;
  confidence?: unknown;
  supersedesMemoryId?: unknown;
  evidence?: unknown;
  sourceMessageIds?: unknown;
  referenceMessageIds?: unknown;
  lifespan?: unknown;
  expiresOn?: unknown;
};

type CanonicalConsequenceEvidence =
  "direct_user_assertion" | "explicit_promise" | "explicit_screen_event" | "explicit_exchange";

export interface CanonicalConsequenceSourceMessage {
  id: string;
  chatId: string;
  role: string;
  content: string;
  characterId: string | null;
  createdAt: string;
  speakerLabel: string;
}

export interface CanonicalConsequenceExtractionRequest {
  version: 1;
  jobId: string;
  chatId: string;
  mode: string;
  scope: MemoryScope;
  activeCharacterId: string | null;
  userLabel: string;
  characterLabels: Record<string, string>;
  sourceMessages: CanonicalConsequenceSourceMessage[];
  referenceMessages: CanonicalConsequenceSourceMessage[];
  eligibleMemories: CanonicalMemoryRecord[];
  /** The user's IANA time zone, for working out "Thursday". */
  timeZone?: string;
  connectionId?: string | null;
  model?: string | null;
}

type CaptureSkip = MemoryCaptureSkip;
type CaptureSkipReason = MemoryCaptureSkipReason;

const MAX_SKIP_CONTENT_LENGTH = 240;

function captureSkip(
  reason: CaptureSkipReason,
  candidate?: { kind?: unknown; content?: unknown },
  afterCorrection = false,
): CaptureSkip {
  const kind = readString(candidate?.kind).trim();
  const content = readString(candidate?.content).trim();
  return {
    reason,
    ...(kind ? { kind } : {}),
    ...(content
      ? {
          content: content.length > MAX_SKIP_CONTENT_LENGTH ? `${content.slice(0, MAX_SKIP_CONTENT_LENGTH)}…` : content,
        }
      : {}),
    ...(afterCorrection ? { afterCorrection: true } : {}),
  };
}

export interface CanonicalConsequenceExtractionResult {
  candidates: CanonicalMemoryInput[];
  skippedCount: number;
  skipped: CaptureSkip[];
  // Entries in the model's memories list, before any screening.
  proposedCount: number;
  // Candidates whose wording or confidence was fixed by the correction call and then kept.
  correctedCount: number;
}

export interface PersistedCanonicalConsequence {
  operation: "created" | "updated" | "superseded";
  memory: CanonicalMemoryRecord;
}

export interface AutomaticMemoryValueGateResult {
  acceptedCanonicalCandidates: CanonicalMemoryInput[];
  rejectedCanonicalCandidates: CanonicalMemoryInput[];
  acceptTranscriptCandidate: boolean;
  rejectedCandidateCount: number;
}

export type StandaloneMemoryFailure =
  "generic_speaker_label" | "unresolved_opening_reference" | "dangling_topic_reference";

export type AutomaticCaptureMemoryFailure = StandaloneMemoryFailure | "third_person_personal_pronoun";

export function standaloneMemoryFailure(content: string): StandaloneMemoryFailure | null {
  const normalized = content.trim();
  const withoutUserToken = normalized.replace(/\{\{user\}\}|\{\{userName\}\}/gi, "");
  if (/\b(?:(?:the\s+)?user|character|assistant)(?:'s)?\b/i.test(withoutUserToken)) {
    return "generic_speaker_label";
  }
  if (/^(?:he|she|they|it|this|that|these|those)\b/i.test(normalized)) {
    return "unresolved_opening_reference";
  }
  if (/\b(?:talk|speak|discuss|argue|ask|worry)\w*\s+(?:about\s+)?(?:it|this|that)\b/i.test(normalized)) {
    return "dangling_topic_reference";
  }
  return null;
}

export function automaticCaptureMemoryFailure(content: string): AutomaticCaptureMemoryFailure | null {
  const standaloneFailure = standaloneMemoryFailure(content);
  if (standaloneFailure) return standaloneFailure;
  if (/\b(?:he|him|his|himself|she|her|hers|herself|they|them|their|theirs|themself|themselves)\b/i.test(content)) {
    return "third_person_personal_pronoun";
  }
  return null;
}

export async function reviewAutomaticMemoryCandidates(input: {
  llm: LlmGateway;
  connectionId: string;
  jobId: string;
  scope: MemoryScope;
  transcriptCandidate: ChatMemoryChunk | null;
  canonicalCandidates: CanonicalMemoryInput[];
  signal?: AbortSignal;
}): Promise<AutomaticMemoryValueGateResult> {
  const scope = cleanupScope(input.scope);
  const transcriptSource = input.transcriptCandidate ? chatMemoryCleanupSource(input.transcriptCandidate, scope) : null;
  const canonicalSources = input.canonicalCandidates.map((candidate, index) =>
    canonicalInputCleanupSource(`capture-candidate-${input.jobId}-${index}`, { ...candidate, status: "active" }),
  );
  const reviewSources = [...(transcriptSource ? [transcriptSource] : []), ...canonicalSources];
  const review = await reviewMemoryValues({
    scope,
    sources: reviewSources,
    connectionId: input.connectionId,
    llm: input.llm,
    signal: input.signal,
  });
  const rejectedIds = new Set(review.proposals.flatMap((proposal) => proposal.sourceIds));
  const rejectedCanonical = (index: number) => rejectedIds.has(`capture-candidate-${input.jobId}-${index}`);
  return {
    acceptedCanonicalCandidates: input.canonicalCandidates.filter((_candidate, index) => !rejectedCanonical(index)),
    rejectedCanonicalCandidates: input.canonicalCandidates.filter((_candidate, index) => rejectedCanonical(index)),
    acceptTranscriptCandidate: input.transcriptCandidate !== null && !rejectedIds.has(input.transcriptCandidate.id),
    rejectedCandidateCount: rejectedIds.size,
  };
}

const CONSEQUENCE_KINDS = new Set<MemoryKind>([
  "fact",
  "relationship_state",
  "scene_event",
  "preference",
  "promise",
  "plot_state",
  "contradiction",
]);
const CANONICAL_MEMORY_KINDS = new Set<MemoryKind>([
  "episode",
  "fact",
  "scene_event",
  "relationship_state",
  "preference",
  "promise",
  "plot_state",
  "contradiction",
  "lore",
  "summary",
]);
const MEMORY_SCOPE_KINDS = new Set(["user", "character", "chat", "scene", "world", "agent"]);
const ACTIVE_CONFIDENCE_THRESHOLD = 0.7;
const MAX_CAPTURED_MEMORIES = 12;
const MAX_CONSEQUENCE_CONTENT_LENGTH = 500;
const CONSEQUENCE_EVIDENCE = new Set<CanonicalConsequenceEvidence>([
  "direct_user_assertion",
  "explicit_promise",
  "explicit_screen_event",
  "explicit_exchange",
]);
const EVIDENCE_STOP_WORDS = new Set([
  "and",
  "are",
  "but",
  "for",
  "from",
  "has",
  "have",
  "her",
  "his",
  "its",
  "not",
  "now",
  "our",
  "that",
  "the",
  "their",
  "them",
  "they",
  "this",
  "user",
  "was",
  "were",
  "with",
  "you",
  "your",
]);

export function canonicalMemoryEligibleForConsequences(value: unknown): value is CanonicalMemoryRecord {
  if (!isRecord(value)) return false;
  const scope = parseRecord(value.scope);
  const provenance = parseRecord(value.provenance);
  return (
    !!readString(value.id).trim() &&
    CANONICAL_MEMORY_KINDS.has(readString(value.kind).trim() as MemoryKind) &&
    (value.status === "active" || value.status === "pinned") &&
    MEMORY_SCOPE_KINDS.has(readString(scope.kind).trim()) &&
    !!readString(scope.id).trim() &&
    !!readString(value.content).trim() &&
    typeof value.confidence === "number" &&
    Number.isFinite(value.confidence) &&
    value.confidence >= 0 &&
    value.confidence <= 1 &&
    Array.isArray(provenance.messageIds) &&
    provenance.messageIds.every((messageId) => typeof messageId === "string" && messageId.trim().length > 0) &&
    Array.isArray(value.tags) &&
    value.tags.every((tag) => typeof tag === "string" && tag.trim().length > 0) &&
    isRecord(value.payload) &&
    !!readString(value.createdAt).trim() &&
    !!readString(value.updatedAt).trim()
  );
}

export function stableHash(value: string): string {
  let hash = 2166136261;
  for (const char of value) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

async function semanticConsequenceIdentities(
  candidate: CanonicalMemoryInput,
): Promise<{ current: string; legacy: string }> {
  const normalizedContent = candidate.content.trim().replace(/\s+/g, " ").toLowerCase();
  const prefix = `${candidate.scope.kind}:${candidate.scope.id}:${candidate.kind}`;
  return {
    current: `${prefix}:${await sha256MemoryId("content", normalizedContent)}`,
    legacy: `${prefix}:${stableHash(normalizedContent)}`,
  };
}

function mergedProvenance(
  existing: CanonicalMemoryRecord,
  candidate: CanonicalMemoryInput,
): CanonicalMemoryInput["provenance"] {
  return {
    ...candidate.provenance,
    messageIds: Array.from(new Set([...existing.provenance.messageIds, ...candidate.provenance.messageIds])),
  };
}

export async function persistCanonicalMemoryConsequences(input: {
  storage: StorageGateway;
  candidates: CanonicalMemoryInput[];
  eligibleMemories: CanonicalMemoryRecord[];
  now: string;
  createMemory?: (body: CanonicalMemoryInput, knowledgeEdges?: KnowledgeEdgeInput[]) => Promise<CanonicalMemoryRecord>;
  updateMemory?: (
    memoryId: string,
    patch: CanonicalMemoryPatch,
    knowledgeEdges?: KnowledgeEdgeInput[],
  ) => Promise<CanonicalMemoryRecord>;
  knowledgeEdgesForMemory?: (candidate: CanonicalMemoryInput, memoryId: string) => KnowledgeEdgeInput[];
}): Promise<{ affected: PersistedCanonicalConsequence[]; duplicates: CanonicalMemoryInput[] }> {
  if (input.candidates.length === 0) return { affected: [], duplicates: [] };
  const createMemory = input.createMemory ?? input.storage.createMemory?.bind(input.storage);
  const updateMemory = input.updateMemory ?? input.storage.updateMemory?.bind(input.storage);
  if (!createMemory || !updateMemory) {
    throw new Error("Canonical memory storage is unavailable");
  }
  const eligibleById = new Map(
    input.eligibleMemories
      .filter(canonicalMemoryEligibleForConsequences)
      .filter((memory) => memory.status === "active")
      .map((memory) => [memory.id, memory]),
  );
  const affected: PersistedCanonicalConsequence[] = [];
  const duplicates: CanonicalMemoryInput[] = [];
  const seenSemanticIdentities = new Set<string>();

  for (const candidate of input.candidates) {
    const identities = await semanticConsequenceIdentities(candidate);
    const semanticIdentity = identities.current;
    if (seenSemanticIdentities.has(semanticIdentity)) {
      duplicates.push(candidate);
      continue;
    }
    seenSemanticIdentities.add(semanticIdentity);
    const memoryId = await sha256MemoryId("canonical-consequence", semanticIdentity);
    const legacyId = `canonical-consequence-${stableHash(identities.legacy)}`;
    const storedCurrent = await input.storage
      .get<CanonicalMemoryRecord>("canonical-memories", memoryId)
      .catch(() => null);
    if (storedCurrent && readString(parseRecord(storedCurrent.payload).semanticIdentity).trim() !== semanticIdentity) {
      throw new Error("Canonical consequence SHA-256 id collision");
    }
    const storedLegacy = storedCurrent
      ? null
      : await input.storage.get<CanonicalMemoryRecord>("canonical-memories", legacyId).catch(() => null);
    const storedLegacyIdentity = readString(parseRecord(storedLegacy?.payload).semanticIdentity).trim();
    const matchingLegacy =
      storedLegacy && (storedLegacyIdentity === identities.legacy || storedLegacyIdentity === semanticIdentity)
        ? storedLegacy
        : null;
    const existing =
      storedCurrent ??
      matchingLegacy ??
      input.eligibleMemories.filter(canonicalMemoryEligibleForConsequences).find((memory) => {
        const identity = readString(parseRecord(memory.payload).semanticIdentity).trim();
        return identity === semanticIdentity || identity === identities.legacy;
      }) ??
      null;
    const sourceChatIds = Array.from(
      new Set(
        [
          ...readStringArray(existing ? parseRecord(existing.payload).sourceChatIds : []),
          readString(existing?.provenance.sourceChatId).trim(),
          readString(candidate.provenance.sourceChatId).trim(),
        ].filter(Boolean),
      ),
    );
    const mergedPayload = {
      ...mergeLifespanPayload(existing, parseRecord(candidate.payload)),
      semanticIdentity,
      sourceChatIds,
    };
    const status = existing?.status === "pinned" ? "pinned" : (candidate.status ?? "active");
    const resulting = { status, tags: candidate.tags ?? [], payload: mergedPayload, provenance: candidate.provenance };
    // A capture that ran late, or ran again, must not bring back a moment that is already over.
    const expired = status === "active" && isMemoryExpired(resulting, Date.parse(input.now));
    const payload = expired ? expiredMemoryPayload(mergedPayload) : mergedPayload;
    const requestedSupersedesMemoryId = readString(candidate.supersedesMemoryId).trim();
    const requestedSuperseded = eligibleById.get(requestedSupersedesMemoryId);
    const supersedesMemoryId =
      requestedSuperseded && !expired && mayRetireMemory(resulting, requestedSuperseded)
        ? requestedSupersedesMemoryId
        : null;
    let memory: CanonicalMemoryRecord;
    let operation: PersistedCanonicalConsequence["operation"];
    if (existing) {
      memory = await updateMemory(
        existing.id,
        {
          kind: candidate.kind,
          status: expired ? "stale" : status,
          scope: candidate.scope,
          content: candidate.content,
          confidence: Math.max(existing.confidence, candidate.confidence),
          provenance: mergedProvenance(existing, candidate),
          title: candidate.title,
          tags: Array.from(new Set([...existing.tags, ...(candidate.tags ?? [])])),
          supersedesMemoryId,
          payload,
        },
        input.knowledgeEdgesForMemory?.(candidate, existing.id) ?? [],
      );
      operation = "updated";
    } else {
      const createBody = {
        ...candidate,
        status: expired ? ("stale" as const) : status,
        id: memoryId,
        supersedesMemoryId,
        payload,
        createdAt: input.now,
        updatedAt: input.now,
      };
      memory = await createMemory(createBody, input.knowledgeEdgesForMemory?.(createBody, memoryId) ?? []);
      operation = "created";
    }
    const superseded = supersedesMemoryId ? eligibleById.get(supersedesMemoryId) : undefined;
    affected.push({ operation, memory });
    if (superseded && superseded.id !== memory.id) {
      const supersededMemory = await updateMemory(superseded.id, {
        status: "superseded",
        supersededByMemoryId: memory.id,
      });
      eligibleById.delete(superseded.id);
      affected.push({ operation: "superseded", memory: supersededMemory });
    }
  }

  return { affected, duplicates };
}

const MAX_REPORTED_SKIPS = 24;

// One record per capture job: what the model proposed, what was saved, and why each other memory was not.
export function buildMemoryCaptureReport(input: {
  extraction: Pick<CanonicalConsequenceExtractionResult, "skipped" | "proposedCount" | "correctedCount">;
  lowValue: CanonicalMemoryInput[];
  duplicates: CanonicalMemoryInput[];
  affected: PersistedCanonicalConsequence[];
  transcriptCandidate: boolean;
  transcriptAccepted: boolean;
}): MemoryCaptureReport {
  const written = input.affected.filter((entry) => entry.operation !== "superseded");
  const skipped = [
    ...input.extraction.skipped,
    ...input.lowValue.map((candidate) => captureSkip("low_value", candidate)),
    ...input.duplicates.map((candidate) => captureSkip("duplicate", candidate)),
  ];
  return {
    version: 1,
    proposed: input.extraction.proposedCount,
    saved: written.filter((entry) => entry.memory.status === "active" || entry.memory.status === "pinned").length,
    savedInactive: written.filter((entry) => entry.memory.status !== "active" && entry.memory.status !== "pinned")
      .length,
    corrected: input.extraction.correctedCount,
    skippedTotal: skipped.length,
    skipped: skipped.slice(0, MAX_REPORTED_SKIPS),
    transcript: !input.transcriptCandidate ? "none" : input.transcriptAccepted ? "saved" : "low_value",
  };
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => readString(entry).trim()).filter((entry) => entry.length > 0) : [];
}

// Shared by extraction and verification so both judge a memory by the same fidelity contract.
const MEMORY_FIDELITY_RULES = [
  "Any reporting or commitment clause naming a speaker must be supported by cited source rows from that named speaker.",
  "A commitment requires direct first-person intent such as I promise or I will; refusal or inability is not a commitment.",
  "Preserve explicit one, single, this, or that scope; never broaden a specific observation into an unqualified class-wide statement.",
  "Preserve each proposition's positive or negative polarity; never invert what a cited row says.",
  "Preserve conditions, tense, uncertainty, and modality, including which clause is conditional; never turn if, will, may, might, could, probably, seems, or similar qualified wording into an asserted fact.",
  "Preserve each direct subject's identity; never replace one known participant with another.",
  "Bind first-person forms anywhere in a cited row to that row's named speaker; never bind second-person you to the speaker.",
  "Preserve unresolved second-person argument slots such as you or your; never replace them with another name or topic without explicit addressee evidence.",
  "Preserve role prepositions around second-person slots; never swap who is addressed with what is discussed.",
  "Preserve reporting acts and their certainty; never replace claimed with confirmed or another different act.",
  "Older reference messages may resolve only a bare name or antecedent identity; they cannot prove descriptors, appositives, relative clauses, or a new claim.",
];

// Only a Conversation happens on the user's own calendar. A story's "tomorrow" is not a real date.
function usesRealDates(mode: string): boolean {
  return mode === "conversation";
}

function exchangeTimestamp(request: CanonicalConsequenceExtractionRequest): string | undefined {
  return request.sourceMessages
    .map((message) => message.createdAt)
    .filter((createdAt) => Number.isFinite(Date.parse(createdAt)))
    .sort()
    .at(-1);
}

function lifespanRules(request: CanonicalConsequenceExtractionRequest): string[] {
  const timestamp = exchangeTimestamp(request);
  const datable = usesRealDates(request.mode) && timestamp !== undefined;
  return [
    `Lifespan says how long the memory stays true. It is a separate field from kind. Allowed lifespans: lasting, ${datable ? "dated, " : ""}passing.`,
    "Choose kind and write content exactly as you would without a lifespan. Keep time words in content as they were said; never put a worked-out date in content.",
    "lasting: still true or still worth knowing months from now, until something changes it. Identity, likes, dislikes, limits, health, relationships, possessions, backstory, standing promises, and events either person would look back on. Choose lasting whenever you are unsure.",
    ...(datable
      ? [
          "dated: about one real calendar day, such as an appointment, a plan, or a promise with a day. Include expiresOn, the last day it matters, as YYYY-MM-DD. A birthday, anniversary, or anything else that comes back is lasting.",
          `This exchange was written on ${getZonedWeekdayName(new Date(timestamp), request.timeZone)} ${formatZonedDate(new Date(timestamp), request.timeZone)}. Work out tonight, tomorrow, or a weekday from that day. If no day can be worked out, a promise is lasting and anything else is passing.`,
        ]
      : ["Story time is not real time: never use a calendar date as a lifespan."]),
    "passing: only true around this moment. A mood, tiredness, being sick or high, a request for right now, what someone is wearing, where someone is sitting, what someone is in the middle of, or one ordinary beat of a scene.",
  ];
}

function consequenceExtractionPrompt(request: CanonicalConsequenceExtractionRequest): string {
  const eligibleMemories = request.eligibleMemories.filter(canonicalMemoryEligibleForConsequences);
  const eligible =
    eligibleMemories.length > 0
      ? eligibleMemories
          .map((memory) => `${memory.id} | ${memory.kind} | ${memory.status} | ${memory.content}`)
          .join("\n")
      : "(none)";
  const exchange = request.sourceMessages
    .map((message) => `${message.id} | ${message.role} | ${message.speakerLabel} | ${message.content}`)
    .join("\n");
  const references =
    request.referenceMessages.length > 0
      ? request.referenceMessages
          .map((message) => `${message.id} | ${message.role} | ${message.speakerLabel} | ${message.content}`)
          .join("\n")
      : "(none)";
  return [
    "Extract only compact, durable consequences from this complete saved De-Koi exchange.",
    'Return JSON only: {"memories":[...]}',
    "Every memory must make sense as an isolated sentence.",
    `The user identity is ${request.userLabel}; never use User as a person's name.`,
    "Do not use third-person personal pronouns; repeat the supported person's name instead.",
    "Replace context-dependent it, this, or that with the actual supported subject when the subject matters.",
    ...MEMORY_FIDELITY_RULES,
    ...addresseeRules(request),
    "Each item must include kind, content, confidence, evidence, sourceMessageIds, and lifespan.",
    ...lifespanRules(request),
    "Each confidence must be a JSON number from 0 to 1, such as 0.9.",
    "Each item may include referenceMessageIds in addition to sourceMessageIds.",
    "Allowed kinds: fact, preference, promise, relationship_state, scene_event, plot_state, contradiction.",
    "Allowed evidence: direct_user_assertion, explicit_promise, explicit_screen_event, explicit_exchange.",
    "Do not turn assistant guesses, decorative prose, tentative interpretations, or unsupported inferences into canon.",
    "A fact or preference about the user must cite a direct user assertion.",
    "Use only source and reference message IDs shown below in their matching fields.",
    "Set supersedesMemoryId only to an eligible memory ID shown below; otherwise omit it.",
    `Mode: ${request.mode}`,
    `Scope: ${request.scope.kind}:${request.scope.id}`,
    "Eligible memories:",
    eligible,
    "Saved exchange:",
    exchange,
    "Older reference context:",
    references,
  ].join("\n");
}

function consequenceKind(candidate: AutomaticMemoryCandidate): MemoryKind | null {
  const kind = readString(candidate.kind).trim() as MemoryKind;
  return CONSEQUENCE_KINDS.has(kind) ? kind : null;
}

function validConsequenceEvidence(value: unknown): CanonicalConsequenceEvidence | null {
  const normalized = readString(value).trim() as CanonicalConsequenceEvidence;
  return CONSEQUENCE_EVIDENCE.has(normalized) ? normalized : null;
}

function evidenceToken(value: string): string {
  const singular = value.length > 4 && value.endsWith("s") ? value.slice(0, -1) : value;
  return singular.length > 6 && singular.startsWith("dis") ? singular.slice(3) : singular;
}

function evidenceTokens(value: string): Set<string> {
  return new Set(
    (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
      .map(evidenceToken)
      .filter((token) => token.length >= 3 && !EVIDENCE_STOP_WORDS.has(token)),
  );
}

const NEGATIVE_POLARITY =
  /\b(?:cannot|never|no|not|without|distrust(?:s|ed|ing)?|won't|wouldn't|can't|couldn't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|shouldn't|mustn't)\b/i;

function hasNegativePolarity(content: string): boolean {
  return NEGATIVE_POLARITY.test(content.replaceAll("’", "'"));
}

const MATERIAL_MODALITY = [
  /\b(?:may|might|could|perhaps|possibly|probably|likely|seems?|appears?)\b|\bnot\s+sure\s+(?:if|whether)\b/i,
  /\b(?:can|cannot|can't)\b/i,
  /\bmust\b/i,
  /\bshould\b/i,
  /\bwould\b/i,
  /\b(?:will|shall|promise[ds]?|commit(?:s|ted)?|vow(?:s|ed)?|pledge[ds]?|swear(?:s)?|swore|agree[ds]?)\b/i,
] as const;

function materialModality(content: string): string {
  const normalized = content.replaceAll("’", "'");
  return MATERIAL_MODALITY.map((pattern, index) => (pattern.test(normalized) ? String(index) : "")).join("");
}

function claimSupportingEvidenceClauses(claim: string, evidence: string, evidenceSpeakerLabel?: string): string[] {
  const evidencePropositionList = evidencePropositions(evidence);
  const supportingPropositions = new Set<string>();
  for (const claimProposition of evidencePropositions(claim)) {
    const claimTokens = evidenceTokens(claimProposition);
    if (claimTokens.size === 0) return [];
    const matches = evidencePropositionList.filter((evidenceProposition) => {
      const evidenceTokenSet = evidenceTokens(evidenceProposition);
      if (evidenceSpeakerLabel && /\b(?:i|me|mine|my|myself|our|ours|ourselves|us|we)\b/i.test(evidenceProposition)) {
        evidenceTokens(evidenceSpeakerLabel).forEach((token) => evidenceTokenSet.add(token));
      }
      return (
        hasNegativePolarity(evidenceProposition) === hasNegativePolarity(claimProposition) &&
        [...claimTokens].every((token) => evidenceTokenSet.has(token))
      );
    });
    if (matches.length === 0) return [];
    matches.forEach((match) => supportingPropositions.add(match));
  }
  return [...supportingPropositions];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const REPORTING_OR_COMMITMENT_VERB =
  "(?:said|says|stated|states|reported|reports|told|tells|explained|explains|confirmed|confirms|" +
  "believed|believes|discussed|discusses|promised|promises|committed|commits|agreed|agrees|" +
  "vowed|vows|pledged|pledges|swore|swears|claimed|claims|mentioned|mentions|asked|asks|warned|warns)";
const COMMITMENT_REPORTING_VERB =
  /^(?:promised|promises|committed|commits|agreed|agrees|vowed|vows|pledged|pledges|swore|swears)$/i;
const DIRECT_FIRST_PERSON_COMMITMENT_ACT =
  /\b(?:I|we)\s+(?:promise[ds]?|commit(?:s|ted)?|vow(?:s|ed)?|pledge[ds]?|swear(?:s)?|swore|agree[ds]?)\b/i;
const DIRECT_FIRST_PERSON_FUTURE_INTENT = /\b(?:I|we)(?:'ll|\s+(?:will|shall|am\s+going\s+to|are\s+going\s+to))\b/i;
const NEGATED_EXPLICIT_COMMITMENT_ACT =
  /\b(?:cannot|never|not|can't|couldn't|didn't|doesn't|don't|won't|wouldn't)\s+(?:promise[ds]?|commit(?:s|ted)?|vow(?:s|ed)?|pledge[ds]?|swear(?:s)?|swore|agree[ds]?)\b/i;

function hasCommitmentActEvidence(content: string): boolean {
  return (
    (DIRECT_FIRST_PERSON_COMMITMENT_ACT.test(content) || DIRECT_FIRST_PERSON_FUTURE_INTENT.test(content)) &&
    !NEGATED_EXPLICIT_COMMITMENT_ACT.test(content)
  );
}

function knownSpeakerLabels(request: CanonicalConsequenceExtractionRequest): string[] {
  return Array.from(
    new Set(
      [
        request.userLabel,
        ...Object.values(request.characterLabels),
        ...request.sourceMessages.map((message) => message.speakerLabel),
        ...request.referenceMessages.map((message) => message.speakerLabel),
      ]
        .map((label) => label.trim())
        .filter(Boolean),
    ),
  ).sort((left, right) => right.length - left.length);
}

function knownSpeakerTokens(request: CanonicalConsequenceExtractionRequest): Set<string> {
  return new Set(knownSpeakerLabels(request).flatMap((label) => label.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []));
}

// In a one-on-one conversation the addressee of every "you" is known, so it counts as explicit
// addressee evidence. Roleplay is left out: one character there can voice several people.
export function oneOnOneAddresseeRule(request: CanonicalConsequenceExtractionRequest): string | null {
  if (request.mode !== "conversation") return null;
  const characters = Object.entries(request.characterLabels).filter(([id, label]) => id.trim() && label.trim());
  if (characters.length !== 1) return null;
  const [characterId, characterLabel] = characters[0]!;
  const userLabel = request.userLabel.trim();
  if (!userLabel || userLabel === "{{user}}") return null;
  const onlyTheTwo = request.sourceMessages.every(
    (message) => message.role === "user" || (message.role === "assistant" && message.characterId === characterId),
  );
  if (!onlyTheTwo) return null;
  const character = characterLabel.trim();
  return [
    `This is a one-on-one chat between ${userLabel} and ${character}; that is explicit addressee evidence.`,
    `A you or your in ${userLabel}'s rows that addresses someone means ${character}; one in ${character}'s rows means ${userLabel}.`,
    "A you in words someone else says or said, quoted or reported (my mum says you need to rest), or a generic you that means people in general, addresses no one in the chat: keep it as you.",
  ].join(" ");
}

function addresseeRules(request: CanonicalConsequenceExtractionRequest): string[] {
  const rule = oneOnOneAddresseeRule(request);
  return rule ? [rule] : [];
}

function messageBelongsToSpeaker(
  message: CanonicalConsequenceSourceMessage,
  speakerLabel: string,
  request: CanonicalConsequenceExtractionRequest,
): boolean {
  const normalizedLabel = speakerLabel.trim().toLowerCase();
  if (message.speakerLabel.trim().toLowerCase() === normalizedLabel) return true;
  if (request.userLabel.trim().toLowerCase() === normalizedLabel && message.role === "user") return true;
  return Object.entries(request.characterLabels).some(
    ([characterId, label]) => label.trim().toLowerCase() === normalizedLabel && message.characterId === characterId,
  );
}

function namedReportingClausesSupportedByEvidence(
  content: string,
  evidenceMessages: CanonicalConsequenceSourceMessage[],
  request: CanonicalConsequenceExtractionRequest,
): boolean {
  const speakerLabels = knownSpeakerLabels(request);
  if (speakerLabels.length === 0) return true;
  const speakerAlternation = speakerLabels.map(escapeRegExp).join("|");
  const namedSpeaker = `(?:${speakerAlternation})`;
  const reportingSubject = `(${namedSpeaker}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)${namedSpeaker})*)`;
  const pattern = new RegExp(
    `(?:^|[^\\p{L}\\p{N}_])${reportingSubject}\\s+(?:(?:has|have|had)\\s+)?(${REPORTING_OR_COMMITMENT_VERB})\\b([^.!?;]*)`,
    "giu",
  );
  for (const match of content.matchAll(pattern)) {
    const subject = match[1]?.trim() ?? "";
    const reportingVerb = match[2]?.trim() ?? "";
    const subjectLabelPattern = new RegExp(`(?:^|[^\\p{L}\\p{N}_])(${speakerAlternation})(?![\\p{L}\\p{N}_])`, "giu");
    const addresseePattern = new RegExp(`^(${speakerAlternation})(?![\\p{L}\\p{N}_])\\s*(?:that\\b)?\\s*`, "iu");
    const addressee = ADDRESSEE_REPORTING_FRAME_WORDS.has(reportingVerb.toLowerCase())
      ? (match[3]?.trim().match(addresseePattern) ?? null)
      : null;
    const claim =
      addressee && !subject.toLowerCase().includes((addressee[1] ?? "").toLowerCase())
        ? (match[3]?.trim() ?? "").slice(addressee[0].length)
        : (match[3]?.trim() ?? "");
    const subjectLabels = [...subject.matchAll(subjectLabelPattern)].map((labelMatch) => labelMatch[1]?.trim() ?? "");
    for (const speakerLabel of subjectLabels) {
      const speakerEvidence = evidenceMessages.filter((message) =>
        messageBelongsToSpeaker(message, speakerLabel, request),
      );
      if (
        speakerEvidence.length === 0 ||
        !speakerEvidence.some((message) => {
          const supportingClauses = claimSupportingEvidenceClauses(claim, message.content, message.speakerLabel);
          return supportingClauses.some(
            (clause) => !COMMITMENT_REPORTING_VERB.test(reportingVerb) || hasCommitmentActEvidence(clause),
          );
        })
      ) {
        return false;
      }
    }
  }
  const attributedFrame = new RegExp(
    `(?:^|[^\\p{L}\\p{N}_])(?:According\\s+to|Per)\\s+(${speakerAlternation})\\s*,?\\s*([^.!?;]*)`,
    "giu",
  );
  for (const match of content.matchAll(attributedFrame)) {
    const speakerLabel = match[1]?.trim() ?? "";
    const claim = match[2]?.trim() ?? "";
    const speakerEvidence = evidenceMessages.filter((message) =>
      messageBelongsToSpeaker(message, speakerLabel, request),
    );
    if (
      speakerEvidence.length === 0 ||
      !speakerEvidence.some(
        (message) => claimSupportingEvidenceClauses(claim, message.content, message.speakerLabel).length > 0,
      )
    ) {
      return false;
    }
  }
  return true;
}

function evidenceClauses(content: string): string[] {
  return content
    .split(/[.!?;:]+|\s+(?:but|while|whereas)\s+/i)
    .map((clause) => clause.trim())
    .filter(Boolean);
}

function evidencePropositions(content: string): string[] {
  return content
    .split(/[.!?;:]+|\s+(?:and|or|but|while|whereas)\s+/i)
    .map((proposition) => proposition.trim())
    .filter(Boolean);
}

const PROPOSITION_FILLER_WORDS = new Set([
  "according",
  "another",
  "about",
  "can",
  "could",
  "did",
  "do",
  "does",
  "going",
  "had",
  "is",
  "may",
  "might",
  "must",
  "name",
  "named",
  "per",
  "please",
  "shall",
  "should",
  "will",
  "would",
]);

const LEADING_REPORTING_FRAME_WORDS = new Set([
  "agreed",
  "agrees",
  "claimed",
  "claims",
  "committed",
  "commits",
  "confirmed",
  "confirms",
  "explained",
  "explains",
  "mentioned",
  "mentions",
  "pledged",
  "pledges",
  "promised",
  "promises",
  "reported",
  "reports",
  "said",
  "says",
  "stated",
  "states",
  "swore",
  "swears",
  "told",
  "tells",
  "vowed",
  "vows",
]);

// Frames whose next named participant is the listener, not part of the reported claim.
const ADDRESSEE_REPORTING_FRAME_WORDS = new Set(["told", "tells"]);

const FIRST_PERSON_REFERENCE_WORDS = new Set([
  "i",
  "me",
  "mine",
  "my",
  "myself",
  "our",
  "ours",
  "ourselves",
  "us",
  "we",
]);
const SECOND_PERSON_REFERENCE_WORDS = new Set(["you", "your", "yours", "yourself", "yourselves"]);
const SECOND_PERSON_ROLE_PREPOSITIONS = new Set([
  "about",
  "against",
  "among",
  "around",
  "at",
  "between",
  "by",
  "for",
  "from",
  "into",
  "near",
  "of",
  "on",
  "onto",
  "over",
  "through",
  "to",
  "toward",
  "towards",
  "under",
  "with",
  "without",
]);

function propositionReportingFrame(value: string, ignoredSpeakerTokens: Set<string>): string | null {
  const words = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const reportingIndex = words.findIndex((word) => LEADING_REPORTING_FRAME_WORDS.has(word));
  if (
    reportingIndex > 0 &&
    words
      .slice(0, reportingIndex)
      .every((word) => ignoredSpeakerTokens.has(word) || word === "and" || word === "has" || word === "have")
  ) {
    return words[reportingIndex] ?? null;
  }
  return null;
}

function propositionContentTokens(
  value: string,
  ignoredSpeakerTokens: Set<string>,
  resolvedSpeakerLabel?: string,
  omitFirstPersonSubjects = false,
): string[] {
  const tokenizable = value
    .toLowerCase()
    .replace(/\b(?:aren|couldn|didn|doesn|don|hadn|hasn|haven|isn|mustn|shouldn|wasn|weren|won|wouldn)['’]t\b/gu, " ");
  const words: string[] = tokenizable.match(/[\p{L}\p{N}]+/gu) ?? [];
  let contentStart = 0;
  const reportingFrame = propositionReportingFrame(value, ignoredSpeakerTokens);
  if (reportingFrame !== null) {
    const frameIndex = words.indexOf(reportingFrame);
    const frameSpeaker = words.slice(0, frameIndex);
    contentStart = frameIndex + 1;
    const addressee = words[contentStart] ?? "";
    if (
      ADDRESSEE_REPORTING_FRAME_WORDS.has(reportingFrame) &&
      ignoredSpeakerTokens.has(addressee) &&
      !frameSpeaker.includes(addressee)
    ) {
      contentStart += 1;
    }
    if (words[contentStart] === "that") contentStart += 1;
    // "Mara said Mara has..." repeats the framed speaker as the reported subject where the
    // source row says "I"; the evidence side omits that first-person subject, so omit the repeat.
    const repeatsSpeaker = frameSpeaker.every((word, index) => words[contentStart + index] === word);
    if (repeatsSpeaker && words[contentStart + frameSpeaker.length] !== "s") contentStart += frameSpeaker.length;
  } else if (words[0] === "according" && words[1] === "to") {
    contentStart = 2;
    while (contentStart < words.length && ignoredSpeakerTokens.has(words[contentStart] ?? "")) contentStart += 1;
  } else if (words[0] === "per") {
    contentStart = 1;
    while (contentStart < words.length && ignoredSpeakerTokens.has(words[contentStart] ?? "")) contentStart += 1;
  }
  const hasSecondPersonReference = words.slice(contentStart).some((token) => SECOND_PERSON_REFERENCE_WORDS.has(token));
  const resolvedSpeakerTokens = resolvedSpeakerLabel?.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const tokens: string[] = resolvedSpeakerTokens.length > 0 && words[0] === "please" ? [...resolvedSpeakerTokens] : [];
  for (const token of words.slice(contentStart)) {
    if (resolvedSpeakerTokens.length > 0 && FIRST_PERSON_REFERENCE_WORDS.has(token)) {
      if (omitFirstPersonSubjects && (token === "i" || token === "we")) continue;
      tokens.push(...resolvedSpeakerTokens);
      continue;
    }
    if (SECOND_PERSON_REFERENCE_WORDS.has(token)) {
      tokens.push(token);
      continue;
    }
    if (hasSecondPersonReference && SECOND_PERSON_ROLE_PREPOSITIONS.has(token)) {
      tokens.push(token);
      continue;
    }
    if (ignoredSpeakerTokens.has(token)) {
      tokens.push(token);
      continue;
    }
    if (
      token.length < 3 ||
      token === "one" ||
      token === "single" ||
      EVIDENCE_STOP_WORDS.has(token) ||
      PROPOSITION_FILLER_WORDS.has(token)
    ) {
      continue;
    }
    tokens.push(token);
  }
  return tokens;
}

function surfaceForms(token: string): Set<string> {
  const forms = new Set([token]);
  if (token === "kept") forms.add("keep");
  if (token.length > 4 && token.endsWith("ies")) forms.add(`${token.slice(0, -3)}y`);
  if (/(?:ches|shes|sses|xes|zes|oes)$/.test(token)) forms.add(token.slice(0, -2));
  if (token.length > 4 && token.endsWith("s")) forms.add(token.slice(0, -1));
  if (token.length > 4 && token.endsWith("ed")) {
    forms.add(token.slice(0, -2));
    forms.add(token.slice(0, -1));
  }
  if (forms.has("discuss")) forms.add("talk");
  if (forms.has("talk")) forms.add("discuss");
  return forms;
}

function surfaceTokensMatch(left: string, right: string): boolean {
  const leftPast = left === "kept" || (left.length > 4 && left.endsWith("ed"));
  const rightPast = right === "kept" || (right.length > 4 && right.endsWith("ed"));
  if (leftPast !== rightPast) return false;
  const rightForms = surfaceForms(right);
  return [...surfaceForms(left)].some((form) => rightForms.has(form));
}

function orderedSurfaceMatchIndexes(
  candidateTokens: string[],
  evidenceTokensForProposition: string[],
  candidate: string,
  evidence: string,
): number[] | null {
  const preferenceRequest = /^prefer/.test(candidateTokens[0] ?? "") && /\bplease\b/i.test(evidence);
  const effectiveCandidateTokens = preferenceRequest
    ? candidateTokens.filter((token, index) => index === 0 || token !== "kept")
    : candidateTokens;
  const indexes: number[] = [];
  let evidenceIndex = 0;
  for (const [candidateIndex, candidateToken] of effectiveCandidateTokens.entries()) {
    let matchIndex = -1;
    for (; evidenceIndex < evidenceTokensForProposition.length; evidenceIndex += 1) {
      const evidenceTokenValue = evidenceTokensForProposition[evidenceIndex] ?? "";
      const controlledPreferenceMatch = preferenceRequest && candidateIndex === 0 && /^keep/.test(evidenceTokenValue);
      const controlledNegativeMatch =
        hasNegativePolarity(candidate) &&
        ((/^trust/.test(candidateToken) && /^distrust/.test(evidenceTokenValue)) ||
          (/^distrust/.test(candidateToken) && /^trust/.test(evidenceTokenValue)));
      if (
        surfaceTokensMatch(candidateToken, evidenceTokenValue) ||
        controlledPreferenceMatch ||
        controlledNegativeMatch
      ) {
        matchIndex = evidenceIndex;
        evidenceIndex += 1;
        break;
      }
    }
    if (matchIndex < 0) return null;
    indexes.push(matchIndex);
  }
  return indexes;
}

function evidenceTokenMatchIndexes(evidenceTokensForProposition: string[], candidateTokens: string[]): number[] | null {
  const indexes: number[] = [];
  let candidateIndex = 0;
  for (const evidenceTokenValue of evidenceTokensForProposition) {
    let matched = false;
    for (; candidateIndex < candidateTokens.length; candidateIndex += 1) {
      if (surfaceTokensMatch(evidenceTokenValue, candidateTokens[candidateIndex] ?? "")) {
        indexes.push(candidateIndex);
        candidateIndex += 1;
        matched = true;
        break;
      }
    }
    if (!matched) return null;
  }
  return indexes;
}

function sameSurfaceTokenMultiset(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const unmatched = [...right];
  for (const leftToken of left) {
    const index = unmatched.findIndex((rightToken) => surfaceTokensMatch(leftToken, rightToken));
    if (index < 0) return false;
    unmatched.splice(index, 1);
  }
  return true;
}

function sameSurfaceTokenMultisetIgnoringTense(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const unmatched = [...right];
  for (const leftToken of left) {
    const index = unmatched.findIndex((rightToken) =>
      [...surfaceForms(leftToken)].some((form) => surfaceForms(rightToken).has(form)),
    );
    if (index < 0) return false;
    unmatched.splice(index, 1);
  }
  return true;
}

function roleTokens(value: string): string[] {
  return (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (token) => token.length >= 2 && token !== "the" && token !== "an",
  );
}

function firstPersonActivePassiveParaphrase(
  candidate: string,
  evidence: string,
  evidenceSpeakerLabel: string,
): boolean {
  const passive = candidate.match(/^\s*(.+?)\s+(am|is|are|was|were)\s+([\p{L}]+ed)\s+by\s+(.+?)[.!?]*\s*$/iu);
  const active = evidence.match(/^\s*(.+?)\s+([\p{L}]+(?:s|ed))\s+(?:me|us|myself|ourselves)[.!?]*\s*$/iu);
  if (!passive || !active) return false;
  const passiveIsPast = /^(?:was|were)$/i.test(passive[2] ?? "");
  const activeIsPast = (active[2] ?? "").endsWith("ed");
  if (passiveIsPast !== activeIsPast) return false;
  if (roleTokens(passive[1] ?? "").join("\u0000") !== roleTokens(evidenceSpeakerLabel).join("\u0000")) return false;
  if (roleTokens(passive[4] ?? "").join("\u0000") !== roleTokens(active[1] ?? "").join("\u0000")) return false;
  return [...surfaceForms(passive[3] ?? "")].some((form) => surfaceForms(active[2] ?? "").has(form));
}

function possessiveCopularNamingParaphrase(candidate: string, evidence: string): boolean {
  return (
    /(?:\}\}|[\p{L}\p{N}]+)['’]s\b[^.!?;]*\bis\s+named\b/iu.test(candidate) &&
    /\b(?:my|your|his|her|our|their)\b/iu.test(evidence)
  );
}

function unresolvedReferenceSupported(
  candidate: string,
  candidateTokens: string[],
  evidenceTokensForProposition: string[],
  resolutionContext: string,
): boolean {
  if (/[,;:\u2013\u2014]|\b(?:that|which|who)\b/i.test(candidate)) return false;
  const evidenceIndexes = evidenceTokenMatchIndexes(evidenceTokensForProposition, candidateTokens);
  if (!evidenceIndexes) return false;
  const matchedCandidateIndexes = new Set(evidenceIndexes);
  const unresolvedCandidateTokens = candidateTokens.filter((_, index) => !matchedCandidateIndexes.has(index));
  if (unresolvedCandidateTokens.length === 0) return false;
  if (
    unresolvedCandidateTokens.length > 4 ||
    unresolvedCandidateTokens.some(
      (token) =>
        (token.length > 4 && /(?:ed|ing|ly)$/.test(token)) ||
        /^(?:been|broken|done|found|gone|known|lost|seen|stolen|taken|torn|written|yesterday|today|tonight|tomorrow)$/.test(
          token,
        ),
    )
  ) {
    return false;
  }
  const resolutionWords = resolutionContext.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  for (let start = 0; start <= resolutionWords.length - unresolvedCandidateTokens.length; start += 1) {
    if (
      unresolvedCandidateTokens.every((candidateToken, offset) =>
        surfaceTokensMatch(candidateToken, resolutionWords[start + offset] ?? ""),
      )
    ) {
      return true;
    }
  }
  return false;
}

function preferenceRequestEquivalent(
  candidateTokens: string[],
  evidenceTokensForProposition: string[],
  evidence: string,
): boolean {
  const preferenceIndex = candidateTokens.findIndex((token) => /^prefer/.test(token));
  if (preferenceIndex < 0 || !/\bplease\b/i.test(evidence)) return false;
  const normalizedCandidate = candidateTokens
    .filter((token, index) => index <= preferenceIndex || token !== "kept")
    .map((token, index) => (index === preferenceIndex ? "keep" : token));
  return (
    normalizedCandidate.length === evidenceTokensForProposition.length &&
    normalizedCandidate.every((token, index) => surfaceTokensMatch(token, evidenceTokensForProposition[index] ?? ""))
  );
}

const COMMITMENT_CONTENT_TOKEN =
  /^(?:promise[ds]?|commit(?:s|ted)?|vow(?:s|ed)?|pledge[ds]?|swear(?:s)?|swore|agree[ds]?)$/i;

function directCommitmentEquivalent(
  candidate: string,
  evidence: string,
  candidateTokens: string[],
  evidenceTokensForProposition: string[],
): boolean {
  if (!/\b(?:promised|committed|vowed|pledged|swore|agreed)\b/i.test(candidate)) return false;
  if (!hasCommitmentActEvidence(evidence)) return false;
  const evidenceClaimTokens = evidenceTokensForProposition.filter((token) => !COMMITMENT_CONTENT_TOKEN.test(token));
  return (
    candidateTokens.length === evidenceClaimTokens.length &&
    candidateTokens.every((token, index) => surfaceTokensMatch(token, evidenceClaimTokens[index] ?? ""))
  );
}

const CONDITION_MARKERS = new Set(["if", "unless", "when", "provided", "assuming"]);

function conditionBindings(value: string, ignoredSpeakerTokens: Set<string>): string[] {
  const words = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const bindings: string[] = [];
  let materialTokenCount = 0;
  for (const word of words) {
    if (CONDITION_MARKERS.has(word)) {
      bindings.push(`${word}:${materialTokenCount}`);
      continue;
    }
    if (
      word.length < 3 ||
      word === "one" ||
      word === "single" ||
      ignoredSpeakerTokens.has(word) ||
      EVIDENCE_STOP_WORDS.has(word) ||
      PROPOSITION_FILLER_WORDS.has(word)
    ) {
      continue;
    }
    materialTokenCount += 1;
  }
  return bindings;
}

function propositionSupported(
  candidate: string,
  evidence: string,
  ignoredSpeakerTokens: Set<string>,
  resolutionContext: string,
  evidenceSpeakerLabel: string,
): boolean {
  if (hasNegativePolarity(candidate) !== hasNegativePolarity(evidence)) return false;
  if (materialModality(candidate) !== materialModality(evidence)) return false;
  const candidateConditions = conditionBindings(candidate, ignoredSpeakerTokens);
  const evidenceConditions = conditionBindings(evidence, ignoredSpeakerTokens);
  if (candidateConditions.join("\u0000") !== evidenceConditions.join("\u0000")) return false;
  const activePassiveParaphrase = firstPersonActivePassiveParaphrase(candidate, evidence, evidenceSpeakerLabel);
  const candidateCopula = /\b(?:was|were)\b/i.test(candidate)
    ? "past"
    : /\b(?:am|is|are)\b/i.test(candidate)
      ? "present"
      : "";
  const evidenceCopula = /\b(?:was|were)\b/i.test(evidence)
    ? "past"
    : /\b(?:am|is|are)\b/i.test(evidence)
      ? "present"
      : "";
  if (candidateCopula !== evidenceCopula && !activePassiveParaphrase) return false;
  const candidateReportingAct = propositionReportingFrame(candidate, ignoredSpeakerTokens);
  const evidenceReportingAct = propositionReportingFrame(evidence, ignoredSpeakerTokens);
  if (evidenceReportingAct !== null && evidenceReportingAct !== candidateReportingAct) return false;
  const namingParaphrase = possessiveCopularNamingParaphrase(candidate, evidence);
  const candidateTokens = propositionContentTokens(candidate, ignoredSpeakerTokens);
  const evidenceTokensForProposition = propositionContentTokens(
    evidence,
    ignoredSpeakerTokens,
    evidenceSpeakerLabel,
    candidateReportingAct !== null,
  );
  if (namingParaphrase) {
    const speakerTokens = evidenceSpeakerLabel.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const alreadyContainsSpeaker = evidenceTokensForProposition.some((_token, start) =>
      speakerTokens.every((token, offset) => evidenceTokensForProposition[start + offset] === token),
    );
    if (!alreadyContainsSpeaker) {
      evidenceTokensForProposition.unshift(...speakerTokens);
    }
  }
  if (candidateTokens.length === 0) return true;
  if (/\bit\b/i.test(evidence)) {
    return unresolvedReferenceSupported(candidate, candidateTokens, evidenceTokensForProposition, resolutionContext);
  }
  if (namingParaphrase && sameSurfaceTokenMultiset(candidateTokens, evidenceTokensForProposition)) {
    return true;
  }
  if (activePassiveParaphrase && sameSurfaceTokenMultisetIgnoringTense(candidateTokens, evidenceTokensForProposition)) {
    return true;
  }
  if (preferenceRequestEquivalent(candidateTokens, evidenceTokensForProposition, evidence)) return true;
  const matchIndexes = orderedSurfaceMatchIndexes(candidateTokens, evidenceTokensForProposition, candidate, evidence);
  if (!matchIndexes) return false;
  if (directCommitmentEquivalent(candidate, evidence, candidateTokens, evidenceTokensForProposition)) return true;
  return orderedSurfaceMatchIndexes(evidenceTokensForProposition, candidateTokens, evidence, candidate) !== null;
}

function evidencePolarityPreserved(
  content: string,
  evidenceMessages: CanonicalConsequenceSourceMessage[],
  ignoredSpeakerTokens: Set<string>,
  referenceMessages: CanonicalConsequenceSourceMessage[],
): boolean {
  const resolutionContext = [...evidenceMessages, ...referenceMessages].map((message) => message.content).join(" ");
  const evidencePropositionList = evidenceMessages.flatMap((message) =>
    evidencePropositions(message.content).map((content) => ({ content, speakerLabel: message.speakerLabel })),
  );
  return evidencePropositions(content).every((candidateProposition) =>
    evidencePropositionList.some((evidenceProposition) =>
      propositionSupported(
        candidateProposition,
        evidenceProposition.content,
        ignoredSpeakerTokens,
        resolutionContext,
        evidenceProposition.speakerLabel,
      ),
    ),
  );
}

function specificityComparisonTokens(content: string): Set<string> {
  const tokens = evidenceTokens(content);
  tokens.delete("one");
  tokens.delete("single");
  return tokens;
}

function specificityClauseMatchesCandidate(sourceClause: string, candidateClause: string): boolean {
  const sourceTokens = specificityComparisonTokens(sourceClause);
  const candidateTokens = specificityComparisonTokens(candidateClause);
  const overlap = [...candidateTokens].filter((token) => sourceTokens.has(token)).length;
  return overlap >= 2;
}

const NOMINAL_SCOPE_DETERMINERS = new Set(["a", "an", "one", "single", "that", "the", "this"]);
const SINGULAR_AGREEMENT = new Set(["does", "has", "is", "was"]);
const IRREGULAR_PLURAL_TO_SINGULAR = new Map([
  ["children", "child"],
  ["feet", "foot"],
  ["geese", "goose"],
  ["men", "man"],
  ["mice", "mouse"],
  ["oxen", "ox"],
  ["people", "person"],
  ["teeth", "tooth"],
  ["women", "woman"],
]);
const SAME_FORM_PLURALS = new Set(["deer", "fish", "series", "sheep", "species"]);
const PLURAL_AGREEMENT = new Set(["are", "do", "have", "were"]);
const PLURAL_AGREEMENT_FOR_SINGULAR = new Map<string, string>([
  ["does", "do"],
  ["has", "have"],
  ["is", "are"],
  ["was", "were"],
]);

function candidateSingularForms(word: string): string[] {
  const irregular = IRREGULAR_PLURAL_TO_SINGULAR.get(word);
  if (irregular) return [irregular];
  if (word.length > 4 && word.endsWith("ies")) return [`${word.slice(0, -3)}y`];
  if (/(?:ches|shes|sses|xes|zes)$/.test(word)) return [word.slice(0, -2)];
  if (word.length > 4 && word.endsWith("ves")) {
    const stem = word.slice(0, -3);
    return [`${stem}f`, `${stem}fe`];
  }
  return word.length > 4 && word.endsWith("s") ? [word.slice(0, -1)] : [];
}

function thirdPersonAgreementBases(word: string): string[] {
  if (word.length > 4 && word.endsWith("ies")) return [`${word.slice(0, -3)}y`];
  if (/(?:ches|shes|sses|xes|zes|oes)$/.test(word)) return [word.slice(0, -2)];
  return word.length > 4 && word.endsWith("s") ? [word.slice(0, -1)] : [];
}

function broadensSingularEvidence(sourceClause: string, candidateClause: string): boolean {
  const sourceWordList = sourceClause.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const scopedSingularNouns = new Set(
    sourceWordList.filter((_word, index) => {
      const precedingWords = sourceWordList.slice(Math.max(0, index - 2), index);
      return (
        NOMINAL_SCOPE_DETERMINERS.has(precedingWords[0] ?? "") ||
        NOMINAL_SCOPE_DETERMINERS.has(precedingWords[1] ?? "") ||
        SINGULAR_AGREEMENT.has(sourceWordList[index + 1] ?? "")
      );
    }),
  );
  const sourceWords = new Set(sourceWordList);
  const candidateWords: string[] = candidateClause.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (
    sourceWordList.some(
      (sourceWord) =>
        !candidateWords.includes(sourceWord) &&
        thirdPersonAgreementBases(sourceWord).some((base) => candidateWords.includes(base)),
    )
  ) {
    return true;
  }
  if (
    [...PLURAL_AGREEMENT_FOR_SINGULAR].some(
      ([singular, plural]) =>
        sourceWords.has(singular) && !candidateWords.includes(singular) && candidateWords.includes(plural),
    )
  ) {
    return true;
  }
  return candidateWords.some((word, index) => {
    if (
      SAME_FORM_PLURALS.has(word) &&
      scopedSingularNouns.has(word) &&
      candidateWords.slice(index + 1, index + 4).some((followingWord) => PLURAL_AGREEMENT.has(followingWord))
    )
      return true;
    return !sourceWords.has(word) && candidateSingularForms(word).some((singular) => scopedSingularNouns.has(singular));
  });
}

const FINITE_CLAUSE_MARKERS = new Set([
  "are",
  "can",
  "could",
  "did",
  "do",
  "does",
  "had",
  "has",
  "have",
  "is",
  "may",
  "might",
  "must",
  "shall",
  "should",
  "was",
  "were",
  "will",
  "would",
]);
const CLEAR_CLAUSE_SUBJECTS = new Set([
  "a",
  "an",
  "he",
  "her",
  "his",
  "i",
  "it",
  "my",
  "our",
  "she",
  "the",
  "their",
  "they",
  "we",
  "you",
  "your",
]);

function thatStartsClearFiniteClause(content: string, afterThat: number): boolean {
  const words =
    content
      .slice(afterThat)
      .trimStart()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const finiteIndex = words.slice(0, 4).findIndex((word) => FINITE_CLAUSE_MARKERS.has(word.toLowerCase()));
  if (finiteIndex === 0) return true;
  if (finiteIndex < 1) return false;
  const firstWord = words[0] ?? "";
  const normalizedFirst = firstWord.toLowerCase();
  return (
    CLEAR_CLAUSE_SUBJECTS.has(normalizedFirst) ||
    /^\p{Lu}/u.test(firstWord) ||
    (normalizedFirst.endsWith("s") && /^(?:are|do|have|were)$/.test(words[finiteIndex]?.toLowerCase() ?? ""))
  );
}

interface SpecificityBinding {
  anchor: string | null;
  kind: "singular" | "demonstrative";
  tokens: Set<string>;
}

function specificityBindings(content: string): SpecificityBinding[] {
  const words = [...content.matchAll(/[\p{L}\p{N}]+/gu)];
  const bindings: SpecificityBinding[] = [];
  for (const [index, match] of words.entries()) {
    const marker = match[0].toLowerCase();
    let kind: SpecificityBinding["kind"] | null = null;
    const followingWords = words.slice(index + 1);
    const articleIntroducesSingularScope =
      marker === "a" ||
      marker === "an" ||
      (marker === "the" &&
        followingWords.slice(0, 5).some((wordMatch) => SINGULAR_AGREEMENT.has(wordMatch[0].toLowerCase())));
    if (articleIntroducesSingularScope || marker === "one" || marker === "single") kind = "singular";
    if (marker === "this") kind = "demonstrative";
    if (marker === "that" && !thatStartsClearFiniteClause(content, match.index + match[0].length)) {
      kind = "demonstrative";
    }
    if (!kind) continue;
    const orderedTokens = followingWords
      .map((wordMatch) => evidenceToken(wordMatch[0].toLowerCase()))
      .filter((token) => token.length >= 3 && token !== "one" && token !== "single" && !EVIDENCE_STOP_WORDS.has(token))
      .slice(0, 5);
    bindings.push({ anchor: orderedTokens.at(-1) ?? null, kind, tokens: new Set(orderedTokens) });
  }
  return bindings;
}

function specificityBindingSupported(source: SpecificityBinding, candidates: SpecificityBinding[]): boolean {
  return candidates.some((candidate) => {
    if (candidate.kind !== source.kind || source.tokens.size === 0 || candidate.tokens.size === 0) return false;
    if (candidate.anchor !== source.anchor) return false;
    return [...source.tokens].every((token) => candidate.tokens.has(token));
  });
}

function evidenceSpecificityPreserved(content: string, evidenceMessages: CanonicalConsequenceSourceMessage[]): boolean {
  const candidateClauses = evidenceClauses(content);
  for (const sourceClause of evidenceMessages.flatMap((message) => evidenceClauses(message.content))) {
    const sourceBindings = specificityBindings(sourceClause);
    for (const candidateClause of candidateClauses) {
      if (!specificityClauseMatchesCandidate(sourceClause, candidateClause)) continue;
      if (broadensSingularEvidence(sourceClause, candidateClause)) return false;
      const candidateBindings = specificityBindings(candidateClause);
      if (sourceBindings.some((binding) => !specificityBindingSupported(binding, candidateBindings))) return false;
    }
  }
  return true;
}

export function contentSupportedByEvidence(content: string, messages: CanonicalConsequenceSourceMessage[]): boolean {
  const contentTokens = evidenceTokens(content);
  const sourceTokens = evidenceTokens(
    messages.map((message) => `${message.speakerLabel} ${message.content}`).join(" "),
  );
  const overlap = [...contentTokens].filter((token) => sourceTokens.has(token)).length;
  return overlap >= 2;
}

function evidenceSupportsKind(
  kind: MemoryKind,
  evidence: CanonicalConsequenceEvidence,
  messages: CanonicalConsequenceSourceMessage[],
): boolean {
  if (kind === "fact" || kind === "preference" || kind === "contradiction") {
    return evidence === "direct_user_assertion" && messages.every((message) => message.role === "user");
  }
  if (kind === "promise") return evidence === "explicit_promise" || evidence === "explicit_exchange";
  if (kind === "scene_event" || kind === "plot_state") {
    return evidence === "explicit_screen_event" || evidence === "explicit_exchange";
  }
  if (kind === "relationship_state") {
    return (
      (evidence === "direct_user_assertion" && messages.every((message) => message.role === "user")) ||
      evidence === "explicit_exchange"
    );
  }
  return false;
}

type ScreenedConsequence = {
  memory: CanonicalMemoryInput;
  verify: boolean;
  sourceRows: CanonicalConsequenceSourceMessage[];
  referenceRows: CanonicalConsequenceSourceMessage[];
};

// Wording and format slips the model can fix without changing a claim. Every other failure is final.
type CorrectableCandidateProblem = AutomaticCaptureMemoryFailure | "invalid_confidence" | "evidence_mismatch";

type CorrectableCandidate = {
  candidate: AutomaticMemoryCandidate;
  problems: CorrectableCandidateProblem[];
  sourceRows: CanonicalConsequenceSourceMessage[];
  referenceRows: CanonicalConsequenceSourceMessage[];
};

type CandidateScreen =
  | { status: "accepted"; entry: ScreenedConsequence }
  | { status: "correctable"; correctable: CorrectableCandidate }
  | { status: "rejected"; reason: CaptureSkipReason };

function substanceFailure(input: {
  kind: MemoryKind | null;
  content: string;
  evidence: CanonicalConsequenceEvidence | null;
  evidenceIds: string[];
  referenceIds: string[];
  evidenceMessages: CanonicalConsequenceSourceMessage[];
  referenceMessages: CanonicalConsequenceSourceMessage[];
  supersedesMemoryId: string | null;
  eligibleIds: ReadonlySet<string>;
}): CaptureSkipReason | null {
  if (!input.kind) return "unknown_kind";
  if (!input.content) return "empty_content";
  if (input.content.length > MAX_CONSEQUENCE_CONTENT_LENGTH) return "too_long";
  if (!input.evidence) return "unknown_evidence";
  if (input.evidenceIds.length === 0) return "no_source_rows";
  if (input.evidenceMessages.length !== input.evidenceIds.length) return "unknown_source_row";
  if (input.referenceMessages.length !== input.referenceIds.length) return "unknown_reference_row";
  if (!evidenceSupportsKind(input.kind, input.evidence, input.evidenceMessages)) return "evidence_mismatch";
  if (
    !contentSupportedByEvidence(input.content, input.evidenceMessages) ||
    !contentSupportedByEvidence(input.content, [...input.evidenceMessages, ...input.referenceMessages])
  ) {
    return "not_in_cited_rows";
  }
  if (input.supersedesMemoryId !== null && !input.eligibleIds.has(input.supersedesMemoryId)) {
    return "unknown_supersedes";
  }
  return null;
}

const CANDIDATE_CORRECTIONS: Record<CorrectableCandidateProblem, string> = {
  third_person_personal_pronoun:
    "It uses a third-person personal pronoun. Replace each one with the name of the person or thing it refers to in the rows.",
  generic_speaker_label: "It uses User, character, or assistant as a name. Use the speaker's name from the rows.",
  unresolved_opening_reference: "It opens with a pronoun or with this or that. Open with the subject's name instead.",
  dangling_topic_reference: "It talks about an unnamed it, this, or that. Name the topic from the source rows.",
  invalid_confidence: "Its confidence is not a number from 0 to 1. Give a number such as 0.9.",
  evidence_mismatch:
    "Its kind and evidence do not fit its cited rows. A fact, preference, or contradiction about the user is direct_user_assertion and cites only the user's rows; a promise is explicit_promise or explicit_exchange; a scene_event or plot_state is explicit_screen_event or explicit_exchange; a relationship_state is explicit_exchange, or direct_user_assertion citing only the user's rows. Return the kind, evidence, and sourceMessageIds that fit. You may drop cited rows but never add one.",
};

// A candidate that could not be corrected keeps the reason of its first unfixed problem.
function uncorrectedReason(problems: CorrectableCandidateProblem[]): CaptureSkipReason {
  return problems.includes("evidence_mismatch") ? "evidence_mismatch" : "wording_uncorrected";
}

function screenConsequenceCandidate(
  candidate: AutomaticMemoryCandidate,
  request: CanonicalConsequenceExtractionRequest,
  sourceById: ReadonlyMap<string, CanonicalConsequenceSourceMessage>,
  referenceById: ReadonlyMap<string, CanonicalConsequenceSourceMessage>,
  eligibleIds: ReadonlySet<string>,
): CandidateScreen {
  const kind = consequenceKind(candidate);
  const content = readString(candidate.content).trim();
  const confidence =
    typeof candidate.confidence === "number" && Number.isFinite(candidate.confidence)
      ? candidate.confidence
      : Number.NaN;
  const evidence = validConsequenceEvidence(candidate.evidence);
  const evidenceIds = Array.from(new Set(readStringArray(candidate.sourceMessageIds)));
  const referenceIds = Array.from(new Set(readStringArray(candidate.referenceMessageIds)));
  const evidenceMessages = evidenceIds
    .map((id) => sourceById.get(id))
    .filter((message): message is CanonicalConsequenceSourceMessage => message !== undefined);
  const referenceMessages = referenceIds
    .map((id) => referenceById.get(id))
    .filter((message): message is CanonicalConsequenceSourceMessage => message !== undefined);
  const supersedesMemoryId = readString(candidate.supersedesMemoryId).trim() || null;
  const failure = substanceFailure({
    kind,
    content,
    evidence,
    evidenceIds,
    referenceIds,
    evidenceMessages,
    referenceMessages,
    supersedesMemoryId,
    eligibleIds,
  });
  // A kind and evidence pair that does not fit its rows is a label slip, not a wrong claim: the
  // model may relabel it once, and the relabeled memory is screened again and always verified.
  const labelSlip = failure === "evidence_mismatch" && kind !== null && evidence !== null;
  if ((failure && !labelSlip) || !kind || !evidence) return { status: "rejected", reason: failure ?? "unknown_kind" };
  const wordingFailure = automaticCaptureMemoryFailure(content);
  const problems: CorrectableCandidateProblem[] = labelSlip ? ["evidence_mismatch"] : [];
  if (wordingFailure) problems.push(wordingFailure);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) problems.push("invalid_confidence");
  if (problems.length > 0) {
    return {
      status: "correctable",
      correctable: { candidate, problems, sourceRows: evidenceMessages, referenceRows: referenceMessages },
    };
  }
  // The surface checks only pass near-verbatim restatements; a faithful summary of casual chat
  // text fails them, so it goes to the model verifier instead of being dropped.
  const verify =
    !evidencePolarityPreserved(content, evidenceMessages, knownSpeakerTokens(request), referenceMessages) ||
    !namedReportingClausesSupportedByEvidence(content, evidenceMessages, request) ||
    !evidenceSpecificityPreserved(content, evidenceMessages);
  const latestEvidence = evidenceMessages
    .map((message) => message.createdAt)
    .filter(Boolean)
    .sort()
    .at(-1);
  return {
    status: "accepted",
    entry: {
      verify,
      sourceRows: evidenceMessages,
      referenceRows: referenceMessages,
      memory: {
        kind,
        status: confidence >= ACTIVE_CONFIDENCE_THRESHOLD ? "active" : "stale",
        scope: request.scope,
        content,
        confidence,
        provenance: {
          sourceChatId: request.chatId,
          messageIds: Array.from(new Set([...evidenceIds, ...referenceIds])),
          characterId: request.activeCharacterId,
          timestamp: latestEvidence || null,
        },
        title: null,
        tags: ["automatic", "consequence", kind],
        supersedesMemoryId,
        payload: {
          automatic: true,
          captureVersion: request.version,
          captureJobId: request.jobId,
          evidence,
          mode: request.mode,
          sourceMessageIds: evidenceIds,
          referenceMessageIds: referenceIds,
          ...capturedLifespan({
            lifespan: candidate.lifespan,
            expiresOn: candidate.expiresOn,
            saidAt: latestEvidence,
            timeZone: request.timeZone,
            realDates: usesRealDates(request.mode),
          }),
        },
      },
    },
  };
}

export async function extractCanonicalMemoryConsequences(input: {
  llm: LlmGateway;
  request: CanonicalConsequenceExtractionRequest;
  signal?: AbortSignal;
}): Promise<CanonicalConsequenceExtractionResult> {
  const { request } = input;
  const raw = await input.llm.complete(
    {
      connectionId: request.connectionId,
      model: request.model ?? undefined,
      messages: [
        {
          role: "system",
          content: "You extract durable canonical consequences. Return strict JSON only and never invent evidence.",
        },
        { role: "user", content: consequenceExtractionPrompt(request) },
      ],
      parameters: { temperature: 0, maxTokens: 1_100 },
    },
    input.signal,
  );
  const parsed = extractJsonObject(raw);
  const skipped: CaptureSkip[] = [];
  const proposed: unknown[] = Array.isArray(parsed.memories) ? parsed.memories : [];
  // An object without a memories list is a broken reply, not "nothing worth saving".
  if (!Array.isArray(parsed.memories)) skipped.push(captureSkip("malformed_response"));
  const recordCandidates = proposed.filter(isRecord) as AutomaticMemoryCandidate[];
  for (let index = recordCandidates.length; index < proposed.length; index += 1) {
    skipped.push(captureSkip("malformed_candidate"));
  }
  const rawCandidates = recordCandidates.slice(0, MAX_CAPTURED_MEMORIES);
  for (const candidate of recordCandidates.slice(MAX_CAPTURED_MEMORIES)) {
    skipped.push(captureSkip("over_limit", candidate));
  }
  const sourceById = new Map(request.sourceMessages.map((message) => [message.id, message]));
  const referenceById = new Map(request.referenceMessages.map((message) => [message.id, message]));
  const eligibleIds = new Set(
    request.eligibleMemories
      .filter(canonicalMemoryEligibleForConsequences)
      .filter((memory) => memory.status === "active")
      .map((memory) => memory.id),
  );
  const screen = (candidate: AutomaticMemoryCandidate) =>
    screenConsequenceCandidate(candidate, request, sourceById, referenceById, eligibleIds);

  const accepted: ScreenedConsequence[] = [];
  const correctable: CorrectableCandidate[] = [];
  const corrected = new Set<ScreenedConsequence>();
  for (const candidate of rawCandidates) {
    const screened = screen(candidate);
    if (screened.status === "accepted") accepted.push(screened.entry);
    if (screened.status === "correctable") correctable.push(screened.correctable);
    if (screened.status === "rejected") skipped.push(captureSkip(screened.reason, candidate));
  }
  if (correctable.length > 0) {
    const corrections = await correctMemoryCandidates(input, correctable);
    for (const [index, entry] of correctable.entries()) {
      const correction = corrections.get(index);
      if (!correction) {
        skipped.push(captureSkip(uncorrectedReason(entry.problems), entry.candidate));
        continue;
      }
      const correctedCandidate = { ...entry.candidate, ...correction };
      if (relabelEscapesUserAssertion(entry.candidate, correctedCandidate, request)) {
        skipped.push(captureSkip("evidence_mismatch", correctedCandidate, true));
        continue;
      }
      const screened = screen(correctedCandidate);
      if (screened.status === "accepted") {
        // A corrected sentence is new model wording, so the verifier always judges it.
        const correctedEntry = { ...screened.entry, verify: true };
        corrected.add(correctedEntry);
        accepted.push(correctedEntry);
      } else {
        const reason =
          screened.status === "rejected" ? screened.reason : uncorrectedReason(screened.correctable.problems);
        skipped.push(captureSkip(reason, correctedCandidate, true));
      }
    }
  }

  const pending = accepted.filter((entry) => entry.verify);
  const verification = pending.length > 0 ? await verifyMemoryFidelity(input, pending) : null;
  const kept: ScreenedConsequence[] = [];
  for (const entry of accepted) {
    if (!entry.verify || verification?.faithful.has(pending.indexOf(entry))) {
      kept.push(entry);
      continue;
    }
    const reason = verification?.usable === false ? "verifier_unusable" : "verifier_rejected";
    skipped.push(captureSkip(reason, entry.memory, corrected.has(entry)));
  }
  const candidates = kept.map((entry) => entry.memory);
  return {
    candidates,
    skippedCount: skipped.length,
    skipped,
    proposedCount: proposed.length,
    correctedCount: kept.filter((entry) => corrected.has(entry)).length,
  };
}

type CandidateCorrection = {
  content: unknown;
  confidence: unknown;
  kind?: unknown;
  evidence?: unknown;
  sourceMessageIds?: string[];
};

const USER_ASSERTION_KINDS = new Set<MemoryKind>(["fact", "preference", "contradiction"]);

// A fact or preference about the user must come from the user's own rows. A relabel must not turn
// one into another kind, which would let someone else's claim about the user in as canon.
function relabelEscapesUserAssertion(
  original: AutomaticMemoryCandidate,
  relabeled: AutomaticMemoryCandidate,
  request: CanonicalConsequenceExtractionRequest,
): boolean {
  const from = consequenceKind(original);
  const to = consequenceKind(relabeled);
  if (!from || !USER_ASSERTION_KINDS.has(from) || (to && USER_ASSERTION_KINDS.has(to))) return false;
  const userTokens = (request.userLabel.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (token) => token !== "user",
  );
  const contentTokens = new Set(
    readString(relabeled.content)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [],
  );
  return userTokens.length === 0 || userTokens.some((token) => contentTokens.has(token));
}

// A relabel may change kind and evidence and may drop cited source rows, never add one.
function relabeledFields(
  correction: Record<string, unknown>,
  candidate: AutomaticMemoryCandidate,
): Pick<CandidateCorrection, "kind" | "evidence" | "sourceMessageIds"> {
  const cited = new Set(readStringArray(candidate.sourceMessageIds));
  const fields: Pick<CandidateCorrection, "kind" | "evidence" | "sourceMessageIds"> = {};
  if (correction.kind !== undefined) fields.kind = correction.kind;
  if (correction.evidence !== undefined) fields.evidence = correction.evidence;
  if (Array.isArray(correction.sourceMessageIds)) {
    fields.sourceMessageIds = readStringArray(correction.sourceMessageIds).filter((id) => cited.has(id));
  }
  return fields;
}

// One batched call fixes the wording and format slips screening found. A correction may change only
// content and confidence, plus kind, evidence, and a narrower set of cited rows for a label slip; it is
// screened again and verified, and a missing correction stays dropped.
async function correctMemoryCandidates(
  input: { llm: LlmGateway; request: CanonicalConsequenceExtractionRequest; signal?: AbortSignal },
  pending: CorrectableCandidate[],
): Promise<Map<number, CandidateCorrection>> {
  const { request } = input;
  const row = (label: string, message: CanonicalConsequenceSourceMessage) =>
    `  ${label} ${message.id} | ${message.role} | ${message.speakerLabel} | ${message.content}`;
  const items = pending
    .map((entry, index) =>
      [
        `Candidate ${index} (${readString(entry.candidate.kind)}): ${readString(entry.candidate.content)}`,
        `  confidence: ${JSON.stringify(entry.candidate.confidence ?? null)}`,
        ...(entry.problems.includes("evidence_mismatch")
          ? [`  evidence: ${JSON.stringify(entry.candidate.evidence ?? null)}`]
          : []),
        ...entry.problems.map((problem) => `  problem: ${CANDIDATE_CORRECTIONS[problem]}`),
        ...entry.sourceRows.map((message) => row("source", message)),
        ...entry.referenceRows.map((message) => row("reference", message)),
      ].join("\n"),
    )
    .join("\n\n");
  const raw = await input.llm.complete(
    {
      connectionId: request.connectionId,
      model: request.model ?? undefined,
      messages: [
        { role: "system", content: "You correct the wording of saved memories. Return strict JSON only." },
        {
          role: "user",
          content: [
            "Each candidate memory below breaks a wording or format rule. Fix only the listed problems.",
            "Keep every claim, condition, and speaker exactly as written; do not add, drop, or change any fact.",
            `The user identity is ${request.userLabel}.`,
            'Return JSON only: {"corrections":[{"index":0,"content":"...","confidence":0.9}]} with one correction per candidate.',
            "For a kind and evidence problem, also return kind, evidence, and sourceMessageIds in that correction.",
            items,
          ].join("\n"),
        },
      ],
      parameters: { temperature: 0, maxTokens: 900 },
    },
    input.signal,
  );
  const parsed = extractJsonObject(raw);
  const corrections = new Map<number, CandidateCorrection>();
  for (const correction of Array.isArray(parsed.corrections) ? parsed.corrections : []) {
    if (!isRecord(correction) || !Number.isInteger(correction.index)) continue;
    const index = correction.index as number;
    if (index < 0 || index >= pending.length || corrections.has(index)) continue;
    const relabel = pending[index]!.problems.includes("evidence_mismatch");
    corrections.set(index, {
      content: correction.content,
      confidence: correction.confidence,
      ...(relabel ? relabeledFields(correction, pending[index]!.candidate) : {}),
    });
  }
  return corrections;
}

// One batched call judges every candidate that failed the surface checks against its cited rows.
// Only an explicit faithful verdict keeps a candidate. A verdict set that does not give exactly one
// boolean per candidate rejects every candidate (usable: false), and a provider failure propagates so
// the job retries.
async function verifyMemoryFidelity(
  input: { llm: LlmGateway; request: CanonicalConsequenceExtractionRequest; signal?: AbortSignal },
  pending: Array<{
    memory: CanonicalMemoryInput;
    sourceRows: CanonicalConsequenceSourceMessage[];
    referenceRows: CanonicalConsequenceSourceMessage[];
  }>,
): Promise<{ faithful: Set<number>; usable: boolean }> {
  const { request } = input;
  const row = (label: string, message: CanonicalConsequenceSourceMessage) =>
    `  ${label} ${message.id} | ${message.role} | ${message.speakerLabel} | ${message.content}`;
  const items = pending
    .map((entry, index) =>
      [
        `Candidate ${index} (${entry.memory.kind}): ${entry.memory.content}`,
        ...entry.sourceRows.map((message) => row("source", message)),
        ...entry.referenceRows.map((message) => row("reference (identity only)", message)),
      ].join("\n"),
    )
    .join("\n\n");
  const raw = await input.llm.complete(
    {
      connectionId: request.connectionId,
      model: request.model ?? undefined,
      messages: [
        {
          role: "system",
          content: "You verify saved memories against the chat rows they cite. Return strict JSON only.",
        },
        {
          role: "user",
          content: [
            "Each candidate memory summarizes its cited rows. A summary may paraphrase, fix typos, and replace I or my with the speaker's name.",
            "Mark a candidate faithful only if every claim in it is stated by its source rows and it follows every rule below. Reference rows may only identify who or what a bare name or pronoun means; they never support a claim.",
            `The user identity is ${request.userLabel}.`,
            ...MEMORY_FIDELITY_RULES,
            ...addresseeRules(request),
            'Return JSON only: {"verdicts":[{"index":0,"faithful":true}]} with one verdict per candidate.',
            items,
          ].join("\n"),
        },
      ],
      parameters: { temperature: 0, maxTokens: 600 },
    },
    input.signal,
  );
  const parsed = extractJsonObject(raw);
  const verdicts = Array.isArray(parsed.verdicts) ? parsed.verdicts : [];
  const byIndex = new Map<number, boolean>();
  for (const verdict of verdicts) {
    if (
      !isRecord(verdict) ||
      typeof verdict.faithful !== "boolean" ||
      !Number.isInteger(verdict.index) ||
      (verdict.index as number) < 0 ||
      (verdict.index as number) >= pending.length ||
      byIndex.has(verdict.index as number)
    ) {
      return { faithful: new Set(), usable: false };
    }
    byIndex.set(verdict.index as number, verdict.faithful);
  }
  if (byIndex.size !== pending.length) return { faithful: new Set(), usable: false };
  return { faithful: new Set([...byIndex].filter(([, faithful]) => faithful).map(([index]) => index)), usable: true };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)?.[1]?.trim();
  const body = fenced || trimmed;
  try {
    const parsed = JSON.parse(body);
    if (isRecord(parsed)) return parsed;
  } catch {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(body.slice(start, end + 1));
      if (isRecord(parsed)) return parsed;
    }
  }
  throw new Error("Automatic memory extraction did not return a JSON object");
}
