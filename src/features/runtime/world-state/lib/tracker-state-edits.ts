import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PresentCharacter,
  QuestObjective,
  QuestProgress,
} from "../../../../engine/contracts/types/tracker-state";
import { makeManualTrackerRowId } from "../../../../engine/shared/tracker-state/tracker-row-ids";

export function replaceTrackerListItem<T>(items: readonly T[], index: number, item: T): T[] {
  if (index < 0 || index >= items.length) return [...items];
  return items.map((existing, currentIndex) => (currentIndex === index ? item : existing));
}

export function removeTrackerListItem<T>(items: readonly T[], index: number): T[] {
  if (index < 0 || index >= items.length) return [...items];
  return items.filter((_, currentIndex) => currentIndex !== index);
}

export function appendTrackerListItem<T>(items: readonly T[], item: T): T[] {
  return [...items, item];
}

function getStatKey(stat: CharacterStat | undefined): string | null {
  if (!stat) return null;
  const id = stat.statId?.trim();
  if (id) return `id:${id}`;
  const name = stat.name?.trim();
  return name ? `legacy:${name}` : null;
}

function getInventoryItemKey(item: InventoryItem | undefined): string | null {
  if (!item) return null;
  const id = item.inventoryItemId?.trim();
  if (id) return `id:${id}`;
  const name = item.name?.trim();
  return name ? `legacy:${name}` : null;
}

function getCustomTrackerFieldKey(field: CustomTrackerField | undefined): string | null {
  if (!field) return null;
  const id = field.customFieldId?.trim();
  if (id) return `id:${id}`;
  const name = field.name?.trim();
  return name ? `legacy:${name}` : null;
}

function getQuestObjectiveKey(objective: QuestObjective | undefined): string | null {
  if (!objective) return null;
  const id = objective.objectiveId?.trim();
  if (id) return `id:${id}`;
  const text = objective.text?.trim();
  return text ? `legacy:${text}` : null;
}

function getPresentCharacterKey(character: PresentCharacter | undefined): string | null {
  const id = character?.characterId?.trim();
  return id || null;
}

function getQuestProgressKey(quest: QuestProgress | undefined): string | null {
  const id = quest?.questEntryId?.trim();
  return id || null;
}

function mergeFlatFields<T extends object>(previous: T, latest: T, next: T, skipKeys?: ReadonlySet<string>): T {
  const prevRecord = previous as Record<string, unknown>;
  const nextRecord = next as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...(latest as Record<string, unknown>) };
  const keys = new Set([...Object.keys(prevRecord), ...Object.keys(nextRecord)]);

  for (const key of keys) {
    if (skipKeys?.has(key)) continue;
    if (!Object.is(nextRecord[key], prevRecord[key])) {
      if (Object.prototype.hasOwnProperty.call(nextRecord, key)) {
        merged[key] = nextRecord[key];
      } else {
        delete merged[key];
      }
    }
  }

  return merged as T;
}

function mergeStringRecord(
  previous: Record<string, string> | undefined,
  latest: Record<string, string> | undefined,
  next: Record<string, string> | undefined,
): Record<string, string> {
  const prevMap = previous ?? {};
  const nextMap = next ?? {};
  const merged: Record<string, string> = { ...(latest ?? {}) };
  const keys = new Set([...Object.keys(prevMap), ...Object.keys(nextMap)]);

  for (const key of keys) {
    const hadPrev = Object.prototype.hasOwnProperty.call(prevMap, key);
    const hasNext = Object.prototype.hasOwnProperty.call(nextMap, key);
    if (!hasNext && hadPrev) {
      delete merged[key];
    } else if (hasNext && (!hadPrev || !Object.is(nextMap[key], prevMap[key]))) {
      merged[key] = nextMap[key]!;
    }
  }

  return merged;
}

function itemsMatchSlot<T>(a: T, b: T, getKey: (item: T | undefined) => string | null): boolean {
  if (Object.is(a, b)) return true;
  const keyA = getKey(a);
  const keyB = getKey(b);
  return keyA !== null && keyA === keyB;
}

function findSingleRemovedIndex<T>(
  previousItems: readonly T[],
  nextItems: readonly T[],
  getKey: (item: T | undefined) => string | null,
): number {
  if (nextItems.length !== previousItems.length - 1) return -1;
  let removedIndex = -1;
  let nextCursor = 0;

  for (let prevCursor = 0; prevCursor < previousItems.length; prevCursor += 1) {
    if (nextCursor < nextItems.length && itemsMatchSlot(previousItems[prevCursor]!, nextItems[nextCursor]!, getKey)) {
      nextCursor += 1;
    } else if (removedIndex === -1) {
      removedIndex = prevCursor;
    } else {
      return -1;
    }
  }

  return removedIndex;
}

