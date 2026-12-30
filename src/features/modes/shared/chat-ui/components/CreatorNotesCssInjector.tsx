import { useEffect, useMemo } from "react";

import { filterCssByMode, scopeChatCss, type ChatModeFilter } from "../../../../../shared/lib/chat-css";
import { extractCreatorNotesCss } from "../../../../../shared/lib/creator-notes-css";

interface CharacterWithCardData {
  id: string;
  data: string | Record<string, unknown> | null | undefined;
}

interface CreatorNotesCssInjectorProps {
  characterIds: readonly string[];
  allCharacters: readonly CharacterWithCardData[] | undefined;
  mode: "disabled" | "exclusive" | "chat";
  chatMode: ChatModeFilter;
}

const STYLE_ELEMENT_ID = "marinara-card-css";

function readCreatorNotes(rawData: CharacterWithCardData["data"]): string {
  if (!rawData) return "";
  let parsed: unknown = rawData;
  if (typeof rawData === "string") {
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return "";
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
  const notes = (parsed as Record<string, unknown>).creator_notes;
  return typeof notes === "string" ? notes : "";
}

function escapeAttributeValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function CreatorNotesCssInjector({ characterIds, allCharacters, mode, chatMode }: CreatorNotesCssInjectorProps) {
  const layeredCss = useMemo(() => {
    if (mode === "disabled" || !allCharacters || characterIds.length === 0) return "";

    const byId = new Map<string, CharacterWithCardData>();
    for (const character of allCharacters) {
      byId.set(character.id, character);
    }

    const blocks: string[] = [];
    for (const charId of characterIds) {
      const character = byId.get(charId);
      if (!character) continue;
      const notes = readCreatorNotes(character.data);
      if (!notes) continue;

      const { css: rawCss } = extractCreatorNotesCss(notes);
      if (!rawCss.trim()) continue;

      const modeCss = filterCssByMode(rawCss, chatMode);
      if (!modeCss.trim()) continue;

      const scope =
        mode === "exclusive" ? `.mari-card-css [data-card-css="${escapeAttributeValue(charId)}"]` : ".mari-card-css";

      const scoped = scopeChatCss(modeCss, scope).trim();
      if (scoped) blocks.push(scoped);
    }

    if (blocks.length === 0) return "";
    return `@layer card-css {\n${blocks.join("\n\n")}\n}`;
  }, [allCharacters, characterIds, chatMode, mode]);

  useEffect(() => {
    if (typeof document === "undefined") return;

    const existing = document.getElementById(STYLE_ELEMENT_ID);
    if (!layeredCss) {
      if (existing) existing.remove();
      return;
    }

    const styleEl = existing instanceof HTMLStyleElement ? existing : document.createElement("style");
    styleEl.id = STYLE_ELEMENT_ID;
    styleEl.textContent = layeredCss;
    if (!styleEl.isConnected) {
      document.head.appendChild(styleEl);
    }

    return () => {
      const current = document.getElementById(STYLE_ELEMENT_ID);
      if (current === styleEl) {
        styleEl.remove();
      }
    };
  }, [layeredCss]);

  return null;
}
