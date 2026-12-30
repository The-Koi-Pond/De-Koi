import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PlayerStats,
  PresentCharacter,
  QuestProgress,
  TrackerState,
} from "../../../engine/contracts/types/tracker-state";
import type { TemperatureUnit } from "../../../shared/lib/temperature-units";

export type TrackerStatePatchField =
  "date" | "time" | "location" | "weather" | "temperature" | "presentCharacters" | "playerStats" | "personaStats";

export type WorldStatePatchField = Extract<
  TrackerStatePatchField,
  "date" | "time" | "location" | "weather" | "temperature"
>;

export type WorldTemperatureUnit = TemperatureUnit;

export type TrackerStatePatchValue = Pick<TrackerState, TrackerStatePatchField>;

export interface TrackerStateSnapshot {
  gameState: TrackerState | null;
  playerStats: PlayerStats | null;
  personaStats: CharacterStat[];
  presentCharacters: PresentCharacter[];
  inventory: InventoryItem[];
  quests: QuestProgress[];
  customTrackerFields: CustomTrackerField[];
}

export interface TrackerStateController extends TrackerStateSnapshot {
  loadingTrackerState: boolean;
  gameStateRefreshing: boolean;
  isLoadingTrackerState: boolean;
  getSnapshot: () => TrackerStateSnapshot;
  patchField: <K extends TrackerStatePatchField>(field: K, value: TrackerStatePatchValue[K]) => void;
  patchPlayerStats: <K extends keyof PlayerStats>(field: K, value: PlayerStats[K]) => void;
  flushPatch: () => Promise<void>;
}
