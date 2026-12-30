export interface CharacterCardV2 {
  spec: "chara_card_v2";
  spec_version: "2.0";
  data: CharacterData;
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
  tags: string[];
  creator: string;
  character_version: string;
  alternate_greetings: string[];
  extensions: CharacterExtensions;
  character_book: CharacterBook | null;
}

export interface CharacterExtensions {
  talkativeness: number;
  fav: boolean;
  world: string;
  depth_prompt: DepthPrompt;
  publicProfile?: CharacterPublicProfile;
  musicProfile?: CharacterMusicProfile;
  sceneBackgrounds?: CharacterSceneBackground[];
  startsStaged?: boolean;
  backstory: string;
  appearance: string;
  nameColor?: string;
  dialogueColor?: string;
  speakerAliases?: string[];
  boxColor?: string;
  rpgStats?: RPGStatsConfig;
  conversationStatus?: "online" | "idle" | "dnd" | "offline";
  conversationAvatar?: ConversationAvatarOverride | null;
  [key: string]: unknown;
}

export interface CharacterPublicProfile {
  displayName?: string;
  handle?: string;
  bio?: string;
  bannerImage?: string;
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

export interface RPGStatsConfig {
  enabled: boolean;
  attributes: Array<{ name: string; value: number }>;
  hp: { value: number; max: number };
}

export interface DepthPrompt {
  prompt: string;
  depth: number;
  role: "system" | "user" | "assistant";
}

export interface CharacterBook {
  name: string;
  description: string;
  scan_depth: number;
  token_budget: number;
  recursive_scanning: boolean;
  extensions: Record<string, unknown>;
  entries: CharacterBookEntry[];
}

export interface CharacterBookEntry {
  keys: string[];
  content: string;
  extensions: Record<string, unknown>;
  enabled: boolean;
  insertion_order: number;
  case_sensitive: boolean;
  name: string;
  priority: number;
  id: number;
  comment: string;
  selective: boolean;
  secondary_keys: string[];
  constant: boolean;
  position: "before_char" | "after_char";
}

export type CharacterMemoryPersistence = "character" | "chat";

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
  status: "ready" | "pending" | "stale" | "failed";
  enabled: boolean;
  claims: CharacterBehavioralClaim[];
  regenerationRequested?: boolean;
  generatedAt?: string;
  generatorConnectionId?: string;
  lastError?: string;
}

export interface Character {
  id: string;
  data: CharacterData;
  comment: string;
  avatarPath: string | null;
  spriteFolderPath: string | null;
  memoryPersistence?: CharacterMemoryPersistence;
  behavioralInterpretation?: CharacterBehavioralInterpretation;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterCardVersion {
  id: string;
  characterId: string;
  data: CharacterData;
  comment: string;
  avatarPath: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  version: string;
  source: "manual" | "agent" | "command" | "restore" | string;
  reason: string;
  createdAt: string;
  pinned?: boolean;
}

export interface CharacterGroup {
  id: string;
  name: string;
  description: string;
  avatarPath: string | null;
  characterIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PersonaGroup {
  id: string;
  name: string;
  description: string;
  personaIds: string[];
  createdAt: string;
  updatedAt: string;
}
