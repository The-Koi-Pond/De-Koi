import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestProgress,
  TrackerState,
} from "../../../../engine/contracts/types/tracker-state";
import { worldStateApi } from "../api/world-state-api";
import { useTrackerStateStore } from "../stores/world-state.store";
import type { TrackerStateController, TrackerStateSnapshot } from "../types";
import { useTrackerStatePatcher } from "./use-world-state-patcher";

const EMPTY_PERSONA_STATS: CharacterStat[] = [];
const EMPTY_PRESENT_CHARACTERS: PresentCharacter[] = [];
const EMPTY_INVENTORY: InventoryItem[] = [];
const EMPTY_QUESTS: QuestProgress[] = [];
const EMPTY_CUSTOM_TRACKER_FIELDS: CustomTrackerField[] = [];

function createSnapshot(gameState: TrackerState | null): TrackerStateSnapshot {
  const playerStats = gameState?.playerStats ?? null;
  return {
    gameState,
    playerStats,
    personaStats: gameState?.personaStats ?? EMPTY_PERSONA_STATS,
    presentCharacters: gameState?.presentCharacters ?? EMPTY_PRESENT_CHARACTERS,
    inventory: playerStats?.inventory ?? EMPTY_INVENTORY,
    quests: playerStats?.activeQuests ?? EMPTY_QUESTS,
    customTrackerFields: playerStats?.customTrackerFields ?? EMPTY_CUSTOM_TRACKER_FIELDS,
  };
}

export function useTrackerStateController(
  chatId: string | null,
  registrationId?: string,
  enabled = true,
): TrackerStateController {
  const activeChatId = enabled ? chatId : null;
  const gameState = useTrackerStateStore((state) =>
    activeChatId && state.current?.chatId === activeChatId ? state.current : null,
  );
  const gameStateRefreshing = useTrackerStateStore((state) =>
    Boolean(
      activeChatId &&
      (state.refreshingChatId === activeChatId || (state.isRefreshing && state.current?.chatId === activeChatId)),
    ),
  );
  const setTrackerState = useTrackerStateStore((state) => state.setTrackerState);
  const { patchField, patchPlayerStats, flushPatch } = useTrackerStatePatcher(activeChatId, registrationId);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeChatId) {
      setLoadingChatId(null);
      return;
    }

    if (useTrackerStateStore.getState().current?.chatId === activeChatId) {
      setLoadingChatId(null);
      return;
    }

    let cancelled = false;
    setLoadingChatId(activeChatId);

    void worldStateApi
      .get(activeChatId)
      .then((state) => {
        if (cancelled) return;
        if (state) {
          setTrackerState(state);
        }
      })
      .catch(() => {
        /* Initial tracker load failure is non-fatal; subsequent refreshes retry. */
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingChatId((current) => (current === activeChatId ? null : current));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeChatId, setTrackerState]);

  const loadingTrackerState = Boolean(activeChatId && loadingChatId === activeChatId && !gameState);
  const isLoadingTrackerState = loadingTrackerState || gameStateRefreshing;

  const snapshot = useMemo(() => createSnapshot(gameState), [gameState]);

  const getSnapshot = useCallback((): TrackerStateSnapshot => {
    const current = useTrackerStateStore.getState().current;
    const matched = activeChatId && current?.chatId === activeChatId ? current : null;
    return createSnapshot(matched);
  }, [activeChatId]);

  return useMemo(
    () => ({
      ...snapshot,
      loadingTrackerState,
      gameStateRefreshing,
      isLoadingTrackerState,
      getSnapshot,
      patchField,
      patchPlayerStats,
      flushPatch,
    }),
    [
      flushPatch,
      gameStateRefreshing,
      getSnapshot,
      isLoadingTrackerState,
      loadingTrackerState,
      patchField,
      patchPlayerStats,
      snapshot,
    ],
  );
}
