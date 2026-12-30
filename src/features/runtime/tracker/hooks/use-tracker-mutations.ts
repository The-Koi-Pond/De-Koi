import { useCallback, useRef, type ChangeEvent } from "react";
import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestProgress,
} from "../../../../engine/contracts/types/tracker-state";
import {
  appendTrackerListItem,
  createManualCharacterStat,
  createManualInventoryItem,
  createManualPresentCharacter,
  createManualQuest,
  mergeCharacterStatListUpdate,
  mergeCustomTrackerFieldListUpdate,
  mergeInventoryItemListItemUpdate,
  mergePresentCharacterListItemUpdate,
  mergeQuestProgressListItemUpdate,
  removeInventoryItemListItem,
  removePresentCharacterListItem,
  removeQuestProgressListItem,
  removeTrackerListItem,
  replaceTrackerListItem,
  useTrackerCharacterAvatarActions,
  type TrackerStateController,
  type TrackerStateSnapshot,
} from "../../world-state/index";
import { getCharacterFeatureKey } from "../components/tracker-character.helpers";

export interface UseTrackerMutationsOptions {
  activeChatId: string | null;
  characterTrackerEnabled?: boolean;
  presentCharacters: PresentCharacter[];
  inventory: InventoryItem[];
  quests: QuestProgress[];
  personaStats: CharacterStat[];
  customTrackerFields: CustomTrackerField[];
  getSnapshot: () => TrackerStateSnapshot;
  patchField: TrackerStateController["patchField"];
  patchPlayerStats: TrackerStateController["patchPlayerStats"];
  removeFeaturedCharacterCard: (key: string) => void;
}

