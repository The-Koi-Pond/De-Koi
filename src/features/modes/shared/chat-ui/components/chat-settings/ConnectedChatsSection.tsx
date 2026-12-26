import { Link2, Plus, Unlink } from "lucide-react";
import { useMemo, useState } from "react";
import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { getConnectedChatDisplayName } from "../../../../../../shared/lib/chat-display";
import { useConnectChat, useDisconnectChat } from "../../../../../catalog/chats/index";
import { ChatSettingsSection as Section, PickerDropdown } from "../settings/ChatSettingsSections";
import { ToggleRow } from "./ToggleRow";

type ChatSummaryRow = {
  id: string;
  name?: string | null;
  mode?: string | null;
  connectedChatId?: string | null;
};

export function ConnectedChatSection({ chat, allChats }: { chat: Chat; allChats: ChatSummaryRow[] | undefined }) {
  const connectChat = useConnectChat();
  const disconnectChat = useDisconnectChat();
  const [showPicker, setShowPicker] = useState(false);
  const [search, setSearch] = useState("");

  const linkedChat = useMemo(
    () => (chat.connectedChatId ? ((allChats ?? []).find((c) => c.id === chat.connectedChatId) ?? null) : null),
    [allChats, chat.connectedChatId],
  );

  const availableRoleplayChats = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (allChats ?? []).filter((candidate) => {
      if (candidate.id === chat.id || candidate.mode !== "roleplay" || candidate.connectedChatId) return false;
      if (!query) return true;
      return (candidate.name ?? "").toLowerCase().includes(query);
    });
  }, [allChats, chat.id, search]);

  return (
    <Section
      label="Connected Chat"
      icon={<Link2 size="0.875rem" />}
      help="Link this conversation to a roleplay chat so OOC texting and story context stay connected."
    >
      {chat.connectedChatId ? (
        <div className="flex items-center gap-2.5 rounded-lg bg-[var(--secondary)] px-3 py-2">
          <div className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-[var(--foreground)]">
              {getConnectedChatDisplayName(linkedChat ? { ...linkedChat, name: linkedChat.name ?? "" } : null)}
            </span>
            <span className="block text-[0.625rem] capitalize text-[var(--muted-foreground)]">
              {linkedChat ? (linkedChat.mode ?? "roleplay") : "Deleted"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => disconnectChat.mutate(chat.id)}
            disabled={disconnectChat.isPending}
            title="Disconnect chat"
            aria-label="Disconnect chat"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:opacity-40"
          >
            <Unlink size="0.75rem" />
          </button>
        </div>
      ) : !showPicker ? (
        <button
          type="button"
          onClick={() => {
            setShowPicker(true);
            setSearch("");
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
        >
          <Plus size="0.75rem" /> Link to Roleplay
        </button>
      ) : (
        <PickerDropdown
          search={search}
          onSearchChange={setSearch}
          onClose={() => setShowPicker(false)}
          placeholder="Search roleplay chats…"
        >
          {availableRoleplayChats.length === 0 ? (
            <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">No available roleplay chats.</p>
          ) : (
            availableRoleplayChats.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                onClick={() => {
                  connectChat.mutate({ chatId: chat.id, targetChatId: candidate.id });
                  setShowPicker(false);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]"
              >
                <span className="min-w-0 flex-1 truncate">{candidate.name || "Untitled roleplay"}</span>
              </button>
            ))
          )}
        </PickerDropdown>
      )}
    </Section>
  );
}

export function ConnectedConversationSection({
  chat,
  metadata,
  allChats,
  onMetadataPatch,
}: {
  chat: Chat;
  metadata: Record<string, unknown>;
  allChats: ChatSummaryRow[] | undefined;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}) {
  const disconnectChat = useDisconnectChat();
  const linkedChat = useMemo(
    () => (chat.connectedChatId ? ((allChats ?? []).find((c) => c.id === chat.connectedChatId) ?? null) : null),
    [allChats, chat.connectedChatId],
  );
  const roleplayDmCommandsEnabled = metadata.roleplayDmCommandsEnabled === true;

  return (
    <Section
      label="Connected Conversation"
      icon={<Link2 size="0.875rem" />}
      help="Manage the OOC conversation linked to this roleplay and character direct-message commands."
    >
      <div className="space-y-2.5">
        {chat.connectedChatId ? (
          <div className="flex items-center gap-2.5 rounded-lg bg-[var(--secondary)] px-3 py-2">
            <div className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium text-[var(--foreground)]">
                {getConnectedChatDisplayName(linkedChat ? { ...linkedChat, name: linkedChat.name ?? "" } : null)}
              </span>
              <span className="block text-[0.625rem] capitalize text-[var(--muted-foreground)]">
                {linkedChat ? (linkedChat.mode ?? "conversation") : "Deleted"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => disconnectChat.mutate(chat.id)}
              disabled={disconnectChat.isPending}
              title="Disconnect conversation"
              aria-label="Disconnect conversation"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)] disabled:opacity-40"
            >
              <Unlink size="0.75rem" />
            </button>
          </div>
        ) : (
          <p className="rounded-lg bg-[var(--secondary)]/60 px-3 py-2 text-[0.625rem] leading-relaxed text-[var(--muted-foreground)]">
            No OOC conversation is linked. Direct-message commands can still create new Conversation DMs.
          </p>
        )}

        <ToggleRow
          label="Allow character DMs"
          description="Let roleplay characters send direct messages in Conversation mode."
          checked={roleplayDmCommandsEnabled}
          onToggle={() => onMetadataPatch({ roleplayDmCommandsEnabled: !roleplayDmCommandsEnabled })}
        />
      </div>
    </Section>
  );
}
