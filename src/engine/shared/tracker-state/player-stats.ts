import type {
  CharacterStat,
  CustomTrackerField,
  InventoryItem,
  PlayerStats,
  QuestObjective,
  QuestProgress,
  RPGAttributes,
} from "../../contracts/types/tracker-state";
import { isRecord } from "../value-readers";
import { makeManualTrackerRowId } from "./tracker-row-ids";

function readTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function readStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(readTrimmedString).filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) {
    return [value.trim()];
  }
  return [];
}

function parseAttributes(raw: unknown): RPGAttributes | null {
  if (!isRecord(raw)) return null;
  const str = readFiniteNumber(raw.str, NaN);
  const dex = readFiniteNumber(raw.dex, NaN);
  const con = readFiniteNumber(raw.con, NaN);
  const int = readFiniteNumber(raw.int, NaN);
  const wis = readFiniteNumber(raw.wis, NaN);
  const cha = readFiniteNumber(raw.cha, NaN);
  if (
    !Number.isFinite(str) ||
    !Number.isFinite(dex) ||
    !Number.isFinite(con) ||
    !Number.isFinite(int) ||
    !Number.isFinite(wis) ||
    !Number.isFinite(cha)
  ) {
    return null;
  }
  return { str, dex, con, int, wis, cha };
}

function parseSkills(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {};
  const skills: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw)) {
    const trimmedKey = key.trim();
    if (!trimmedKey || trimmedKey === "__proto__" || trimmedKey === "constructor" || trimmedKey === "prototype") {
      continue;
    }
    const num = readFiniteNumber(val, NaN);
    if (Number.isFinite(num)) {
      skills[trimmedKey] = num;
    }
  }
  return skills;
}

function parseQuestObjective(raw: unknown): QuestObjective | null {
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return null;
    return { objectiveId: "", text, completed: false };
  }
  if (!isRecord(raw)) return null;
  const unwrapped = isRecord(raw.objective) ? { ...raw, ...raw.objective } : raw;
  const text =
    readTrimmedString(unwrapped.text) ||
    readTrimmedString(unwrapped.description) ||
    readTrimmedString(unwrapped.name) ||
    readTrimmedString(unwrapped.title) ||
    (typeof unwrapped.objective === "string" ? unwrapped.objective.trim() : "");
  if (!text) return null;

  const statusText = readTrimmedString(unwrapped.status).toLowerCase();
  const completed =
    unwrapped.completed === true ||
    unwrapped.done === true ||
    statusText === "complete" ||
    statusText === "completed" ||
    statusText === "done";

  return {
    objectiveId: readTrimmedString(unwrapped.objectiveId) || readTrimmedString(unwrapped.id),
    text,
    completed,
  };
}

function parseQuestProgress(raw: unknown): QuestProgress | null {
  if (!isRecord(raw)) return null;
  const name = readTrimmedString(raw.name) || readTrimmedString(raw.questName) || readTrimmedString(raw.title);
  if (!name) return null;

  const description = readTrimmedString(raw.description);
  const rewards = readStringList(raw.rewards);
  const notes = readTrimmedString(raw.notes);
  const objectives = Array.isArray(raw.objectives)
    ? raw.objectives.map(parseQuestObjective).filter((obj): obj is QuestObjective => obj !== null)
    : [];

  return {
    questEntryId: readTrimmedString(raw.questEntryId) || readTrimmedString(raw.id) || makeManualTrackerRowId(),
    name,
    ...(description ? { description } : {}),
    currentStage: readFiniteNumber(raw.currentStage ?? raw.stage, 0),
    objectives,
    ...(rewards.length > 0 ? { rewards } : {}),
    ...(notes ? { notes } : {}),
    completed: raw.completed === true,
  };
}

export function compactQuestProgressForContext(quests: unknown): QuestProgress[] {
  if (!Array.isArray(quests)) return [];
  const compacted: QuestProgress[] = [];
  for (const rawQuest of quests) {
    if (!isRecord(rawQuest) || rawQuest.completed === true) continue;
    const rawObjectives = Array.isArray(rawQuest.objectives) ? rawQuest.objectives : [];
    const objectives = rawObjectives.filter(
      (objective): objective is QuestObjective => isRecord(objective) && objective.completed !== true,
    );
    compacted.push({
      ...(rawQuest as unknown as QuestProgress),
      objectives,
    });
  }
  return compacted;
}

