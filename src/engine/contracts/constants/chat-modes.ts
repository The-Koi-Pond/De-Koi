import type { ChatMode } from "../types/chat";

interface ChatModeDefinition {
  id: ChatMode;
  name: string;
  description: string;
  icon: string;
  defaultAgents: string[];
}

export function defaultBackgroundAgentIdsForNewChat(_mode: ChatMode): string[] {
  return [];
}

export const CHAT_MODES: Record<ChatMode, ChatModeDefinition> = {
  conversation: {
    id: "conversation",
    name: "Conversation",
    description: "Casual messaging and group chats with schedules, autonomy, and ongoing continuity.",
    icon: "💬",
    defaultAgents: ["schedule-planner", "response-orchestrator", "autonomous-messenger"],
  },
  roleplay: {
    id: "roleplay",
    name: "Roleplay",
    description: "Interactive storytelling with world state tracking, continuity, sprites, and scene visuals.",
    icon: "🎭",
    defaultAgents: ["world-state", "continuity", "expression"],
  },
  fanfic: {
    id: "fanfic",
    name: "Fanfic",
    description: "Long-form story drafting with outlines, chapters, and character canon notes.",
    icon: "📖",
    defaultAgents: [],
  },
  trance: {
    id: "trance",
    name: "Scripts",
    description: "Guided scripts with structured pacing, tone, and delivery controls.",
    icon: "🌀",
    defaultAgents: [],
  },
};