export function useTrackerMutations({
  activeChatId,
  characterTrackerEnabled = true,
  presentCharacters,
  inventory,
  quests,
  personaStats,
  customTrackerFields,
  getSnapshot,
  patchField,
  patchPlayerStats,
  removeFeaturedCharacterCard,
}: UseTrackerMutationsOptions) {
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAvatarUploadIndexRef = useRef<number | null>(null);

  const handleUpdateCharacters = useCallback(
    (characters: PresentCharacter[]) => {
      patchField("presentCharacters", characters);
    },
    [patchField],
  );

  const {
    autoGenerateCharacterAvatars,
    canToggleAutoGenerateCharacterAvatars,
    isUpdatingAutoGenerateCharacterAvatars,
    toggleAutoGenerateCharacterAvatars,
    uploadCharacterAvatar,
  } = useTrackerCharacterAvatarActions({
    chatId: activeChatId,
    characters: presentCharacters,
    onUpdateCharacters: handleUpdateCharacters,
    agentConfigLookupEnabled: characterTrackerEnabled,
  });

  const openAvatarUpload = useCallback((index: number) => {
    pendingAvatarUploadIndexRef.current = index;
    avatarFileInputRef.current?.click();
  }, []);

  const handleAvatarFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      const targetIndex = pendingAvatarUploadIndexRef.current;
      pendingAvatarUploadIndexRef.current = null;
      if (file && targetIndex !== null) {
        void uploadCharacterAvatar(targetIndex, file);
      }
    },
    [uploadCharacterAvatar],
  );

  const updateCharacter = useCallback(
    (index: number, character: PresentCharacter) => {
      const latestCharacters = getSnapshot().presentCharacters;
      patchField(
        "presentCharacters",
        mergePresentCharacterListItemUpdate(presentCharacters, latestCharacters, index, character),
      );
    },
    [getSnapshot, patchField, presentCharacters],
  );

  const removeCharacter = useCallback(
    (index: number) => {
      const removed = presentCharacters[index];
      if (removed) {
        removeFeaturedCharacterCard(getCharacterFeatureKey(removed, index));
      }
      const latestCharacters = getSnapshot().presentCharacters;
      patchField("presentCharacters", removePresentCharacterListItem(presentCharacters, latestCharacters, index));
    },
    [getSnapshot, patchField, presentCharacters, removeFeaturedCharacterCard],
  );

  const addCharacter = useCallback(() => {
    const latestCharacters = getSnapshot().presentCharacters;
    patchField("presentCharacters", appendTrackerListItem(latestCharacters, createManualPresentCharacter()));
  }, [getSnapshot, patchField]);

  const updateInventoryItem = useCallback(
    (index: number, item: InventoryItem) => {
      const latestInventory = getSnapshot().inventory;
      patchPlayerStats("inventory", mergeInventoryItemListItemUpdate(inventory, latestInventory, index, item));
    },
    [getSnapshot, inventory, patchPlayerStats],
  );

  const removeInventoryItem = useCallback(
    (index: number) => {
      const latestInventory = getSnapshot().inventory;
      patchPlayerStats("inventory", removeInventoryItemListItem(inventory, latestInventory, index));
    },
    [getSnapshot, inventory, patchPlayerStats],
  );

  const addInventoryItem = useCallback(() => {
    const latestInventory = getSnapshot().inventory;
    patchPlayerStats("inventory", appendTrackerListItem(latestInventory, createManualInventoryItem()));
  }, [getSnapshot, patchPlayerStats]);

  const updateQuest = useCallback(
    (questEntryId: string, quest: QuestProgress) => {
      const latestQuests = getSnapshot().quests;
      const index = quests.findIndex((item) => item.questEntryId === questEntryId);
      if (index !== -1) {
        patchPlayerStats("activeQuests", mergeQuestProgressListItemUpdate(quests, latestQuests, index, quest));
        return;
      }
      const latestIndex = latestQuests.findIndex((item) => item.questEntryId === questEntryId);
      if (latestIndex !== -1) {
        patchPlayerStats("activeQuests", replaceTrackerListItem(latestQuests, latestIndex, quest));
      }
    },
    [getSnapshot, patchPlayerStats, quests],
  );

  const removeQuest = useCallback(
    (questEntryId: string) => {
      const latestQuests = getSnapshot().quests;
      const index = quests.findIndex((item) => item.questEntryId === questEntryId);
      if (index !== -1) {
        patchPlayerStats("activeQuests", removeQuestProgressListItem(quests, latestQuests, index));
        return;
      }
      const latestIndex = latestQuests.findIndex((item) => item.questEntryId === questEntryId);
      if (latestIndex !== -1) {
        patchPlayerStats("activeQuests", removeTrackerListItem(latestQuests, latestIndex));
      }
    },
    [getSnapshot, patchPlayerStats, quests],
  );

  const addQuest = useCallback(() => {
    const latestQuests = getSnapshot().quests;
    patchPlayerStats("activeQuests", appendTrackerListItem(latestQuests, createManualQuest()));
  }, [getSnapshot, patchPlayerStats]);

  const addPersonaStat = useCallback(() => {
    const latestStats = getSnapshot().personaStats;
    patchField("personaStats", appendTrackerListItem(latestStats, createManualCharacterStat()));
  }, [getSnapshot, patchField]);

  const updatePersonaStats = useCallback(
    (stats: CharacterStat[]) => {
      const latestStats = getSnapshot().personaStats;
      patchField("personaStats", mergeCharacterStatListUpdate(personaStats, latestStats, stats));
    },
    [getSnapshot, patchField, personaStats],
  );

  const savePersonaStatus = useCallback(
    (status: string) => {
      patchPlayerStats("status", status);
    },
    [patchPlayerStats],
  );

  const updateCustomFields = useCallback(
    (fields: CustomTrackerField[]) => {
      const latestFields = getSnapshot().customTrackerFields;
      patchPlayerStats(
        "customTrackerFields",
        mergeCustomTrackerFieldListUpdate(customTrackerFields, latestFields, fields),
      );
    },
    [customTrackerFields, getSnapshot, patchPlayerStats],
  );

  return {
    autoGenerateCharacterAvatars,
    canToggleAutoGenerateCharacterAvatars,
    isUpdatingAutoGenerateCharacterAvatars,
    toggleAutoGenerateCharacterAvatars,
    avatarFileInputRef,
    openAvatarUpload,
    handleAvatarFileInputChange,
    updateCharacter,
    removeCharacter,
    addCharacter,
    updateInventoryItem,
    removeInventoryItem,
    addInventoryItem,
    updateQuest,
    removeQuest,
    addQuest,
    addPersonaStat,
    updatePersonaStats,
    savePersonaStatus,
    updateCustomFields,
  };
}