export function parseStat(raw: unknown): CharacterStat | null {
  if (!isRecord(raw)) return null;
  const name = readTrimmedString(raw.name) || readTrimmedString(raw.label);
  if (!name) return null;

  return {
    statId: readTrimmedString(raw.statId) || readTrimmedString(raw.id),
    name,
    value: readFiniteNumber(raw.value ?? raw.current, 0),
    max: readFiniteNumber(raw.max ?? raw.maximum, 100),
    color: readTrimmedString(raw.color) || "var(--primary)",
  };
}

export function parseInventoryItem(raw: unknown): InventoryItem | null {
  if (typeof raw === "string") {
    const name = raw.trim();
    if (!name) return null;
    return {
      inventoryItemId: "",
      name,
      description: "",
      quantity: 1,
      location: "on_person",
    };
  }
  if (!isRecord(raw)) return null;
  const name = readTrimmedString(raw.name) || readTrimmedString(raw.item) || readTrimmedString(raw.title);
  if (!name) return null;

  return {
    inventoryItemId: readTrimmedString(raw.inventoryItemId) || readTrimmedString(raw.id),
    name,
    description: readTrimmedString(raw.description),
    quantity: readFiniteNumber(raw.quantity ?? raw.count ?? raw.qty, 1),
    location: readTrimmedString(raw.location) || "on_person",
  };
}

export function parseCustomTrackerField(raw: unknown): CustomTrackerField | null {
  if (!isRecord(raw)) return null;
  const name = readTrimmedString(raw.name) || readTrimmedString(raw.label) || readTrimmedString(raw.key);
  if (!name) return null;

  let value = "";
  if (typeof raw.value === "string") {
    value = raw.value.trim();
  } else if (typeof raw.value === "number" && Number.isFinite(raw.value)) {
    value = String(raw.value);
  } else if (typeof raw.value === "boolean") {
    value = String(raw.value);
  }

  return {
    customFieldId: readTrimmedString(raw.customFieldId) || readTrimmedString(raw.id),
    name,
    value,
  };
}

export function mergeCustomTrackerFieldsFromAgent(
  previous: readonly CustomTrackerField[] | null | undefined,
  incoming: readonly CustomTrackerField[],
): CustomTrackerField[] {
  const prevList = Array.isArray(previous) ? previous : [];
  const prevById = new Map<string, CustomTrackerField>();
  const prevByName = new Map<string, CustomTrackerField>();
  for (const field of prevList) {
    if (field.customFieldId) prevById.set(field.customFieldId, field);
    const key = field.name.trim().toLowerCase();
    if (key && !prevByName.has(key)) prevByName.set(key, field);
  }

  const matchedPrevious = new Set<CustomTrackerField>();
  const seenIncomingKeys = new Set<string>();
  const merged: CustomTrackerField[] = [];

  for (const field of incoming) {
    const nameKey = field.name.trim().toLowerCase();
    if (!nameKey || seenIncomingKeys.has(nameKey)) continue;
    seenIncomingKeys.add(nameKey);

    const match = (field.customFieldId ? prevById.get(field.customFieldId) : undefined) ?? prevByName.get(nameKey);
    if (match) {
      matchedPrevious.add(match);
    }

    const incomingValue = field.value.trim();
    const resolvedValue = incomingValue || match?.value.trim() || "";
    const resolvedId = match?.customFieldId.startsWith("manual-")
      ? match.customFieldId
      : field.customFieldId || match?.customFieldId || "";

    merged.push({
      customFieldId: resolvedId,
      name: field.name.trim(),
      value: resolvedValue,
    });
  }

  for (const field of prevList) {
    if (matchedPrevious.has(field)) continue;
    if (field.customFieldId.startsWith("manual-")) {
      merged.push({ ...field });
    }
  }

  return merged;
}

