// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Character Card V2 Types (compatible with ST / Chub)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/** Full Character Card V2 envelope. */
export interface CharacterCardV2 {
  spec: "chara_card_v2";
  spec_version: "2.0";
  data: CharacterData;
}

/** Core character data (V2 spec). */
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

/** ST-compatible extension fields. */
export interface CharacterExtensions {
  talkativeness: number;
  fav: boolean;
  world: string;
  depth_prompt: DepthPrompt;
  /** De-Koi: outward-facing profile used by quick inspect cards and shallow social context */
  publicProfile?: CharacterPublicProfile;
  /** De-Koi: public music taste and optional listening presence for profile previews */
  musicProfile?: CharacterMusicProfile;
  /** De-Koi: library backgrounds this character's Roleplay scenes move between; the first is where the story opens */
  sceneBackgrounds?: CharacterSceneBackground[];
  /** De-Koi: a new Roleplay with this character opens in its first scene with its sprites shown (staged starters) */
  startsStaged?: boolean;
  /** De-Koi extension: character backstory / lore */
  backstory: string;
  /** De-Koi extension: physical appearance description */
  appearance: string;
  /** De-Koi: Name display color/gradient (CSS value, e.g. "linear-gradient(90deg, #ff6b6b, #ffd93d)" or "#ff6b6b") */
  nameColor?: string;
  /** Legacy accent color retained for game/tracker presentation compatibility. */
  dialogueColor?: string;
  /** De-Koi: explicit names, titles, handles, or nicknames that may identify this character as a dialogue speaker */
  speakerAliases?: string[];
  /** De-Koi: Chat bubble / dialogue box background color */
  boxColor?: string;
  /** De-Koi: RPG stats toggle + custom attributes */
  rpgStats?: RPGStatsConfig;
  /** De-Koi: Conversation-mode availability status */
  conversationStatus?: "online" | "idle" | "dnd" | "offline";
  /** De-Koi: Conversation-mode avatar override (Default / Hide / Emoji / Sprite / Gallery) */
  conversationAvatar?: ConversationAvatarOverride | null;
  [key: string]: unknown;
}

/** De-Koi: user-reviewable public character profile, distinct from private creator notes. */
export interface CharacterPublicProfile {
  displayName?: string;
  handle?: string;
  bio?: string;
  bannerImage?: string;
}

/** De-Koi: one Roleplay scene a character can be in, shown with a library background. */
export interface CharacterSceneBackground {
  /** The background's library filename. */
  background: string;
  name: string;
  /** Words that, mentioned together in a reply, put the story here. */
  keywords: string[];
}

/** De-Koi: a favorite song row used for profile presence and manual Music Player playback. */
export interface CharacterMusicFavoriteSong {
  title: string;
  artist?: string;
  url?: string;
}

/** De-Koi: public-safe music taste shown as profile flavor and used for manual Music Player cues. */
export interface CharacterMusicProfile {
  publicListeningEnabled?: boolean;
  favoriteGenres?: string[];
  favoriteArtists?: string[];
  favoriteSongs?: CharacterMusicFavoriteSong[];
  vibeNotes?: string;
}

/** De-Koi: Conversation-mode avatar override modes. */
export type ConversationAvatarMode = "default" | "hide" | "emoji" | "sprite" | "gallery";

/** De-Koi: per-character avatar override applied only in Conversation mode. */
export interface ConversationAvatarOverride {
  mode: ConversationAvatarMode;
  /**
   * Reference for the chosen mode:
   * - "emoji": the emoji glyph to display
   * - "sprite": the sprite expression key (resolved to an image at render time)
   * - "gallery": the character-gallery image id (resolved to an image at render time)
   * Unused for "default" and "hide".
   */
  value?: string | null;
}

/** RPG stats configuration attached to a character card. */
export interface RPGStatsConfig {
  /** Whether RPG stats are enabled for this character */
  enabled: boolean;
  /** Custom attribute list (e.g. STR, DEX, CHA â€” user can rename/add/remove) */
  attributes: Array<{ name: string; value: number }>;
  /** Hit Points */
  hp: { value: number; max: number };
}

/** Depth-injected prompt attached to a character. */
export interface DepthPrompt {
  prompt: string;
  depth: number;
  role: "system" | "user" | "assistant";
}

/** Embedded lorebook inside a character card. */
export interface CharacterBook {
  name: string;
  description: string;
  scan_depth: number;
  token_budget: number;
  recursive_scanning: boolean;
  extensions: Record<string, unknown>;
  entries: CharacterBookEntry[];
}

/** A single entry in a character book. */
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

/** Internal derived artifact. It is deliberately stored beside `data`, so card exports never include it. */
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

/** Our internal Character representation (extends V2 with engine-specific fields). */
export interface Character {
  id: string;
  /** Original V2 data preserved for export compatibility */
  data: CharacterData;
  /** User-only note shown under the character name in selectors and editors */
  comment: string;
  /** Path to avatar image file */
  avatarPath: string | null;
  /** Path to sprite folder */
  spriteFolderPath: string | null;
  /** Whether new automatic memories follow this character or remain isolated per chat. Missing defaults to character. */
  memoryPersistence?: CharacterMemoryPersistence;
  /**
   * Non-exported, inspectable interpretation derived from sparse authored fields.
   * Missing is the supported legacy/authored-only state; engine consumers must treat it as no derived guidance.
   */
  behavioralInterpretation?: CharacterBehavioralInterpretation;
  createdAt: string;
  updatedAt: string;
}

/** Saved snapshot of a previous character card state. */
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

/** A group of characters (e.g. "Fatui Harbingers") â€” acts as a preset that adds all members to a chat. */
export interface CharacterGroup {
  id: string;
  name: string;
  description: string;
  avatarPath: string | null;
  /** IDs of characters belonging to this group */
  characterIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** A group of personas â€” for organising user personas. */
export interface PersonaGroup {
  id: string;
  name: string;
  description: string;
  /** IDs of personas belonging to this group */
  personaIds: string[];
  createdAt: string;
  updatedAt: string;
}
