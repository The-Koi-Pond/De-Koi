import type { RegexApplyMode } from "../../shared/regex/regex-apply-mode";

export type { RegexApplyMode };

export type RegexPlacement = "user_input" | "ai_output";

export interface RegexScript {
  id: string;
  characterId: string | null;
  targetCharacterIds?: string[];
  name: string;
  enabled: boolean;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: RegexPlacement[];
  flags: string;
  promptOnly: boolean;
  applyMode?: RegexApplyMode;
  order: number;
  sortOrder?: number;
  minDepth: number | null;
  maxDepth: number | null;
  createdAt: string;
  updatedAt: string;
}
