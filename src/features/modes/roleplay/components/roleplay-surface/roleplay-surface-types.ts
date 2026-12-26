import type { ComponentProps, RefObject } from "react";
import type { SpritePlacement, SpriteSide } from "../../../../../engine/contracts/types/chat";
import type { SpriteDisplayMode } from "../../../../runtime/visuals/sprite-display-modes";
import type {
  CharacterMap,
  ChatCommonOverlays,
  ExpressionAvatarResolver,
  MessageSelectionToggle,
  MessageWithSwipes,
  PeekPromptData,
  PeekPromptOptions,
  PersonaInfo,
  RegenerateOptions,
} from "../../../shared/chat-ui/index";
import type { SceneOriginRelatedChat } from "../../../shared/scene-ui/SceneInProgressCard";

export interface RoleplaySceneControls {
  onBackToOrigin?: () => void;
  onConclude: () => Promise<unknown>;
  onDiscard: () => Promise<unknown>;
  onConvert: () => Promise<unknown>;
  onReopen: () => Promise<unknown>;
  isForking: boolean;
}

interface RoleplayCharacterRow {
  id: string;
  data: Record<string, unknown>;
  comment?: string | null;
  avatarPath: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
}

export interface RoleplaySurfaceProps {
  activeChatId: string;
  chat: ComponentProps<typeof ChatCommonOverlays>["chat"];
  allChats: readonly SceneOriginRelatedChat[] | undefined;
  chatMeta: Record<string, unknown>;
  chatMode: string;
  isRoleplay: boolean;
  centerCompact: boolean;
  chatBackground: string | null;
  weatherEffects: boolean;
  agentsUiEnabled: boolean;
  expressionAgentEnabled: boolean;
  expressionAvatarsEnabled: boolean;
  expressionAvatarResolver?: ExpressionAvatarResolver;
  encountersEnabled: boolean;
  encounterShown: boolean;
  spritePosition: SpriteSide;
  spriteCharacterIds: string[];
  spriteDisplayModes: SpriteDisplayMode[];
  spriteExpressions: Record<string, string>;
  spritePlacements: Record<string, SpritePlacement>;
  spriteScale: number;
  spriteOpacity: number;
  spriteArrangeMode: boolean;
  enabledAgentTypes: Set<string>;
  chatCharIds: string[];
  allCharacters?: RoleplayCharacterRow[];
  characterMap: CharacterMap;
  characterNames: string[];
  personaInfo?: PersonaInfo;
  messages: MessageWithSwipes[] | undefined;
  msgPayload: Array<{ role: string; characterId?: string | null; content: string }>;
  isLoading: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isStreaming: boolean;
  regenerateMessageId: string | null;
  shouldAnimateMessages: boolean;
  summaryContextSize: number;
  totalMessageCount: number;
  lastAssistantMessageId: string | null;
  settingsOpen: boolean;
  settingsDestination?: string | null;
  filesOpen: boolean;
  galleryOpen: boolean;
  wizardOpen: boolean;
  peekPromptData: PeekPromptData | null;
  deleteDialogMessageId: string | null;
  deleteDialogCanDeleteSwipe: boolean;
  deleteDialogActiveSwipeIndex: number;
  deleteDialogSwipeCount: number;
  multiSelectMode: boolean;
  selectedMessageIds: Set<string>;
  groupChatMode?: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  messagesEndRef: RefObject<HTMLDivElement | null>;
  onLoadMore: () => void;
  onDelete: (messageId: string) => void;
  onRegenerate: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
  onEdit: (messageId: string, content: string) => void | Promise<void>;
  onSetActiveSwipe: (messageId: string, index: number) => void;
  onToggleConversationStart: (messageId: string, current: boolean) => void;
  onToggleHiddenFromAI: (messageId: string, current: boolean) => void;
  onPeekPrompt: (options?: PeekPromptOptions) => void;
  onBranch?: (messageId: string) => void | Promise<void>;
  onCloneSceneFromHere?: (messageId: string) => void;
  isCloneSceneFromHereDisabled?: boolean;
  onToggleSelectMessage: (toggle: MessageSelectionToggle) => void;
  onSummaryContextSizeChange: (size: number) => void;
  onRerunTrackers: () => void;
  onRerunSingleTracker: (agentType: string) => void;
  onRetryFailedAgents: () => void;
  onRetryAgent: (agentType: string) => void;
  onOpenEncounterSetup: () => void;
  sceneControls?: RoleplaySceneControls;
  activeOriginScene?: { chatId: string; name: string } | null;
  onGoToScene?: (sceneChatId: string) => void;
  onOpenSettings: () => void;
  onOpenFiles: () => void;
  onOpenGallery: () => void;
  onCloseSettings: () => void;
  onCloseFiles: () => void;
  onCloseGallery: () => void;
  onIllustrate?: ComponentProps<typeof ChatCommonOverlays>["onIllustrate"];
  onWizardFinish: () => void;
  onWizardCancel: () => void;
  onResumeSetup?: () => void;
  onClosePeekPrompt: () => void;
  onResetSpritePlacements: () => void;
  onSpriteSideChange: (side: SpriteSide) => void;
  onToggleSpriteArrange: () => void;
  onExpressionChange: (
    characterId: string,
    expression: string,
    options?: { immediate?: boolean },
  ) => void | Promise<void>;
  onSpritePlacementChange: (characterId: string, placement: SpritePlacement) => void;
  onDeleteConfirm: () => void;
  onDeleteSwipe: () => void;
  onDeleteMore: () => void;
  onCloseDeleteDialog: () => void;
  onBulkDelete: () => void;
  onCancelMultiSelect: () => void;
  onUnselectAllMessages: () => void;
  onSelectAllAboveSelection: () => void;
  onSelectAllBelowSelection: () => void;
  isGrouped: (index: number) => boolean;
}
