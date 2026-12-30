import type { PersonaAvatarCropValue, RPGStatsConfig, TrackerCardColorConfig } from "./persona";

export type { RPGStatsConfig } from "./persona";

export type CharacterMemoryPersistence = "chat" | "character";

export interface DepthPrompt {
  prompt: string;
  depth: number;
  role: "system" | "user" | "assistant";
}

export interface CharacterPublicProfile {
  displayName?: string;
  handle?: string;
  bio?: string;
  bannerImage?: string | null;
}

export interface CharacterSceneBackground {
  background: string;
  name: string;
  keywords: string[];
}

export interface CharacterMusicFavoriteSong {
  title: string;
  artist?: string;
  url?: string;
}

export interface CharacterMusicProfile {
  publicListeningEnabled?: boolean;
  favoriteGenres?: string[];
  favoriteArtists?: string[];
  favoriteSongs?: CharacterMusicFavoriteSong[];
  vibeNotes?: string;
}

export type ConversationAvatarMode = "default" | "hide" | "emoji" | "sprite" | "gallery";

export interface ConversationAvatarOverride {
  mode: ConversationAvatarMode;
  value?: string | null;
}

export type BehavioralEvidenceClass = "explicit" | "strongly_implied" | "tentative";

export type BehavioralEvidenceField =
  | "description"
  | "personality"
  | "scenario"
  | "backstory"
  | "first_mes"
  | "mes_example"
  | "system_prompt"
  | "post_history_instructions"
  | "character_book"
  | "user_override";

export interface BehavioralClaimEvidence {
  field: BehavioralEvidenceField;
  quote: string;
}

export interface CharacterBehavioralClaim {
  id: string;
  statement: string;
  evidenceClass: BehavioralEvidenceClass;
  evidence: BehavioralClaimEvidence[];
  source: "generated" | "user_override";
}

export interface CharacterBehavioralInterpretation {
  version: number;
  sourceHash: string;
  status: "ready" | "pending" | "failed" | "stale";
  enabled?: boolean;
  claims: CharacterBehavioralClaim[];
  updatedAt?: string;
  generatedAt?: string | null;
  generatorConnectionId?: string | null;
  lastError?: string | null;
  regenerationRequested?: boolean;
  model?: string | null;
}

export interface CharacterBookEntry {
  id?: number;
  keys: string[];
  secondary_keys?: string[];
  comment?: string;
  content: string;
  constant?: boolean;
  selective?: boolean;
  insertion_order: number;
  enabled: boolean;
  position?: "before_char" | "after_char" | string;
  priority: number;
  name?: string;
  case_sensitive?: boolean;
  extensions?: Record<string, unknown>;
}

export interface CharacterBook {
  name?: string;
  description?: string;
  scan_depth?: number;
  token_budget?: number;
  recursive_scanning?: boolean;
  extensions?: Record<string, unknown>;
  entries: CharacterBookEntry[];
}

export interface CharacterExtensions {
  talkativeness: number;
  fav: boolean;
  world: string;
  depth_prompt: DepthPrompt;
  backstory: string;
  appearance: string;
  nameColor?: string;
  dialogueColor?: string;
  boxColor?: string;
  trackerCardColors?: TrackerCardColorConfig | string | null;
  avatarCrop?: PersonaAvatarCropValue | string | null;
  conversationAvatar?: ConversationAvatarOverride | null;
  publicProfile?: CharacterPublicProfile | null;
  musicProfile?: CharacterMusicProfile | null;
  sceneBackgrounds?: CharacterSceneBackground[];
  rpgStats?: RPGStatsConfig;
  behavioralInterpretation?: CharacterBehavioralInterpretation;
  [key: string]: unknown;
}

export interface CharacterData {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  mes_example: string;
  creator_notes: string;
  system_prompt: string;
  post_history_instructions: string;
  alternate_greetings: string[];
  tags: string[];
  creator: string;
  character_version: string;
  extensions: CharacterExtensions;
  character_book?: CharacterBook | null;
}

export interface CharacterCardV2 {
  spec: "chara_card_v2";
  spec_version: "2.0";
  data: CharacterData;
}

export interface Character {
  id: string;
  memoryPersistence?: CharacterMemoryPersistence;
  behavioralInterpretation?: CharacterBehavioralInterpretation;
  data: CharacterData;
  comment?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  spriteFolderPath?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterCardVersion {
  id: string;
  characterId: string;
  version?: string | null;
  versionNumber?: number;
  data: CharacterData;
  comment?: string | null;
  avatarPath?: string | null;
  pinned: boolean;
  source?: string | null;
  reason?: string | null;
  createdAt: string;
}

export interface CharacterGroup {
  id: string;
  name: string;
  description?: string;
  avatarPath?: string | null;
  characterIds: string[];
  collapsed?: boolean;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface PersonaGroup {
  id: string;
  name: string;
  description?: string;
  personaIds: string[];
  collapsed?: boolean;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}
