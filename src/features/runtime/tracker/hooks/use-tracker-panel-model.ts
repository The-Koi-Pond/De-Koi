import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { enabledChatAgentIds } from "../../../../engine/contracts/types/agent";
import type { Message } from "../../../../engine/contracts/types/chat";
import type { Persona } from "../../../../engine/contracts/types/persona";
import type { PresentCharacter } from "../../../../engine/contracts/types/tracker-state";
import { storageApi } from "../../../../shared/api/storage-api";
import { parseCharacterDisplayData } from "../../../../shared/lib/character-display";
import {
  addAliasLookups,
  addExactNameLookups,
  normalizeMaybeJsonStringArray,
} from "../../../../shared/lib/tracker-metadata";
import { useChatStore } from "../../../../shared/stores/chat.store";
import {
  useUIStore,
  type TrackerDataPanelSection,
  type TrackerPanelSide,
  type TrackerPanelSizeProfile,
  type TrackerTemperatureUnit,
  type TrackerThoughtBubbleDisplay,
} from "../../../../shared/stores/ui.store";
import { characterAvatarUrl, useCharacterSummaries, type CharacterSummary } from "../../../catalog/characters/index";
import {
  chatKeys,
  preserveRecentMessageContentEdit,
  sanitizeTimelineMessage,
  timelineMessageProjection,
  useChat,
  withoutPendingMessageDeletes,
} from "../../../catalog/chats/index";
import { usePersonas } from "../../../catalog/personas/index";
import {
  TRACKER_SECTION_AGENT_TYPES,
  useTrackerStateController,
  type TrackerStateController,
} from "../../world-state/index";
import { getCharacterProfileColors } from "../components/tracker-character-profile-style";
import {
  getLatestSpriteExpressionsFromMessages,
  normalizeLookupText,
  normalizeSpriteExpressionMap,
  parseMetadataRecord,
} from "../components/tracker-metadata.helpers";
import type { TrackerProfileColors } from "../components/tracker-profile-colors";
import { isSpriteLookupCharacterId } from "../components/tracker-sprite.helpers";
import { useFeaturedCharacterCards } from "./use-featured-character-cards";

interface CharacterSpriteLookup {
  knownIds: Set<string>;
  idByName: Map<string, string>;
  pictureById: Map<string, string>;
  profileColorsById: Map<string, TrackerProfileColors>;
}

export interface TrackerPanelModel extends TrackerStateController {
  activeChatId: string | null;
  chatMeta: Record<string, unknown>;
  trackerPanelSide: TrackerPanelSide;
  trackerPanelCollapsedSections: Partial<Record<TrackerDataPanelSection, boolean>>;
  trackerPanelSectionOrder: TrackerDataPanelSection[];
  trackerPanelUseExpressionSprites: boolean;
  trackerPanelThoughtBubbleDisplay: TrackerThoughtBubbleDisplay;
  trackerPanelDockedThoughtsAlwaysVisible: boolean;
  trackerPanelSizeProfile: TrackerPanelSizeProfile;
  trackerTemperatureUnit: TrackerTemperatureUnit;
  setTrackerPanelOpen: (open: boolean) => void;
  setTrackerPanelSide: (side: TrackerPanelSide) => void;
  setTrackerPanelSizeProfile: (profile: TrackerPanelSizeProfile) => void;
  toggleTrackerPanelSectionCollapsed: (section: TrackerDataPanelSection) => void;
  enabledAgentTypes: Set<string>;
  orderedTrackerSections: TrackerDataPanelSection[];
  hasFixedTrackerPanel: boolean;
  showTrackerSections: boolean;
  activePersona: Persona | null;
  spriteExpressions: Record<string, string>;
  characterSpriteLookup: CharacterSpriteLookup;
  resolveSpriteCharacterId: (character: PresentCharacter) => string | null;
  featuredCharacterCards: Set<string>;
  toggleFeaturedCharacterCard: (key: string) => void;
  removeFeaturedCharacterCard: (key: string) => void;
}

