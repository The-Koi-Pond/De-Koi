import { lazy, Suspense } from "react";
import { ArrowLeftRight, FolderOpen, Image, Phone, ScrollText, Settings } from "lucide-react";
import { AvatarImage } from "../../../../../shared/components/ui/AvatarImage";
import { presenceDotClass } from "../../../../../shared/lib/status-shapes";
import { cn } from "../../../../../shared/lib/utils";
import { ActiveWorldInfoButton } from "../../../../runtime/visuals/index";
import { ChatBranchSelector, MakeFromThisButton } from "../../../shared/chat-ui/index";
import { getConversationCharacterStatusDetail, getConversationCharacterStatusTitle } from "../../status-display";
import { formatCharacterListSummary } from "./conversation-view-helpers";
import type { ResolvedConversationCharacter } from "./types";

const SummaryPopover = lazy(() =>
  import("../../../shared/chat-ui/index").then((module) => ({ default: module.SummaryPopover })),
);

const TOOLBAR_BUTTON_CLASS =
  "flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--background)]/70 text-[var(--muted-foreground)] backdrop-blur-md transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]";

interface ConversationHeaderBarProps {
  chatId: string;
  chatName?: string;
  chatGroupId?: string | null;
  characters: ResolvedConversationCharacter[];
  callCharacter: ResolvedConversationCharacter | null;
  summary: string | null;
  summaryContextSize: number;
  totalMessageCount: number;
  summaryOpen: boolean;
  isMobile: boolean;
  connectedChatName?: string;
  onOpenProfile: (characterId: string, anchorRect: DOMRect) => void;
  onToggleSummary: () => void;
  onCloseSummary: () => void;
  onSummaryContextSizeChange: (size: number) => void;
  onStartVoiceCall: () => void;
  onOpenMakeFrom: () => void;
  onOpenGallery: () => void;
  onOpenFiles: () => void;
  onSwitchChat?: () => void;
  onOpenSettings: () => void;
}

