import { isRecord } from "../../../../engine/shared/value-readers";
import { resolveCharacterPublicProfile } from "./character-public-profile";

export type SortOption = "name-asc" | "name-desc" | "newest" | "oldest" | "favorites";

interface ParsedCharacterExtensions {
  fav?: boolean;
  avatarCrop?: unknown;
  backstory?: unknown;
  appearance?: unknown;
  nameColor?: unknown;
  publicProfile?: unknown;
  musicProfile?: unknown;
  importMetadata?: unknown;
  [key: string]: unknown;
}

interface ParsedCharacterData {
  name?: unknown;
  description?: unknown;
  personality?: unknown;
  scenario?: unknown;
  first_mes?: unknown;
  mes_example?: unknown;
  creator?: unknown;
  creator_notes?: unknown;
  character_version?: unknown;
  system_prompt?: unknown;
  post_history_instructions?: unknown;
  tags?: unknown;
  alternate_greetings?: unknown;
  character_book?: unknown;
  extensions?: ParsedCharacterExtensions;
  [key: string]: unknown;
}

export interface CharacterRow {
  id: string;
  data?: unknown;
  comment?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ParsedCharacterRow extends CharacterRow {
  parsed: ParsedCharacterData;
}

export interface CharacterSection {
  title: string;
  content: string;
}

const SESSION_SORT_KEY = "marinara:character-library-sort";

export function getText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseRawCharacterData(raw: unknown): ParsedCharacterData {
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!isRecord(candidate)) return {};

  const extensions = isRecord(candidate.extensions) ? (candidate.extensions as ParsedCharacterExtensions) : undefined;
  return {
    ...candidate,
    extensions,
  };
}

export function parseCharacterRow(row: CharacterRow): ParsedCharacterRow {
  return {
    ...row,
    parsed: parseRawCharacterData(row.data),
  };
}

export function getCharacterSummary(character: ParsedCharacterRow): string {
  return resolveCharacterPublicProfile({
    id: character.id,
    data: character.parsed,
    comment: character.comment,
  }).bio;
}

export function getCharacterMeta(character: ParsedCharacterRow): string {
  const parts: string[] = [];
  const creator = getText(character.parsed.creator);
  const version = getText(character.parsed.character_version);

  if (creator) parts.push(`by ${creator}`);
  if (version) parts.push(/^[vV]/.test(version) ? version : `v${version}`);

  return parts.join(" · ");
}

export function truncateText(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function gridColumnCount(width: number): number {
  if (width >= 1440) return 4;
  if (width >= 1024) return 3;
  if (width >= 640) return 2;
  return 1;
}

export function isSortOption(value: unknown): value is SortOption {
  return (
    value === "name-asc" || value === "name-desc" || value === "newest" || value === "oldest" || value === "favorites"
  );
}

export function readSessionSort(): SortOption {
  try {
    const saved = window.sessionStorage.getItem(SESSION_SORT_KEY);
    return isSortOption(saved) ? saved : "name-asc";
  } catch {
    return "name-asc";
  }
}

export function writeSessionSort(sort: SortOption): void {
  try {
    window.sessionStorage.setItem(SESSION_SORT_KEY, sort);
  } catch {
    // Ignore storage failures in restricted environments.
  }
}

export function getCharacterSections(character: ParsedCharacterRow): CharacterSection[] {
  const parsed = character.parsed;
  const extensions = isRecord(parsed.extensions) ? parsed.extensions : undefined;

  const candidates: Array<{ title: string; content: string }> = [
    { title: "Description", content: getText(parsed.description) },
    { title: "Personality", content: getText(parsed.personality) },
    { title: "Backstory", content: getText(extensions?.backstory) },
    { title: "Appearance", content: getText(extensions?.appearance) },
    { title: "Scenario", content: getText(parsed.scenario) },
    { title: "Opening Message", content: getText(parsed.first_mes) },
    { title: "Creator Notes", content: getText(parsed.creator_notes) },
  ];

  return candidates.filter((section) => section.content.length > 0);
}
