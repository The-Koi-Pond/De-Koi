import type { DragEvent } from "react";
import { CheckSquare, GitBranch, Square, Star, Tag, Trash2 } from "lucide-react";

import type { ChatListItem } from "../../../features/catalog/chats/sidebar";
import {
  CatalogRowActions,
  catalogRowActionsRowProps,
  type CatalogRowAction,
} from "../../../features/catalog/components/CatalogPanelControls";
import { ModeIcon } from "../../../shared/components/ModeIcon";
import { AvatarImage } from "../../../shared/components/ui/AvatarImage";
import { normalizeChatCharacterIds, parseChatMetadata } from "../../../shared/lib/chat-display";
import { presenceDotClass } from "../../../shared/lib/status-shapes";
import { cn } from "../../../shared/lib/utils";
import type { ChatSidebarCharacterAvatar } from "../chat-sidebar-character-avatars";
import { chatRowCharacterNames, formatChatLastActive } from "../chat-sidebar-meta";
import { CHAT_ROW_TITLE_CLASS_NAME } from "../chat-sidebar-row-layout";
import { CHAT_MODE_LUCIDE_ICONS } from "../ChatModeSwitch";
import { predictiveChatIntentHandlers, type PredictiveChatCandidate } from "../predictive-chat-preload";
import { TAB_ACCENT_BAR_CLASS } from "./chat-sidebar-helpers";

export interface ChatSidebarRowItemProps {
  chat: ChatListItem;
  branchCount: number;
  depth: 0 | 1;
  isActive: boolean;
  unreadCount: number;
  now: number;
  multiSelectMode: boolean;
  isSelected: boolean;
  canDragToFolder: boolean;
  isDragging: boolean;
  characterLookup: ReadonlyMap<string, ChatSidebarCharacterAvatar>;
  onSelectChat: (chat: ChatListItem) => void;
  onToggleSelect: (chatId: string) => void;
  onPreloadChat: (chat: PredictiveChatCandidate) => void;
  onEditTags: (chat: ChatListItem) => void;
  onTogglePin: (chat: ChatListItem, pinned: boolean) => void;
  onRequestDelete: (chat: ChatListItem, branchCount: number) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>, chatId: string) => void;
  onDragEnd: () => void;
}

function AvatarThumb({ avatar, className }: { avatar: ChatSidebarCharacterAvatar; className: string }) {
  if (avatar.hasAvatarSource) {
    return (
      <AvatarImage
        src={avatar.avatarUrl}
        avatarFilePath={avatar.avatarFilePath}
        avatarFilename={avatar.avatarFilename}
        crop={avatar.avatarCrop}
        alt=""
        thumbnailSize={64}
        className={cn("rounded-lg", className)}
      />
    );
  }
  return (
    <span
      className={cn(
        "flex items-center justify-center rounded-lg bg-[var(--secondary)] text-xs font-semibold text-[var(--muted-foreground)]",
        className,
      )}
    >
      {avatar.name[0]?.toUpperCase() ?? "?"}
    </span>
  );
}