export function ConversationHeaderBar({
  chatId,
  chatName,
  chatGroupId,
  characters,
  callCharacter,
  summary,
  summaryContextSize,
  totalMessageCount,
  summaryOpen,
  isMobile,
  connectedChatName,
  onOpenProfile,
  onToggleSummary,
  onCloseSummary,
  onSummaryContextSizeChange,
  onStartVoiceCall,
  onOpenMakeFrom,
  onOpenGallery,
  onOpenFiles,
  onSwitchChat,
  onOpenSettings,
}: ConversationHeaderBarProps) {
  const singleCharacter = characters.length === 1 ? characters[0]! : null;
  const singleStatusDetail = singleCharacter ? getConversationCharacterStatusDetail(singleCharacter) : null;
  const stackedCharacters = characters.slice(0, 3);
  const multiSummaryLabel = formatCharacterListSummary(characters.map((c) => c.name));

  return (
    <div className="sticky top-0 z-10 hidden items-center justify-between gap-3 px-4 py-2 md:flex">
      <div className="flex min-w-0 items-center">
        {singleCharacter ? (
          <button
            type="button"
            title={`Open ${singleCharacter.name} profile`}
            aria-label={`Open ${singleCharacter.name} profile`}
            onClick={(event) => onOpenProfile(singleCharacter.id, event.currentTarget.getBoundingClientRect())}
            className="flex max-w-md items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--background)]/70 py-1 pl-1.5 pr-3 text-left backdrop-blur-md transition-colors hover:bg-[var(--accent)]/80"
          >
            <span className="relative h-5 w-5 shrink-0">
              {singleCharacter.avatarUrl || singleCharacter.avatarFilePath || singleCharacter.avatarFilename ? (
                <AvatarImage
                  src={singleCharacter.avatarUrl}
                  avatarFilePath={singleCharacter.avatarFilePath}
                  avatarFilename={singleCharacter.avatarFilename}
                  alt={singleCharacter.name}
                  crop={singleCharacter.avatarCrop}
                  thumbnailSize={64}
                  className="h-5 w-5 rounded-full"
                />
              ) : (
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)]/20 text-[10px] font-semibold text-[var(--primary)]">
                  {singleCharacter.name.charAt(0).toUpperCase()}
                </span>
              )}
              <span
                className={cn(
                  "absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-1 ring-[var(--background)]",
                  presenceDotClass(singleCharacter.conversationStatus),
                )}
              />
            </span>
            <span className="truncate text-xs font-semibold text-[var(--foreground)]">{singleCharacter.name}</span>
            {singleStatusDetail && (
              <span className="truncate text-[11px] text-[var(--muted-foreground)]">{singleStatusDetail}</span>
            )}
          </button>
        ) : characters.length > 1 ? (
          <div className="flex max-w-md items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--background)]/70 py-1 pl-1.5 pr-3 backdrop-blur-md">
            <div className="flex items-center -space-x-1.5">
              {stackedCharacters.map((char) => (
                <button
                  key={char.id}
                  type="button"
                  title={getConversationCharacterStatusTitle(char, `Open ${char.name} profile`)}
                  aria-label={`Open ${char.name} profile`}
                  onClick={(event) => onOpenProfile(char.id, event.currentTarget.getBoundingClientRect())}
                  className="relative h-5 w-5 shrink-0 rounded-full ring-2 ring-[var(--background)] transition-transform hover:z-10 hover:scale-110"
                >
                  {char.avatarUrl || char.avatarFilePath || char.avatarFilename ? (
                    <AvatarImage
                      src={char.avatarUrl}
                      avatarFilePath={char.avatarFilePath}
                      avatarFilename={char.avatarFilename}
                      alt={char.name}
                      crop={char.avatarCrop}
                      thumbnailSize={64}
                      className="h-5 w-5 rounded-full"
                    />
                  ) : (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)]/20 text-[10px] font-semibold text-[var(--primary)]">
                      {char.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span
                    className={cn(
                      "absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full ring-1 ring-[var(--background)]",
                      presenceDotClass(char.conversationStatus),
                    )}
                  />
                </button>
              ))}
            </div>
            <span className="truncate text-xs font-semibold text-[var(--foreground)]">{multiSummaryLabel}</span>
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <ChatBranchSelector
          activeChatId={chatId}
          activeChatName={chatName}
          groupId={chatGroupId}
          variant="conversation"
        />

        <div className="relative">
          <button
            type="button"
            aria-label="Chat Summary"
            title="Chat Summary"
            onClick={onToggleSummary}
            className={cn(
              TOOLBAR_BUTTON_CLASS,
              summaryOpen && "border-[var(--primary)]/50 bg-[var(--primary)]/15 text-[var(--primary)]",
            )}
          >
            <ScrollText size="0.875rem" />
          </button>
          {summaryOpen && !isMobile && (
            <Suspense fallback={null}>
              <SummaryPopover
                chatId={chatId}
                summary={summary}
                contextSize={summaryContextSize}
                totalMessageCount={totalMessageCount}
                onContextSizeChange={onSummaryContextSizeChange}
                onClose={onCloseSummary}
              />
            </Suspense>
          )}
        </div>

        <ActiveWorldInfoButton chatId={chatId} />

        {callCharacter && (
          <button
            type="button"
            aria-label={`Voice call with ${callCharacter.name}`}
            title={`Voice call with ${callCharacter.name}`}
            onClick={onStartVoiceCall}
            className={TOOLBAR_BUTTON_CLASS}
          >
            <Phone size="0.875rem" />
          </button>
        )}

        <MakeFromThisButton onClick={onOpenMakeFrom} className="max-md:hidden" />

        <button
          type="button"
          aria-label="Gallery"
          title="Gallery"
          onClick={onOpenGallery}
          className={TOOLBAR_BUTTON_CLASS}
        >
          <Image size="0.875rem" />
        </button>

        <button
          type="button"
          aria-label="Chat Files"
          title="Chat Files"
          onClick={onOpenFiles}
          className={TOOLBAR_BUTTON_CLASS}
        >
          <FolderOpen size="0.875rem" />
        </button>

        {onSwitchChat && (
          <button
            type="button"
            aria-label={connectedChatName ? `Switch to ${connectedChatName}` : "Switch Chat"}
            title={connectedChatName ? `Switch to ${connectedChatName}` : "Switch Chat"}
            onClick={onSwitchChat}
            className={TOOLBAR_BUTTON_CLASS}
          >
            <ArrowLeftRight size="0.875rem" />
          </button>
        )}

        <button
          type="button"
          aria-label="Chat Settings"
          title="Chat Settings"
          onClick={onOpenSettings}
          className={TOOLBAR_BUTTON_CLASS}
        >
          <Settings size="0.875rem" />
        </button>
      </div>
    </div>
  );
}
