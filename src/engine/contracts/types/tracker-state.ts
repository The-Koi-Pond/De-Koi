export interface CharacterStat {
  statId?: string;
  name: string;
  value: number;
  max: number;
  color: string;
}

export interface CustomTrackerField {
  customFieldId: string;
  name: string;
  value: string;
}

export interface PresentCharacter {
  characterId: string;
  name: string;
  emoji: string;
  mood: string;
  appearance: string | null;
  outfit: string | null;
  avatarPath?: string | null;
  portraitFocusX?: number;
  portraitFocusY?: number;
  portraitZoom?: number;
  customFields: Record<string, string>;
  stats: CharacterStat[];
  thoughts: string | null;
}

export interface RPGAttributes {
  str: number;
  dex: number;
  con: number;
  int: number;
  wis: number;
  cha: number;
}

export interface InventoryItem {
  inventoryItemId?: string;
  name: string;
  description: string;
  quantity: number;
  location: string;
}

export interface QuestObjective {
  objectiveId?: string;
  text: string;
  completed: boolean;
}

export interface QuestProgress {
  questEntryId: string;
  name: string;
  description?: string;
  currentStage: number;
  objectives: QuestObjective[];
  rewards?: string[];
  notes?: string;
  completed: boolean;
}

export interface PlayerStats {
  stats: CharacterStat[];
  attributes: RPGAttributes | null;
  skills: Record<string, number>;
  inventory: InventoryItem[];
  activeQuests: QuestProgress[];
  customTrackerFields?: CustomTrackerField[];
  status: string;
}

export interface TrackerState {
  id: string;
  chatId: string;
  messageId: string;
  swipeIndex: number;
  date: string | null;
  time: string | null;
  location: string | null;
  weather: string | null;
  temperature: string | null;
  presentCharacters: PresentCharacter[];
  recentEvents: string[];
  playerStats: PlayerStats | null;
  personaStats: CharacterStat[] | null;
  committed?: boolean;
  manualOverrides?: Record<string, string> | null;
  createdAt: string;
}
