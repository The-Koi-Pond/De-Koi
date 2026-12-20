import type { CanonicalMemoryRecord } from "../contracts/types/memory";
import { formatZonedDate, startOfZonedDay } from "../shared/time/timezone";
import { isRecord } from "../shared/value-readers";

/**
 * How long an automatic memory stays true.
 * - `lasting`: until something changes it. Also every memory saved before lifespans existed.
 * - `dated`: through a real calendar date (`expiresOn`) and the day after it.
 * - `passing`: a moment. It stays in the chats it came from and expires after PASSING_MEMORY_DAYS.
 *
 * Lives in the memory payload as `lifespan`, `expiresAt` (the instant it expires), `saidOn`, and `expiresOn`.
 */
export type MemoryLifespan = "lasting" | "dated" | "passing";

type LifespanPayload = {
  lifespan: MemoryLifespan;
  expiresAt?: string;
  saidOn?: string;
  expiresOn?: string;
};

const PASSING_MEMORY_DAYS = 3;
const DAY_MS = 86_400_000;
/** Days after `expiresOn` a dated memory is still worth recalling. */
const DATED_GRACE_DAYS = 1;
const EXPIRED_REASON = "expired";
const LIFESPAN_KEYS = ["lifespan", "expiresAt", "saidOn", "expiresOn", "lifespanSource"] as const;
const PROTECTED_TAGS = new Set(["manual", "imported", "correction"]);

type LifespanMemory = Pick<CanonicalMemoryRecord, "status" | "tags" | "payload" | "provenance">;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function payloadOf(memory: Pick<LifespanMemory, "payload">): Record<string, unknown> {
  return isRecord(memory.payload) ? memory.payload : {};
}

/** The payload's own label, ignoring who may have protected the memory since. Anything unclear is lasting. */
function labeledLifespan(payload: Record<string, unknown>): MemoryLifespan {
  const lifespan = payload.lifespan;
  if (lifespan !== "dated" && lifespan !== "passing") return "lasting";
  return Number.isFinite(Date.parse(text(payload.expiresAt))) ? lifespan : "lasting";
}

/** Pinned, manual, edited, corrected and imported memories never expire. */
function isProtected(memory: LifespanMemory): boolean {
  const payload = payloadOf(memory);
  return (
    memory.status === "pinned" ||
    payload.automatic !== true ||
    payload.userEdited === true ||
    text(payload.importedFromMemoryId) !== "" ||
    memory.tags.some((tag) => PROTECTED_TAGS.has(tag))
  );
}

/** What applies to this memory now: a protected one is lasting whatever capture labeled it. */
export function memoryLifespan(memory: LifespanMemory): MemoryLifespan {
  return isProtected(memory) ? "lasting" : labeledLifespan(payloadOf(memory));
}

/** An active automatic memory nobody, person or capture, has given a lifespan yet. */
export function isLifespanReviewable(memory: LifespanMemory): boolean {
  const payload = payloadOf(memory);
  return (
    memory.status === "active" &&
    payload.lifespan === undefined &&
    !isProtected(memory) &&
    payload.storyProjectionVersion === undefined
  );
}

/** When the memory expires, as epoch ms; null when it never does. */
export function memoryExpiresAt(memory: LifespanMemory): number | null {
  return memoryLifespan(memory) === "lasting" ? null : Date.parse(text(payloadOf(memory).expiresAt));
}

export function isMemoryExpired(memory: LifespanMemory, now: number): boolean {
  const expiresAt = memoryExpiresAt(memory);
  return expiresAt !== null && expiresAt <= now;
}

/** True once housekeeping has put an expired memory away, or would the next time it runs. */
export function isMemoryShownAsExpired(memory: LifespanMemory, now: number): boolean {
  if (memory.status === "stale") return text(payloadOf(memory).staleReason) === EXPIRED_REASON;
  return memory.status === "active" && isMemoryExpired(memory, now);
}

/** The chats a memory was learned in, newest capture included. */
export function memorySourceChatIds(memory: Pick<LifespanMemory, "payload" | "provenance">): string[] {
  const listed = payloadOf(memory).sourceChatIds;
  const ids = [text(memory.provenance?.sourceChatId), ...(Array.isArray(listed) ? listed.map(text) : [])];
  return [...new Set(ids.filter(Boolean))];
}

