import { BookOpen, Globe, Layers, UserRound, Users, Wand2, Zap, type LucideIcon } from "lucide-react";

import type { LorebookCategory } from "../../../../../engine/contracts/types/lorebook";

export type LorebookPanelCategory = LorebookCategory | "all" | "active";

export interface LorebookPanelCategoryMeta {
  id: LorebookPanelCategory;
  label: string;
  icon: LucideIcon;
}

export const LOREBOOK_PANEL_CATEGORIES: ReadonlyArray<LorebookPanelCategoryMeta> = [
  { id: "all", label: "All", icon: Layers },
  { id: "active", label: "Active", icon: Zap },
  { id: "world", label: "World", icon: Globe },
  { id: "character", label: "Character", icon: Users },
  { id: "npc", label: "NPC", icon: UserRound },
  { id: "spellbook", label: "Spellbook", icon: Wand2 },
  { id: "uncategorized", label: "Other", icon: BookOpen },
];

export const LOREBOOK_CATEGORY_COLORS: Record<LorebookCategory, string> = {
  world: "from-emerald-400 to-teal-500",
  character: "from-sky-400 to-blue-500",
  npc: "from-amber-400 to-orange-500",
  spellbook: "from-violet-400 to-purple-500",
  uncategorized: "from-slate-400 to-zinc-500",
};
