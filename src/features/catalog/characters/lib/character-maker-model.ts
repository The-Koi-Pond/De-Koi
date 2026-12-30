import type { CharacterPublicProfile } from "../../../../engine/contracts/types/character";

export interface ConnectionRow {
  id: string;
  name: string;
  provider?: string | null;
  model?: string | null;
}

interface GeneratedCharacterPublicProfile extends CharacterPublicProfile {
  tags?: string[];
}

export interface GeneratedCharacterData {
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  creator_notes?: string;
  system_prompt?: string;
  post_history_instructions?: string;
  backstory?: string;
  appearance?: string;
  tags?: string[];
  publicProfile?: GeneratedCharacterPublicProfile;
}

function readTrimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstParagraph(value: unknown): string {
  return (
    readTrimmed(value)
      .split(/\n\s*\n/)[0]
      ?.trim() ?? ""
  );
}

export function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const part of raw.split(/[,\r\n]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(trimmed);
  }

  return tags;
}

export function mergeTags(...groups: Array<readonly string[] | null | undefined>): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];

  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const rawTag of group) {
      if (typeof rawTag !== "string") continue;
      const trimmed = rawTag.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(trimmed);
    }
  }

  return merged;
}

export function buildGeneratedCharacterPublicProfile(
  generated: GeneratedCharacterData,
  finalName: string,
): CharacterPublicProfile {
  const explicit = generated.publicProfile;
  const displayName = readTrimmed(explicit?.displayName) || readTrimmed(finalName) || readTrimmed(generated.name);
  const handle = readTrimmed(explicit?.handle);
  const bio = readTrimmed(explicit?.bio) || firstParagraph(generated.description) || readTrimmed(generated.personality);
  const bannerImage = readTrimmed(explicit?.bannerImage);

  const profile: CharacterPublicProfile = {};
  if (displayName) profile.displayName = displayName;
  if (handle) profile.handle = handle;
  if (bio) profile.bio = bio;
  if (bannerImage) profile.bannerImage = bannerImage;
  return profile;
}

export function nameKeywords(name: string): string[] {
  const full = name.trim();
  if (!full) return [];

  const seen = new Set<string>();
  const keywords: string[] = [];

  const add = (candidate: string) => {
    const trimmed = candidate.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    keywords.push(trimmed);
  };

  add(full);
  for (const part of full.split(/\s+/)) {
    add(part);
  }

  return keywords;
}

export function characterLorebookContent(generated: GeneratedCharacterData, finalName: string): string {
  const sections: string[] = [];
  const name = readTrimmed(finalName) || readTrimmed(generated.name);
  if (name) sections.push(`Name: ${name}`);

  const fields: Array<[string, unknown]> = [
    ["Description", generated.description],
    ["Personality", generated.personality],
    ["Appearance", generated.appearance],
    ["Backstory", generated.backstory],
    ["Scenario", generated.scenario],
  ];

  for (const [label, value] of fields) {
    const text = readTrimmed(value);
    if (text) sections.push(`${label}: ${text}`);
  }

  return sections.join("\n\n");
}