function isSingleAppend<T>(
  previousItems: readonly T[],
  nextItems: readonly T[],
  getKey: (item: T | undefined) => string | null,
): boolean {
  if (nextItems.length !== previousItems.length + 1) return false;
  for (let index = 0; index < previousItems.length; index += 1) {
    if (!itemsMatchSlot(previousItems[index]!, nextItems[index]!, getKey)) {
      return false;
    }
  }
  return true;
}

function findLatestIndex<T>(
  latestItems: readonly T[],
  targetItem: T,
  fallbackIndex: number,
  getKey: (item: T | undefined) => string | null,
): number {
  const key = getKey(targetItem);
  if (key !== null) {
    return latestItems.findIndex((item) => getKey(item) === key);
  }
  return fallbackIndex >= 0 && fallbackIndex < latestItems.length ? fallbackIndex : -1;
}

function mergeKeyedItemUpdate<T>(
  previousItems: readonly T[],
  latestItems: readonly T[],
  index: number,
  nextItem: T,
  getKey: (item: T | undefined) => string | null,
  mergeItem: (previous: T, latest: T, next: T) => T,
): T[] {
  const previousItem = previousItems[index];
  if (!previousItem) {
    return index >= 0 && index < latestItems.length
      ? replaceTrackerListItem(latestItems, index, nextItem)
      : [...latestItems];
  }

  const latestIndex = findLatestIndex(latestItems, previousItem, index, getKey);
  if (latestIndex === -1) {
    return [...latestItems];
  }

  return replaceTrackerListItem(latestItems, latestIndex, mergeItem(previousItem, latestItems[latestIndex]!, nextItem));
}

function removeKeyedListItem<T>(
  previousItems: readonly T[],
  latestItems: readonly T[],
  index: number,
  getKey: (item: T | undefined) => string | null,
): T[] {
  const removedItem = previousItems[index];
  if (!removedItem) {
    return removeTrackerListItem(latestItems, index);
  }

  const latestIndex = findLatestIndex(latestItems, removedItem, index, getKey);
  if (latestIndex === -1) {
    return [...latestItems];
  }

  return removeTrackerListItem(latestItems, latestIndex);
}

function mergeKeyedListUpdate<T>(
  previousItems: readonly T[],
  latestItems: readonly T[],
  nextItems: readonly T[],
  getKey: (item: T | undefined) => string | null,
  mergeItem: (previous: T, latest: T, next: T) => T,
): T[] {
  const singleRemovedIndex = findSingleRemovedIndex(previousItems, nextItems, getKey);
  if (singleRemovedIndex !== -1) {
    return removeKeyedListItem(previousItems, latestItems, singleRemovedIndex, getKey);
  }

  if (isSingleAppend(previousItems, nextItems, getKey)) {
    const appended = nextItems[nextItems.length - 1]!;
    const appendedKey = getKey(appended);
    if (appendedKey !== null && latestItems.some((item) => getKey(item) === appendedKey)) {
      return [...latestItems];
    }
    return appendTrackerListItem(latestItems, appended);
  }

  if (previousItems.length === nextItems.length) {
    const result = [...latestItems];
    for (let index = 0; index < previousItems.length; index += 1) {
      const previousItem = previousItems[index]!;
      const nextItem = nextItems[index]!;
      if (Object.is(previousItem, nextItem)) continue;

      const latestIndex = findLatestIndex(result, previousItem, index, getKey);
      if (latestIndex !== -1) {
        result[latestIndex] = mergeItem(previousItem, result[latestIndex]!, nextItem);
      }
    }
    return result;
  }

  const nextByKey = new Map<string, T>();
  for (const item of nextItems) {
    const key = getKey(item);
    if (key !== null) nextByKey.set(key, item);
  }

  const prevByKey = new Map<string, T>();
  for (const item of previousItems) {
    const key = getKey(item);
    if (key !== null) prevByKey.set(key, item);
  }

  const result: T[] = [];
  const seenKeys = new Set<string>();

  for (const latestItem of latestItems) {
    const key = getKey(latestItem);
    if (key === null) {
      result.push(latestItem);
      continue;
    }

    const prevItem = prevByKey.get(key);
    const nextItem = nextByKey.get(key);

    if (prevItem && !nextItem) {
      continue;
    }

    seenKeys.add(key);
    if (prevItem && nextItem && !Object.is(prevItem, nextItem)) {
      result.push(mergeItem(prevItem, latestItem, nextItem));
    } else {
      result.push(latestItem);
    }
  }

  for (const nextItem of nextItems) {
    const key = getKey(nextItem);
    if (key !== null && !prevByKey.has(key) && !seenKeys.has(key)) {
      seenKeys.add(key);
      result.push(nextItem);
    }
  }

  return result;
}