export function useTrackerPanelModel(): TrackerPanelModel {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const trackerPanelSide = useUIStore((s) => s.trackerPanelSide);
  const trackerPanelCollapsedSections = useUIStore((s) => s.trackerPanelCollapsedSections);
  const trackerPanelSectionOrder = useUIStore((s) => s.trackerPanelSectionOrder);
  const trackerPanelUseExpressionSprites = useUIStore((s) => s.trackerPanelUseExpressionSprites);
  const trackerPanelThoughtBubbleDisplay = useUIStore((s) => s.trackerPanelThoughtBubbleDisplay);
  const trackerPanelDockedThoughtsAlwaysVisible = useUIStore((s) => s.trackerPanelDockedThoughtsAlwaysVisible);
  const trackerPanelSizeProfile = useUIStore((s) => s.trackerPanelSizeProfile);
  const trackerTemperatureUnit = useUIStore((s) => s.trackerTemperatureUnit);
  const setTrackerPanelOpen = useUIStore((s) => s.setTrackerPanelOpen);
  const setTrackerPanelSide = useUIStore((s) => s.setTrackerPanelSide);
  const setTrackerPanelSizeProfile = useUIStore((s) => s.setTrackerPanelSizeProfile);
  const toggleTrackerPanelSectionCollapsed = useUIStore((s) => s.toggleTrackerPanelSectionCollapsed);

  const { data: chat } = useChat(activeChatId);
  const chatMeta = useMemo(() => parseMetadataRecord(chat?.metadata), [chat?.metadata]);
  const chatMode =
    (chat as { mode?: string; chatMode?: string } | null | undefined)?.mode ??
    (chat as { chatMode?: string } | null | undefined)?.chatMode ??
    "roleplay";

  const enabledAgentTypes = useMemo(() => new Set(enabledChatAgentIds(chatMeta, chatMode)), [chatMeta, chatMode]);

  const orderedTrackerSections = useMemo(
    () => trackerPanelSectionOrder.filter((section) => enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES[section])),
    [enabledAgentTypes, trackerPanelSectionOrder],
  );

  const hasFixedTrackerPanel = orderedTrackerSections.length > 0;
  const personaTrackerEnabled = enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.persona);
  const characterTrackerEnabled = enabledAgentTypes.has(TRACKER_SECTION_AGENT_TYPES.characters);

  const shouldQuerySpriteMessages =
    !!activeChatId &&
    trackerPanelUseExpressionSprites &&
    enabledAgentTypes.has("expression") &&
    (personaTrackerEnabled || characterTrackerEnabled);

  const { data: cachedMessages } = useQuery({
    queryKey: [...chatKeys.messages(activeChatId ?? ""), "tracker-sprite-expressions", 20],
    queryFn: async (): Promise<Message[]> => {
      if (!activeChatId) return [];
      const messages = await storageApi.listChatMessages<Message>(activeChatId, {
        ...timelineMessageProjection({ limit: 20 }),
      });
      return withoutPendingMessageDeletes(activeChatId, messages).map((message) =>
        preserveRecentMessageContentEdit(activeChatId, sanitizeTimelineMessage(message)),
      );
    },
    enabled: shouldQuerySpriteMessages,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const { data: charactersData } = useCharacterSummaries(!!activeChatId && characterTrackerEnabled);
  const { data: personasData } = usePersonas(!!activeChatId && personaTrackerEnabled);

  const characterSpriteLookup = useMemo<CharacterSpriteLookup>(() => {
    const knownIds = new Set<string>();
    const idByName = new Map<string, string>();
    const pictureById = new Map<string, string>();
    const profileColorsById = new Map<string, TrackerProfileColors>();

    const characters = Array.isArray(charactersData) ? (charactersData as CharacterSummary[]) : [];
    const activeChatCharacterIdSet = new Set(normalizeMaybeJsonStringArray(chat?.characterIds));
    const displayRows = characters
      .filter((character): character is CharacterSummary => typeof character?.id === "string" && !!character.id)
      .map((character) => {
        knownIds.add(character.id);
        const avatarUrl = characterAvatarUrl(character);
        if (avatarUrl) pictureById.set(character.id, avatarUrl);
        const profileColors = getCharacterProfileColors(character.data);
        if (profileColors) profileColorsById.set(character.id, profileColors);
        return {
          character,
          display: parseCharacterDisplayData({ data: character.data, comment: character.comment }),
        };
      });

    const chatDisplayRows = displayRows.filter(({ character }) => activeChatCharacterIdSet.has(character.id));
    const fallbackDisplayRows = displayRows.filter(({ character }) => !activeChatCharacterIdSet.has(character.id));

    addExactNameLookups(chatDisplayRows, idByName);
    addAliasLookups(chatDisplayRows, idByName);
    addExactNameLookups(fallbackDisplayRows, idByName);
    addAliasLookups(fallbackDisplayRows, idByName);

    return {
      knownIds,
      idByName,
      pictureById,
      profileColorsById,
    };
  }, [charactersData, chat?.characterIds]);

  const resolveSpriteCharacterId = useCallback(
    (character: PresentCharacter): string | null => {
      const rawId = character.characterId?.trim() ?? "";
      if (rawId && characterSpriteLookup.knownIds.has(rawId)) return rawId;

      const byRawId = rawId ? characterSpriteLookup.idByName.get(normalizeLookupText(rawId)) : undefined;
      if (byRawId) return byRawId;

      const byName = characterSpriteLookup.idByName.get(normalizeLookupText(character.name));
      if (byName) return byName;

      return isSpriteLookupCharacterId(rawId) ? rawId : null;
    },
    [characterSpriteLookup],
  );

  const spriteExpressions = useMemo(
    () =>
      getLatestSpriteExpressionsFromMessages(cachedMessages) ??
      normalizeSpriteExpressionMap(chatMeta.spriteExpressions),
    [cachedMessages, chatMeta.spriteExpressions],
  );

  const activePersona = useMemo<Persona | null>(() => {
    const personas = Array.isArray(personasData) ? (personasData as Persona[]) : [];
    const chatPersonaId = typeof chat?.personaId === "string" && chat.personaId.trim() ? chat.personaId.trim() : null;
    if (chatPersonaId) {
      const matched = personas.find((persona) => persona.id === chatPersonaId);
      if (matched) return matched;
    }
    return personas.find((persona) => persona.isActive) ?? null;
  }, [chat?.personaId, personasData]);

  const { featuredCharacterCards, removeFeaturedCharacterCard, toggleFeaturedCharacterCard } =
    useFeaturedCharacterCards({ activeChatId, chatMeta });

  const trackerState = useTrackerStateController(activeChatId, "tracker-data-sidebar", hasFixedTrackerPanel);

  const showTrackerSections =
    !!activeChatId && !trackerState.isLoadingTrackerState && !!trackerState.gameState && hasFixedTrackerPanel;

  return {
    ...trackerState,
    activeChatId,
    chatMeta,
    trackerPanelSide,
    trackerPanelCollapsedSections,
    trackerPanelSectionOrder,
    trackerPanelUseExpressionSprites,
    trackerPanelThoughtBubbleDisplay,
    trackerPanelDockedThoughtsAlwaysVisible,
    trackerPanelSizeProfile,
    trackerTemperatureUnit,
    setTrackerPanelOpen,
    setTrackerPanelSide,
    setTrackerPanelSizeProfile,
    toggleTrackerPanelSectionCollapsed,
    enabledAgentTypes,
    orderedTrackerSections,
    hasFixedTrackerPanel,
    showTrackerSections,
    activePersona,
    spriteExpressions,
    characterSpriteLookup,
    resolveSpriteCharacterId,
    featuredCharacterCards,
    toggleFeaturedCharacterCard,
    removeFeaturedCharacterCard,
  };
}