export function clonePlayerStats(raw?: unknown): PlayerStats {
  const record = isRecord(raw) ? raw : {};
  const stats = Array.isArray(record.stats)
    ? record.stats.map(parseStat).filter((item): item is CharacterStat => item !== null)
    : [];
  const inventory = Array.isArray(record.inventory)
    ? record.inventory.map(parseInventoryItem).filter((item): item is InventoryItem => item !== null)
    : [];
  const activeQuests = Array.isArray(record.activeQuests)
    ? record.activeQuests.map(parseQuestProgress).filter((item): item is QuestProgress => item !== null)
    : [];
  const customTrackerFields = Array.isArray(record.customTrackerFields)
    ? record.customTrackerFields
        .map(parseCustomTrackerField)
        .filter((item): item is CustomTrackerField => item !== null)
    : undefined;

  return {
    stats,
    attributes: parseAttributes(record.attributes),
    skills: parseSkills(record.skills),
    inventory,
    activeQuests,
    status: readTrimmedString(record.status),
    ...(customTrackerFields !== undefined ? { customTrackerFields } : {}),
  };
}

function unwrapQuestUpdateRecord(raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;
  let merged: Record<string, unknown> = { ...raw };
  if (isRecord(raw.quest)) {
    merged = { ...raw.quest, ...merged };
  }
  if (isRecord(raw.data)) {
    merged = { ...raw.data, ...merged };
  }
  return merged;
}

function mergeObjectives(
  existing: readonly QuestObjective[],
  incoming: readonly QuestObjective[] | undefined,
  completedObjectiveTexts: readonly string[],
): QuestObjective[] {
  let result = existing.map((obj) => ({ ...obj }));

  if (incoming && incoming.length > 0) {
    const byId = new Map<string, QuestObjective>();
    const byText = new Map<string, QuestObjective>();
    for (const obj of result) {
      if (obj.objectiveId) byId.set(obj.objectiveId.toLowerCase(), obj);
      byText.set(obj.text.trim().toLowerCase(), obj);
    }

    const next: QuestObjective[] = [];
    for (const item of incoming) {
      const prev =
        (item.objectiveId ? byId.get(item.objectiveId.toLowerCase()) : undefined) ??
        byText.get(item.text.trim().toLowerCase());
      next.push({
        objectiveId: item.objectiveId || prev?.objectiveId || "",
        text: item.text,
        completed: item.completed || prev?.completed === true,
      });
    }
    result = next;
  }

  if (completedObjectiveTexts.length > 0) {
    const doneSet = new Set(completedObjectiveTexts.map((text) => text.trim().toLowerCase()));
    result = result.map((obj) =>
      doneSet.has(obj.text.trim().toLowerCase()) ||
      (obj.objectiveId && doneSet.has(obj.objectiveId.trim().toLowerCase()))
        ? { ...obj, completed: true }
        : obj,
    );
  }

  return result;
}