const PRESENT_CHARACTER_NESTED_KEYS = new Set(["stats", "customFields"]);
const QUEST_PROGRESS_NESTED_KEYS = new Set(["objectives"]);

function mergePresentCharacter(
  previous: PresentCharacter,
  latest: PresentCharacter,
  next: PresentCharacter,
): PresentCharacter {
  const merged = mergeFlatFields(previous, latest, next, PRESENT_CHARACTER_NESTED_KEYS);

  if (!Object.is(next.stats, previous.stats)) {
    merged.stats = mergeCharacterStatListUpdate(previous.stats ?? [], latest.stats ?? [], next.stats ?? []);
  }

  if (!Object.is(next.customFields, previous.customFields)) {
    merged.customFields = mergeStringRecord(previous.customFields, latest.customFields, next.customFields);
  }

  return merged;
}

function mergeQuestProgress(previous: QuestProgress, latest: QuestProgress, next: QuestProgress): QuestProgress {
  const merged = mergeFlatFields(previous, latest, next, QUEST_PROGRESS_NESTED_KEYS);

  if (!Object.is(next.objectives, previous.objectives)) {
    merged.objectives = mergeKeyedListUpdate(
      previous.objectives ?? [],
      latest.objectives ?? [],
      next.objectives ?? [],
      getQuestObjectiveKey,
      (prevObjective, latestObjective, nextObjective) => mergeFlatFields(prevObjective, latestObjective, nextObjective),
    );
  }

  return merged;
}

export function mergeCharacterStatListUpdate(
  previousItems: readonly CharacterStat[],
  latestItems: readonly CharacterStat[],
  nextItems: readonly CharacterStat[],
): CharacterStat[] {
  return mergeKeyedListUpdate(previousItems, latestItems, nextItems, getStatKey, (prev, latest, next) =>
    mergeFlatFields(prev, latest, next),
  );
}

export function mergeInventoryItemListUpdate(
  previousItems: readonly InventoryItem[],
  latestItems: readonly InventoryItem[],
  nextItems: readonly InventoryItem[],
): InventoryItem[] {
  return mergeKeyedListUpdate(previousItems, latestItems, nextItems, getInventoryItemKey, (prev, latest, next) =>
    mergeFlatFields(prev, latest, next),
  );
}

export function mergeInventoryItemListItemUpdate(
  previousItems: readonly InventoryItem[],
  latestItems: readonly InventoryItem[],
  index: number,
  nextItem: InventoryItem,
): InventoryItem[] {
  return mergeKeyedItemUpdate(previousItems, latestItems, index, nextItem, getInventoryItemKey, (prev, latest, next) =>
    mergeFlatFields(prev, latest, next),
  );
}

export function removeInventoryItemListItem(
  previousItems: readonly InventoryItem[],
  latestItems: readonly InventoryItem[],
  index: number,
): InventoryItem[] {
  return removeKeyedListItem(previousItems, latestItems, index, getInventoryItemKey);
}

export function mergeCustomTrackerFieldListUpdate(
  previousItems: readonly CustomTrackerField[],
  latestItems: readonly CustomTrackerField[],
  nextItems: readonly CustomTrackerField[],
): CustomTrackerField[] {
  return mergeKeyedListUpdate(previousItems, latestItems, nextItems, getCustomTrackerFieldKey, (prev, latest, next) =>
    mergeFlatFields(prev, latest, next),
  );
}

export function mergePresentCharacterListItemUpdate(
  previousItems: readonly PresentCharacter[],
  latestItems: readonly PresentCharacter[],
  index: number,
  nextItem: PresentCharacter,
): PresentCharacter[] {
  return mergeKeyedItemUpdate(
    previousItems,
    latestItems,
    index,
    nextItem,
    getPresentCharacterKey,
    mergePresentCharacter,
  );
}

export function mergePresentCharacterListUpdate(
  previousItems: readonly PresentCharacter[],
  latestItems: readonly PresentCharacter[],
  nextItems: readonly PresentCharacter[],
): PresentCharacter[] {
  return mergeKeyedListUpdate(previousItems, latestItems, nextItems, getPresentCharacterKey, mergePresentCharacter);
}

export function removePresentCharacterListItem(
  previousItems: readonly PresentCharacter[],
  latestItems: readonly PresentCharacter[],
  index: number,
): PresentCharacter[] {
  return removeKeyedListItem(previousItems, latestItems, index, getPresentCharacterKey);
}