export function ChatSidebarRowItem({
  chat,
  branchCount,
  depth,
  isActive,
  unreadCount,
  now,
  multiSelectMode,
  isSelected,
  canDragToFolder,
  isDragging,
  characterLookup,
  onSelectChat,
  onToggleSelect,
  onPreloadChat,
  onEditTags,
  onTogglePin,
  onRequestDelete,
  onDragStart,
  onDragEnd,
}: ChatSidebarRowItemProps) {
  const metadata = parseChatMetadata(chat.metadata);
  const pinned = metadata.pinned === true;
  const characterIds = normalizeChatCharacterIds(chat.characterIds);
  const avatars = characterIds
    .map((id) => characterLookup.get(id))
    .filter((item): item is ChatSidebarCharacterAvatar => item !== undefined);
  const characterNames = avatars.map((avatar) => avatar.name);
  const displayName = chat.name?.trim() || "Untitled chat";
  const lastActive = formatChatLastActive(chat.updatedAt, now);
  const extraNames = chatRowCharacterNames(displayName, characterNames);
  const metaSummary = [lastActive, extraNames].filter(Boolean).join(" · ");

  const preloadHandlers = multiSelectMode ? {} : predictiveChatIntentHandlers(chat, onPreloadChat);
  const rowActions: CatalogRowAction[] = [
    {
      key: "tags",
      label: `Edit tags for ${displayName}`,
      title: "Edit tags",
      icon: <Tag size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--foreground)]",
      onClick: () => onEditTags(chat),
    },
    {
      key: "pin",
      label: pinned ? `Unpin ${displayName}` : `Pin ${displayName}`,
      title: pinned ? "Unpin chat" : "Pin chat",
      icon: <Star size="0.75rem" aria-hidden="true" className={pinned ? "fill-amber-400 text-amber-400" : undefined} />,
      className: pinned
        ? "text-amber-400 hover:bg-amber-400/15"
        : "text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-amber-400",
      onClick: () => onTogglePin(chat, !pinned),
    },
    {
      key: "delete",
      label: `Delete ${displayName}`,
      title: "Delete chat",
      icon: <Trash2 size="0.75rem" aria-hidden="true" />,
      className: "text-[var(--muted-foreground)] hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]",
      onClick: () => onRequestDelete(chat, branchCount),
    },
  ];
  const actionRowLayout = multiSelectMode ? null : catalogRowActionsRowProps(rowActions.length);

  const handleActivate = () => {
    if (multiSelectMode) {
      onToggleSelect(chat.id);
    } else {
      onSelectChat(chat);
    }
  };

  return (
    <div
      data-chat-id={chat.id}
      draggable={!multiSelectMode && canDragToFolder}
      onDragStart={(event) => {
        if (multiSelectMode || !canDragToFolder) return;
        onDragStart(event, chat.id);
      }}
      onDragEnd={onDragEnd}
      {...preloadHandlers}
      style={actionRowLayout?.style}
      className={cn(
        "group relative flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors",
        depth === 1 && "ml-4",
        isActive && !multiSelectMode
          ? "bg-[var(--sidebar-accent)]/70 text-[var(--foreground)]"
          : isSelected && multiSelectMode
            ? "bg-[var(--primary)]/12 text-[var(--foreground)]"
            : "hover:bg-[var(--sidebar-accent)]/40",
        isDragging && "opacity-50",
        actionRowLayout?.className,
      )}
    >
      {isActive && !multiSelectMode && (
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-y-2 left-0.5 w-1 rounded-full",
            TAB_ACCENT_BAR_CLASS[chat.mode] ?? "bg-[var(--primary)]",
          )}
        />
      )}

      {multiSelectMode && (
        <button
          type="button"
          onClick={() => onToggleSelect(chat.id)}
          aria-label={isSelected ? `Deselect ${displayName}` : `Select ${displayName}`}
          aria-pressed={isSelected}
          className="shrink-0 text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          {isSelected ? (
            <CheckSquare size="1rem" className="text-[var(--primary)]" aria-hidden="true" />
          ) : (
            <Square size="1rem" aria-hidden="true" />
          )}
        </button>
      )}

      {/* Avatar(s) + unread badge */}
      <div className="relative h-9 w-9 shrink-0">
        {avatars.length === 0 ? (
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--secondary)] text-[var(--muted-foreground)]">
            <ModeIcon mode={chat.mode} fallback={CHAT_MODE_LUCIDE_ICONS[chat.mode]("1rem")} size="1.125rem" />
          </div>
        ) : avatars.length === 1 ? (
          <>
            <AvatarThumb avatar={avatars[0]!} className="h-9 w-9" />
            {chat.mode === "conversation" && (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--sidebar)]",
                  presenceDotClass(avatars[0]!.conversationStatus),
                )}
              />
            )}
          </>
        ) : (
          <div className="relative h-9 w-9">
            <div className="absolute left-0 top-0 h-6 w-6 overflow-hidden rounded-md ring-1 ring-[var(--sidebar)]">
              <AvatarThumb avatar={avatars[0]!} className="h-6 w-6" />
            </div>
            <div className="absolute bottom-0 right-0 h-6 w-6 overflow-hidden rounded-md ring-2 ring-[var(--sidebar)]">
              <AvatarThumb avatar={avatars[1]!} className="h-6 w-6" />
            </div>
          </div>
        )}

        {unreadCount > 0 && !isActive && (
          <span
            aria-label={`${unreadCount} unread`}
            className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[0.5625rem] font-bold leading-none text-white shadow-sm"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </div>

      {/* Title & metadata */}
      <div
        role="button"
        tabIndex={0}
        data-row-action=""
        onClick={handleActivate}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            handleActivate();
          }
        }}
        className={cn(
          CHAT_ROW_TITLE_CLASS_NAME,
          "cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
        )}
      >
        <div className="flex min-w-0 items-center gap-1">
          <span className="truncate text-xs font-medium text-[var(--foreground)]">{displayName}</span>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[0.625rem] text-[var(--muted-foreground)]">
          {pinned && <Star size="0.625rem" className="shrink-0 fill-amber-400 text-amber-400" aria-label="Pinned" />}
          {branchCount > 1 && (
            <span
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--secondary)] px-1.5 py-px text-[0.5625rem] font-medium text-[var(--foreground)]/80"
              title={`${branchCount} branches`}
            >
              <GitBranch size="0.5625rem" aria-hidden="true" />
              {branchCount}
            </span>
          )}
          {metaSummary && <span className="min-w-0 truncate">{metaSummary}</span>}
        </div>
      </div>

      {!multiSelectMode && <CatalogRowActions actions={rowActions} collapseOnPhone />}
    </div>
  );
}
