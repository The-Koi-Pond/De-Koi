import { useCallback, useMemo, useRef } from "react";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import { makeManualTrackerRowId } from "../../../../engine/shared/tracker-state/tracker-row-ids";
import { npcAvatarApi } from "../../../../shared/api/avatar-api";
import { useAgentConfigs, useUpdateAgent } from "../../../catalog/agents/index";
import { replaceTrackerListItem } from "../lib/tracker-state-edits";

interface UseTrackerCharacterAvatarActionsOptions {
  chatId?: string | null;
  characters: PresentCharacter[];
  onUpdateCharacters: (characters: PresentCharacter[]) => void;
  agentConfigLookupEnabled?: boolean;
}

function parseAgentSettings(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ...(parsed as Record<string, unknown>) };
      }
      return {};
    } catch {
      return {};
    }
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return {};
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read avatar file as data URL."));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Failed to read avatar file."));
    };
    reader.readAsDataURL(file);
  });
}

export function useTrackerCharacterAvatarActions({
  chatId,
  characters,
  onUpdateCharacters,
  agentConfigLookupEnabled = true,
}: UseTrackerCharacterAvatarActionsOptions) {
  const { data: agentConfigs } = useAgentConfigs(agentConfigLookupEnabled);
  const updateAgent = useUpdateAgent();

  const chatIdRef = useRef(chatId ?? null);
  chatIdRef.current = chatId ?? null;
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  const onUpdateCharactersRef = useRef(onUpdateCharacters);
  onUpdateCharactersRef.current = onUpdateCharacters;

  const uploadSeqRef = useRef(0);
  const uploadTokensRef = useRef(new Map<string, number>());

  const characterTrackerConfig = useMemo(
    () => agentConfigs?.find((config) => config.type === "character-tracker") ?? null,
    [agentConfigs],
  );

  const characterTrackerSettings = useMemo(
    () => parseAgentSettings(characterTrackerConfig?.settings),
    [characterTrackerConfig?.settings],
  );

  const autoGenerateCharacterAvatars = characterTrackerSettings.autoGenerateAvatars === true;
  const canToggleAutoGenerateCharacterAvatars = Boolean(characterTrackerConfig);
  const isUpdatingAutoGenerateCharacterAvatars = updateAgent.isPending;

  const toggleAutoGenerateCharacterAvatars = useCallback(() => {
    if (!characterTrackerConfig || updateAgent.isPending) return;
    updateAgent.mutate({
      id: characterTrackerConfig.id,
      settings: {
        ...characterTrackerSettings,
        autoGenerateAvatars: !autoGenerateCharacterAvatars,
      },
    });
  }, [autoGenerateCharacterAvatars, characterTrackerConfig, characterTrackerSettings, updateAgent]);

  const uploadCharacterAvatar = useCallback(async (index: number, file: File) => {
    const targetChatId = chatIdRef.current;
    if (!targetChatId) return;

    const currentCharacters = charactersRef.current;
    const targetCharacter = currentCharacters[index];
    if (!targetCharacter) return;

    let targetCharacterId = targetCharacter.characterId?.trim() ?? "";
    if (!targetCharacterId) {
      targetCharacterId = makeManualTrackerRowId();
      const updated = replaceTrackerListItem(currentCharacters, index, {
        ...targetCharacter,
        characterId: targetCharacterId,
      });
      charactersRef.current = updated;
      onUpdateCharactersRef.current(updated);
    }

    const uploadKey = `${targetChatId}:${targetCharacterId}`;
    const token = ++uploadSeqRef.current;
    uploadTokensRef.current.set(uploadKey, token);

    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (uploadTokensRef.current.get(uploadKey) !== token || chatIdRef.current !== targetChatId) {
        return;
      }

      const uploaded = await npcAvatarApi.upload(targetChatId, targetCharacter.name || "Character", dataUrl);
      if (uploadTokensRef.current.get(uploadKey) !== token || chatIdRef.current !== targetChatId) {
        return;
      }

      const latestCharacters = charactersRef.current;
      const latestIndex = latestCharacters.findIndex((character) => character.characterId === targetCharacterId);
      if (latestIndex === -1) return;

      const latestCharacter = latestCharacters[latestIndex]!;
      const nextCharacters = replaceTrackerListItem(latestCharacters, latestIndex, {
        ...latestCharacter,
        avatarPath: uploaded.avatarPath,
      });
      charactersRef.current = nextCharacters;
      onUpdateCharactersRef.current(nextCharacters);
    } catch {
      /* Swallow upload errors cleanly so tracker data remains intact. */
    } finally {
      if (uploadTokensRef.current.get(uploadKey) === token) {
        uploadTokensRef.current.delete(uploadKey);
      }
    }
  }, []);

  return {
    autoGenerateCharacterAvatars,
    canToggleAutoGenerateCharacterAvatars,
    isUpdatingAutoGenerateCharacterAvatars,
    toggleAutoGenerateCharacterAvatars,
    uploadCharacterAvatar,
  };
}