export function applyQuestUpdatesToPlayerStats(
  baseStats: Partial<PlayerStats> | null | undefined,
  rawUpdates: unknown,
  options?: { autoRemoveFullyCompleted?: boolean },
): { playerStats: PlayerStats; changed: boolean } {
  const playerStats = clonePlayerStats(baseStats);
  if (!Array.isArray(rawUpdates) || rawUpdates.length === 0) {
    return { playerStats, changed: false };
  }

  let changed = false;

  for (const rawItem of rawUpdates) {
    const update = unwrapQuestUpdateRecord(rawItem);
    if (!update) continue;

    const actionRaw = (readTrimmedString(update.action) || readTrimmedString(update.status) || "update").toLowerCase();
    const explicitId =
      readTrimmedString(update.questEntryId) || readTrimmedString(update.questId) || readTrimmedString(update.id);
    const questName =
      readTrimmedString(update.questName) || readTrimmedString(update.name) || readTrimmedString(update.title);
    const lookupKey = (explicitId || questName).toLowerCase();
    if (!lookupKey) continue;

    const description = readTrimmedString(update.description);
    const rewards = readStringList(update.rewards);
    const notes = readTrimmedString(update.notes);
    const hasStage = update.currentStage !== undefined || update.stage !== undefined;
    const stageValue = readFiniteNumber(update.currentStage ?? update.stage, 0);
    const parsedObjectives = Array.isArray(update.objectives)
      ? update.objectives.map(parseQuestObjective).filter((obj): obj is QuestObjective => obj !== null)
      : undefined;
    const completedObjectives = readStringList(update.completedObjectives);

    const existingIndex = playerStats.activeQuests.findIndex((quest) => {
      const idLower = quest.questEntryId.trim().toLowerCase();
      const nameLower = quest.name.trim().toLowerCase();
      return (
        (explicitId && idLower === explicitId.toLowerCase()) ||
        (questName && (nameLower === questName.toLowerCase() || idLower === questName.toLowerCase()))
      );
    });

    if (actionRaw === "fail" || actionRaw === "failed" || actionRaw === "remove" || actionRaw === "abandon") {
      if (existingIndex >= 0) {
        playerStats.activeQuests.splice(existingIndex, 1);
        changed = true;
      }
      continue;
    }

    if (actionRaw === "complete" || actionRaw === "completed" || actionRaw === "finish" || actionRaw === "finished") {
      if (existingIndex >= 0) {
        const existing = playerStats.activeQuests[existingIndex]!;
        const mergedObjectives = mergeObjectives(existing.objectives, parsedObjectives, completedObjectives).map(
          (obj) => ({ ...obj, completed: true }),
        );
        playerStats.activeQuests[existingIndex] = {
          ...existing,
          ...(description ? { description } : {}),
          ...(hasStage ? { currentStage: stageValue } : {}),
          objectives: mergedObjectives,
          ...(rewards.length > 0 ? { rewards } : {}),
          ...(notes ? { notes } : {}),
          completed: true,
        };
        changed = true;
      } else if (questName) {
        playerStats.activeQuests.push({
          questEntryId: explicitId || makeManualTrackerRowId(),
          name: questName,
          ...(description ? { description } : {}),
          currentStage: stageValue,
          objectives: (parsedObjectives ?? []).map((obj) => ({ ...obj, completed: true })),
          ...(rewards.length > 0 ? { rewards } : {}),
          ...(notes ? { notes } : {}),
          completed: true,
        });
        changed = true;
      }
      continue;
    }

    if (actionRaw === "create" || actionRaw === "add" || actionRaw === "new") {
      if (existingIndex >= 0) {
        const existing = playerStats.activeQuests[existingIndex]!;
        playerStats.activeQuests[existingIndex] = {
          ...existing,
          ...(description ? { description } : {}),
          ...(hasStage ? { currentStage: stageValue } : {}),
          objectives: mergeObjectives(existing.objectives, parsedObjectives, completedObjectives),
          ...(rewards.length > 0 ? { rewards } : {}),
          ...(notes ? { notes } : {}),
        };
        changed = true;
      } else {
        playerStats.activeQuests.push({
          questEntryId: explicitId || makeManualTrackerRowId(),
          name: questName || explicitId,
          ...(description ? { description } : {}),
          currentStage: stageValue,
          objectives: mergeObjectives([], parsedObjectives, completedObjectives),
          ...(rewards.length > 0 ? { rewards } : {}),
          ...(notes ? { notes } : {}),
          completed: false,
        });
        changed = true;
      }
      continue;
    }

    // Default: "update" / "progress"
    if (existingIndex >= 0) {
      const existing = playerStats.activeQuests[existingIndex]!;
      playerStats.activeQuests[existingIndex] = {
        ...existing,
        ...(description ? { description } : {}),
        ...(hasStage ? { currentStage: stageValue } : {}),
        objectives: mergeObjectives(existing.objectives, parsedObjectives, completedObjectives),
        ...(rewards.length > 0 ? { rewards } : {}),
        ...(notes ? { notes } : {}),
        completed: update.completed === true ? true : existing.completed,
      };
      changed = true;
    } else if (questName) {
      playerStats.activeQuests.push({
        questEntryId: explicitId || makeManualTrackerRowId(),
        name: questName,
        ...(description ? { description } : {}),
        currentStage: stageValue,
        objectives: mergeObjectives([], parsedObjectives, completedObjectives),
        ...(rewards.length > 0 ? { rewards } : {}),
        ...(notes ? { notes } : {}),
        completed: update.completed === true,
      });
      changed = true;
    }
  }

  if (options?.autoRemoveFullyCompleted) {
    const beforeCount = playerStats.activeQuests.length;
    playerStats.activeQuests = playerStats.activeQuests.filter((quest) => {
      if (quest.completed) return false;
      if (quest.objectives.length > 0 && quest.objectives.every((obj) => obj.completed)) {
        return false;
      }
      return true;
    });
    if (playerStats.activeQuests.length !== beforeCount) {
      changed = true;
    }
  }

  return { playerStats, changed };
}