export function mergeQuestProgressListItemUpdate(
  previousItems: readonly QuestProgress[],
  latestItems: readonly QuestProgress[],
  index: number,
  nextItem: QuestProgress,
): QuestProgress[] {
  return mergeKeyedItemUpdate(previousItems, latestItems, index, nextItem, getQuestProgressKey, mergeQuestProgress);
}

export function mergeQuestProgressListUpdate(
  previousItems: readonly QuestProgress[],
  latestItems: readonly QuestProgress[],
  nextItems: readonly QuestProgress[],
): QuestProgress[] {
  return mergeKeyedListUpdate(previousItems, latestItems, nextItems, getQuestProgressKey, mergeQuestProgress);
}

export function removeQuestProgressListItem(
  previousItems: readonly QuestProgress[],
  latestItems: readonly QuestProgress[],
  index: number,
): QuestProgress[] {
  return removeKeyedListItem(previousItems, latestItems, index, getQuestProgressKey);
}

export function createManualPresentCharacter(options?: Partial<PresentCharacter>): PresentCharacter {
  return {
    characterId: makeManualTrackerRowId(),
    name: "New Character",
    emoji: "?",
    mood: "",
    appearance: null,
    outfit: null,
    customFields: {},
    stats: [],
    thoughts: null,
    ...options,
  };
}

export function createManualInventoryItem(options?: Partial<InventoryItem>): InventoryItem {
  return {
    inventoryItemId: makeManualTrackerRowId(),
    name: "New Item",
    description: "",
    quantity: 1,
    location: "on_person",
    ...options,
  };
}

export function createManualQuest(options?: Partial<QuestProgress>): QuestProgress {
  return {
    questEntryId: makeManualTrackerRowId(),
    name: "New Quest",
    currentStage: 0,
    objectives: [
      {
        objectiveId: makeManualTrackerRowId(),
        text: "Objective 1",
        completed: false,
      },
    ],
    completed: false,
    ...options,
  };
}

export function createManualCustomTrackerField(options?: Partial<CustomTrackerField>): CustomTrackerField {
  return {
    customFieldId: makeManualTrackerRowId(),
    name: "New Field",
    value: "",
    ...options,
  };
}

export function createManualCharacterStat(options?: Partial<CharacterStat>): CharacterStat {
  return {
    statId: makeManualTrackerRowId(),
    name: "New Stat",
    value: 0,
    max: 100,
    color: "var(--primary)",
    ...options,
  };
}

export function addPresentCharacterStat(character: PresentCharacter, stat?: Partial<CharacterStat>): PresentCharacter {
  return {
    ...character,
    stats: appendTrackerListItem(character.stats ?? [], createManualCharacterStat(stat)),
  };
}

export function updatePresentCharacterCustomField(
  character: PresentCharacter,
  oldName: string,
  nextName: string,
  nextValue: string,
): PresentCharacter | null {
  const currentFields = character.customFields ?? {};
  const trimmedName = nextName.trim();

  if (trimmedName && trimmedName !== oldName && Object.prototype.hasOwnProperty.call(currentFields, trimmedName)) {
    return null;
  }

  const nextFields: Record<string, string> = {};
  let replaced = false;

  for (const [key, value] of Object.entries(currentFields)) {
    if (key === oldName) {
      if (trimmedName) {
        nextFields[trimmedName] = nextValue;
      }
      replaced = true;
    } else {
      nextFields[key] = value;
    }
  }

  if (!replaced && trimmedName) {
    nextFields[trimmedName] = nextValue;
  }

  return {
    ...character,
    customFields: nextFields,
  };
}

export function addQuestObjective(quest: QuestProgress, objective?: Partial<QuestObjective>): QuestProgress {
  const nextObjective: QuestObjective = {
    objectiveId: makeManualTrackerRowId(),
    text: "New objective",
    completed: false,
    ...objective,
  };
  return {
    ...quest,
    objectives: appendTrackerListItem(quest.objectives ?? [], nextObjective),
  };
}

export function removeQuestObjective(quest: QuestProgress, index: number): QuestProgress {
  return {
    ...quest,
    objectives: removeTrackerListItem(quest.objectives ?? [], index),
  };
}

export function updateQuestObjectiveText(quest: QuestProgress, index: number, text: string): QuestProgress {
  const existing = quest.objectives?.[index];
  if (!existing) return quest;
  return {
    ...quest,
    objectives: replaceTrackerListItem(quest.objectives, index, {
      ...existing,
      text,
    }),
  };
}

export function toggleQuestObjectiveCompletion(quest: QuestProgress, index: number): QuestProgress {
  const existing = quest.objectives?.[index];
  if (!existing) return quest;
  return {
    ...quest,
    objectives: replaceTrackerListItem(quest.objectives, index, {
      ...existing,
      completed: !existing.completed,
    }),
  };
}
