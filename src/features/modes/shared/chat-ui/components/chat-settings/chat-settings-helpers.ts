import type { AgentPhase } from "../../../../../../engine/contracts/types/agent";
import type { Chat, ChatMode } from "../../../../../../engine/contracts/types/chat";
import type { AgentConfigRow } from "../../../../../catalog/agents/index";

export type DrawerAgentCategory = "writer" | "tracker" | "misc" | "custom";

export interface DrawerAgentItem {
  id: string;
  name: string;
  description: string;
  category: DrawerAgentCategory;
  phase: AgentPhase;
  builtIn: boolean;
  config: AgentConfigRow | null;
  estimatedTokens: number;
}

export interface FirstMessagePrompt {
  charName: string;
  firstMes: string;
  alternateGreetings: string[];
}

export const DISCORD_WEBHOOK_REGEX = /^https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;

export const MODE_INTRO_COPY: Record<ChatMode, string> = {
  conversation:
    "Texting with your characters. Autonomous messages, voice notes and other extras can be turned on below.",
  roleplay: "Story roleplay with a narrator. Sprites, world tracking and other helpers can be added as agents below.",
  fanfic: "Your fic, written chapter by chapter from the request and outline.",
  trance: "A direct-to-you script in the character's voice, written from your request.",
};

export function normalizeDrawerMode(mode: Chat["mode"]): "conversation" | "roleplay" {
  if (mode === "conversation") return "conversation";
  if (mode === "roleplay") return "roleplay";
  return "roleplay";
}

export function isLiteBuild(): boolean {
  return import.meta.env.VITE_DE_KOI_LITE === "true" || import.meta.env.VITE_MARINARA_LITE === "true";
}

export function parseAgentSettingsObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function presetHasLorebookMarker(
  sections: ReadonlyArray<{ enabled?: unknown; isMarker?: unknown; markerConfig?: unknown }> | null | undefined,
): boolean {
  if (!sections) return false;
  for (const section of sections) {
    const enabled = section.enabled === true || section.enabled === 1 || section.enabled === "true";
    const isMarker = section.isMarker === true || section.isMarker === 1 || section.isMarker === "true";
    if (!enabled || !isMarker || !section.markerConfig) continue;
    let markerObj: Record<string, unknown> | null = null;
    if (typeof section.markerConfig === "string") {
      try {
        const parsed = JSON.parse(section.markerConfig) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          markerObj = parsed as Record<string, unknown>;
        }
      } catch {
        markerObj = null;
      }
    } else if (typeof section.markerConfig === "object" && !Array.isArray(section.markerConfig)) {
      markerObj = section.markerConfig as Record<string, unknown>;
    }
    const markerType = typeof markerObj?.type === "string" ? markerObj.type : "";
    if (markerType === "lorebook" || markerType === "world_info_before" || markerType === "world_info_after") {
      return true;
    }
  }
  return false;
}