/** A passing memory belongs to the chats it came from; every other memory goes wherever its scope goes. */
export function memoryBelongsInChats(memory: LifespanMemory, chatIds: ReadonlySet<string>): boolean {
  if (memoryLifespan(memory) !== "passing") return true;
  const sources = memorySourceChatIds(memory);
  return sources.length === 0 || sources.some((id) => chatIds.has(id));
}

function validCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The lifespan fields for a newly captured memory. A missing, unknown or undatable label is lasting, so a bad
 * label can't lose a real fact.
 */
export function capturedLifespan(input: {
  lifespan: unknown;
  expiresOn: unknown;
  /** When the source message was written. */
  saidAt: string | null | undefined;
  timeZone?: string;
  /** False for story modes, where a date in the text is not a real date. */
  realDates: boolean;
}): LifespanPayload {
  const saidAtMs = Date.parse(input.saidAt ?? "");
  if (!Number.isFinite(saidAtMs)) return { lifespan: "lasting" };
  const saidOn = formatZonedDate(new Date(saidAtMs), input.timeZone);
  if (input.lifespan === "passing") {
    return {
      lifespan: "passing",
      saidOn,
      expiresAt: new Date(saidAtMs + PASSING_MEMORY_DAYS * DAY_MS).toISOString(),
    };
  }
  const expiresOn = text(input.expiresOn);
  if (input.lifespan !== "dated" || !input.realDates || !validCalendarDate(expiresOn) || expiresOn < saidOn) {
    return { lifespan: "lasting" };
  }
  return {
    lifespan: "dated",
    saidOn,
    expiresOn,
    expiresAt: startOfZonedDay(addDays(expiresOn, DATED_GRACE_DAYS + 1), input.timeZone).toISOString(),
  };
}

function withoutLifespan(payload: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...payload };
  for (const key of LIFESPAN_KEYS) delete rest[key];
  if (rest.staleReason === EXPIRED_REASON) delete rest.staleReason;
  return rest;
}

function lifespanFields(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(LIFESPAN_KEYS.flatMap((key) => (key in payload ? [[key, payload[key]]] : [])));
}

/**
 * The payload when a capture says again what a stored memory already says. A stored lasting memory is never
 * shortened, and a passing one that comes up again keeps the later expiry.
 */
export function mergeLifespanPayload(
  existing: Pick<LifespanMemory, "payload" | "status" | "tags" | "provenance"> | null,
  candidatePayload: Record<string, unknown>,
): Record<string, unknown> {
  if (!existing) return { ...candidatePayload };
  const existingPayload = payloadOf(existing);
  const merged = withoutLifespan({ ...existingPayload, ...candidatePayload });
  if (memoryLifespan(existing) === "lasting") {
    const source = existingPayload.lifespanSource;
    return { ...merged, lifespan: "lasting", ...(source === undefined ? {} : { lifespanSource: source }) };
  }
  if (labeledLifespan(candidatePayload) === "lasting") return { ...merged, lifespan: "lasting" };
  const existingIsLater = Date.parse(text(existingPayload.expiresAt)) > Date.parse(text(candidatePayload.expiresAt));
  return { ...merged, ...lifespanFields(existingIsLater ? existingPayload : candidatePayload) };
}

/**
 * Whether a new memory may retire an older one. A memory that expires must not take a lasting one with it; a
 * promise is the exception, because saying it was kept, changed or called off is how it ends.
 */
export function mayRetireMemory(
  candidate: LifespanMemory,
  older: LifespanMemory & Pick<CanonicalMemoryRecord, "kind">,
): boolean {
  return memoryLifespan(candidate) === "lasting" || memoryLifespan(older) !== "lasting" || older.kind === "promise";
}

/** The payload that puts an expired memory away. Nothing is deleted. */
export function expiredMemoryPayload(payload: Record<string, unknown>): Record<string, unknown> {
  return { ...payload, staleReason: EXPIRED_REASON };
}

/** The payload after the user keeps or restores a memory, so it can't expire again. */
export function keptMemoryPayload(payload: Record<string, unknown>): Record<string, unknown> {
  return { ...withoutLifespan(payload), lifespan: "lasting", lifespanSource: "user" };
}
