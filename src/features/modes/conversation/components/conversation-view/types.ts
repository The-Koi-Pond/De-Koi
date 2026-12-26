import type { Message } from "../../../../../engine/contracts/types/chat";
import type { AvatarCropValue } from "../../../../../shared/lib/utils";
import type { CharacterPublicProfilePopoverAnchor } from "../../../../catalog/characters/index";
import type {
  CharacterMap,
  MessageSelectionToggle,
  PeekPromptOptions,
  PersonaInfo,
  RegenerateOptions,
  SaveMomentSource,
} from "../../../shared/chat-ui/index";

type ConversationCharacterRecord = {
  id: string;
  data: Record<string, unknown>;
  comment?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
};

export interface ConversationViewProps {
  chatId: string;
  messages: Message[] | undefined;
  isLoading: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  pageCount: number;
  totalMessageCount: number;
  characterMap: CharacterMap;
  characterNames: string[];
  personaInfo?: PersonaInfo;
  chatMeta: Record<string, unknown>;
  chatName?: string;
  chatGroupId?: string | null;
  chatCharIds: string[];
  allCharacters?: ConversationCharacterRecord[];
  typingStyledCharacterIds?: Set<string>;
  onDelete: (messageId: string) => void;
  onRegenerate: (messageId: string, options?: RegenerateOptions) => void | Promise<void>;
  onEdit: (messageId: string, content: string) => void | Promise<void>;
  onEditAndResend?: (messageId: string, content: string) => Promise<void>;
  onSetActiveSwipe: (messageId: string, index: number) => void;
  onPeekPrompt: (options?: PeekPromptOptions) => void;
  onToggleHiddenFromAI?: (messageId: string, current: boolean) => void;
  onBranch: (messageId: string) => void;
  onSaveMomentSummary?: (source: SaveMomentSource) => void;
  onIllustrate?: (source?: SaveMomentSource) => void | Promise<void>;
  lastAssistantMessageId: string | null;
  onOpenSettings: () => void;
  onOpenFiles: () => void;
  onOpenGallery: () => void;
  multiSelectMode?: boolean;
  selectedMessageIds?: Set<string>;
  onToggleSelectMessage?: (toggle: MessageSelectionToggle) => void;
  connectedChatName?: string;
  onSwitchChat?: () => void;
  activeOriginScene?: { chatId: string; name: string } | null;
  onGoToScene?: (sceneChatId: string) => void;
}

export type ResolvedConversationCharacter = {
  id: string;
  name: string;
  avatarUrl: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  avatarCrop?: AvatarCropValue | null;
  conversationStatus?: "online" | "idle" | "dnd" | "offline";
  conversationStatusMessage?: string;
  conversationActivity?: string;
  conversationAvailabilityExplanation?: string;
};

export type BubbleGroupPosition = "single" | "first" | "middle" | "last";

export type PreparedConversationItem = {
  message: Message;
  displayMessage: Message;
  originalContent?: string;
  contentParts?: string[];
  showDaySeparator: boolean;
  dayLabel: string;
  isGrouped: boolean;
  bubbleGroupPosition: BubbleGroupPosition;
  orderIndex: number;
};

export type ProfilePopoverState = {
  characterId: string;
  anchorRect: CharacterPublicProfilePopoverAnchor;
};
