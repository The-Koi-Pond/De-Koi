import { FolderOpen, GripVertical, Info, Plus, Trash2, Users } from "lucide-react";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import { toast } from "sonner";
import type { CharacterGroup } from "../../../../../../engine/contracts/types/character";
import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { storageApi } from "../../../../../../shared/api/storage-api";
import { AvatarImage } from "../../../../../../shared/components/ui/AvatarImage";
import { getCharacterTitle, parseCharacterDisplayData } from "../../../../../../shared/lib/character-display";
import { dispatchMusicPlaybackEvent } from "../../../../../../shared/lib/music-playback-events";
import { cn, type AvatarCrop } from "../../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import {
  buildCharacterMusicPlaybackCue,
  characterMusicOptionCount,
  CharacterPublicProfilePopover,
  type CharacterPublicProfilePopoverAnchor,
  readCharacterMusicProfile,
  resolveCharacterPublicProfile,
  useCharacterSummaries,
} from "../../../../../catalog/characters/index";
import { useUpdateChat, useUpdateChatMetadata } from "../../../../../catalog/chats/index";
import { getSpriteOwnerKeysForCharacterId } from "../../../../../runtime/visuals/sprite-owner-keys";
import { normalizeSpritePlacements } from "../../../../../runtime/visuals/sprite-placement";
import {
  characterSearchValues,
  mergeDrawerCharacters,
  searchValuesMatchTerms,
  splitSearchTerms,
  type DrawerCharacter,
} from "../../lib/chat-settings-character-search";
import { metadataStringArray } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section, PickerDropdown } from "../settings/ChatSettingsSections";
import type { FirstMessagePrompt } from "./chat-settings-helpers";

interface CharactersSectionProps {
  chat: Chat;
  metadata: Record<string, unknown>;
  isConversation: boolean;
  chatCharIds: string[];
  selectedCharacters: DrawerCharacter[];
  characterGroups: CharacterGroup[];
  onCloseDrawer: () => void;
  onPromptFirstMessage: (prompt: FirstMessagePrompt) => void;
}

export function CharactersSection({
  chat,
  metadata,
  isConversation,
  chatCharIds,
  selectedCharacters,
  characterGroups,
  onCloseDrawer,
  onPromptFirstMessage,
}: CharactersSectionProps) {
  const updateChat = useUpdateChat();
  const updateMeta = useUpdateChatMetadata();

  const [showCharPicker, setShowCharPicker] = useState(false);
  const [charSearch, setCharSearch] = useState("");
  const [debouncedCharSearch, setDebouncedCharSearch] = useState("");
  const [showGroupPicker, setShowGroupPicker] = useState(false);
  const [groupSearch, setGroupSearch] = useState("");

  const [draggedCharId, setDraggedCharId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{ charId: string; position: "before" | "after" } | null>(null);

  const [profilePopover, setProfilePopover] = useState<{
    charId: string;
    anchorRect: CharacterPublicProfilePopoverAnchor;
  } | null>(null);
  const [musicProfilePickIndexes, setMusicProfilePickIndexes] = useState<Record<string, number>>({});

  useEffect(() => {
    if (charSearch === "") {
      setDebouncedCharSearch("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedCharSearch(charSearch), 180);
    return () => window.clearTimeout(timer);
  }, [charSearch]);

  const pickerQuery = useCharacterSummaries(showCharPicker, debouncedCharSearch);

  const allKnownCharacters = useMemo(
    () => mergeDrawerCharacters(selectedCharacters, pickerQuery.data as DrawerCharacter[] | undefined),
    [pickerQuery.data, selectedCharacters],
  );

  const charById = useMemo(() => new Map(allKnownCharacters.map((c) => [c.id, c])), [allKnownCharacters]);

  const inactiveCharacterIds = useMemo(
    () => metadataStringArray(metadata.inactiveCharacterIds),
    [metadata.inactiveCharacterIds],
  );
  const inactiveSet = useMemo(() => new Set(inactiveCharacterIds), [inactiveCharacterIds]);
  const activeChatCharacterCount = useMemo(
    () => chatCharIds.filter((id) => !inactiveSet.has(id)).length,
    [chatCharIds, inactiveSet],
  );

  const chatCharIdSet = useMemo(() => new Set(chatCharIds), [chatCharIds]);

  const pickerAvailableCharacters = useMemo(() => {
    const raw = mergeDrawerCharacters(pickerQuery.data as DrawerCharacter[] | undefined);
    return raw.filter((c) => !chatCharIdSet.has(c.id));
  }, [chatCharIdSet, pickerQuery.data]);

  const filteredPickerCharacters = useMemo(() => {
    const terms = splitSearchTerms(charSearch);
    if (terms.length === 0) return pickerAvailableCharacters;
    return pickerAvailableCharacters.filter((character) => {
      const values = characterSearchValues(character).map((v) => v.toLowerCase());
      return searchValuesMatchTerms(values, terms);
    });
  }, [charSearch, pickerAvailableCharacters]);

  const filteredGroups = useMemo(() => {
    const query = groupSearch.trim().toLowerCase();
    if (!query) return characterGroups;
    return characterGroups.filter((group) => group.name.toLowerCase().includes(query));
  }, [characterGroups, groupSearch]);

  const handleToggleActive = (charId: string) => {
    const isInactive = inactiveSet.has(charId);
    if (!isInactive && activeChatCharacterCount <= 1) {
      toast.info("At least one character must stay active.");
      return;
    }
    const nextInactive = isInactive
      ? inactiveCharacterIds.filter((id) => id !== charId)
      : Array.from(new Set([...inactiveCharacterIds, charId]));
    updateMeta.mutate({ id: chat.id, inactiveCharacterIds: nextInactive });
  };

  const handleRemoveCharacter = (charId: string) => {
    const nextCharIds = chatCharIds.filter((id) => id !== charId);
    updateChat.mutate({ id: chat.id, characterIds: nextCharIds });

    const metaPatch: Record<string, unknown> = {};
    if (inactiveSet.has(charId)) {
      metaPatch.inactiveCharacterIds = inactiveCharacterIds.filter((id) => id !== charId);
    }

    const ownerKeys = new Set(getSpriteOwnerKeysForCharacterId(charId));
    const currentSpriteIds = metadataStringArray(metadata.spriteCharacterIds);
    const nextSpriteIds = currentSpriteIds.filter((key) => !ownerKeys.has(key));
    if (nextSpriteIds.length !== currentSpriteIds.length) {
      metaPatch.spriteCharacterIds = nextSpriteIds;
    }

    const currentPlacements = normalizeSpritePlacements(metadata.spritePlacements);
    let placementsChanged = false;
    const nextPlacements: Record<string, unknown> = {};
    for (const [key, placement] of Object.entries(currentPlacements)) {
      if (ownerKeys.has(key)) {
        placementsChanged = true;
      } else {
        nextPlacements[key] = placement;
      }
    }
    if (placementsChanged) {
      metaPatch.spritePlacements = nextPlacements;
    }

    if (Object.keys(metaPatch).length > 0) {
      updateMeta.mutate({ id: chat.id, ...metaPatch });
    }
    if (profilePopover?.charId === charId) {
      setProfilePopover(null);
    }
  };

  const handleAddCharacter = (character: DrawerCharacter) => {
    const nextIds = Array.from(new Set([...chatCharIds, character.id]));
    setShowCharPicker(false);
    setCharSearch("");
    updateChat.mutate(
      { id: chat.id, characterIds: nextIds },
      {
        onSuccess: () => {
          if (isConversation) return;
          void storageApi
            .get<{ data?: Record<string, unknown> }>("characters", character.id)
            .then((full) => {
              const data = full?.data && typeof full.data === "object" ? full.data : {};
              const firstMes = typeof data.first_mes === "string" ? data.first_mes.trim() : "";
              if (!firstMes) return;
              const altRaw = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : [];
              const alternateGreetings = altRaw.filter(
                (g): g is string => typeof g === "string" && g.trim().length > 0,
              );
              const display = parseCharacterDisplayData({
                data: full?.data ?? character.data,
                comment: character.comment,
              });
              onPromptFirstMessage({
                charName: display.name || "Character",
                firstMes: typeof data.first_mes === "string" ? data.first_mes : firstMes,
                alternateGreetings,
              });
            })
            .catch(() => undefined);
        },
      },
    );
  };

  const handleAddFromGroup = (group: CharacterGroup) => {
    const memberIds = Array.isArray(group.characterIds) ? group.characterIds : [];
    const newIds = memberIds.filter((id) => !chatCharIdSet.has(id));
    if (newIds.length > 0) {
      updateChat.mutate({ id: chat.id, characterIds: [...chatCharIds, ...newIds] });
    }
    setShowGroupPicker(false);
    setGroupSearch("");
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, charId: string) => {
    setDraggedCharId(charId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", charId);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, targetCharId: string) => {
    if (!draggedCharId || draggedCharId === targetCharId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;
    const position = event.clientY < midpoint ? "before" : "after";
    setDropIndicator({ charId: targetCharId, position });
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, targetCharId: string) => {
    event.preventDefault();
    if (!draggedCharId || draggedCharId === targetCharId) {
      setDraggedCharId(null);
      setDropIndicator(null);
      return;
    }
    const position = dropIndicator?.charId === targetCharId ? dropIndicator.position : "before";
    const withoutDragged = chatCharIds.filter((id) => id !== draggedCharId);
    const targetIndex = withoutDragged.indexOf(targetCharId);
    if (targetIndex === -1) {
      setDraggedCharId(null);
      setDropIndicator(null);
      return;
    }
    const insertIndex = position === "after" ? targetIndex + 1 : targetIndex;
    const reordered = [...withoutDragged.slice(0, insertIndex), draggedCharId, ...withoutDragged.slice(insertIndex)];
    updateChat.mutate({ id: chat.id, characterIds: reordered });
    setDraggedCharId(null);
    setDropIndicator(null);
  };

  const popoverCharacter = profilePopover ? (charById.get(profilePopover.charId) ?? null) : null;
  const popoverPickIndex = profilePopover ? (musicProfilePickIndexes[profilePopover.charId] ?? 0) : 0;
  const popoverResolvedProfile = useMemo(() => {
    if (!popoverCharacter) return null;
    return resolveCharacterPublicProfile({
      id: popoverCharacter.id,
      data: (popoverCharacter.data as Record<string, unknown> | null) ?? null,
      comment: popoverCharacter.comment,
      musicPickIndex: popoverPickIndex,
    });
  }, [popoverCharacter, popoverPickIndex]);

  const handleShuffleMusic = () => {
    if (!popoverCharacter) return;
    const musicProfile = readCharacterMusicProfile(popoverCharacter.data);
    const count = characterMusicOptionCount(musicProfile);
    if (count <= 1) return;
    setMusicProfilePickIndexes((prev) => ({
      ...prev,
      [popoverCharacter.id]: ((prev[popoverCharacter.id] ?? 0) + 1) % count,
    }));
  };

  const handlePlayMusic = () => {
    if (!popoverResolvedProfile?.nowListening) return;
    const cue = buildCharacterMusicPlaybackCue(popoverResolvedProfile.nowListening);
    if (!cue) return;
    dispatchMusicPlaybackEvent({ type: "cue", query: cue.query, url: cue.url });
    toast.success("Music Player cued character music.", { duration: 1800 });
  };

  return (
    <Section
      label="Characters"
      icon={<Users size="0.875rem" />}
      count={chatCharIds.length}
      help="Characters participating in this chat. Drag to reorder or toggle characters active/inactive."
    >
      {chatCharIds.length === 0 ? (
        <p className="text-xs text-[var(--muted-foreground)]">No characters added to this chat.</p>
      ) : (
        <div className="space-y-1.5">
          {chatCharIds.map((charId) => {
            const character = charById.get(charId);
            const display = parseCharacterDisplayData({ data: character?.data, comment: character?.comment });
            const displayTitle = getCharacterTitle(display);
            const isInactive = inactiveSet.has(charId);
            const toggleDisabled = !isInactive && activeChatCharacterCount <= 1;
            const showBefore = dropIndicator?.charId === charId && dropIndicator.position === "before";
            const showAfter = dropIndicator?.charId === charId && dropIndicator.position === "after";
            const avatarCrop = (character as { avatarCrop?: AvatarCrop } | undefined)?.avatarCrop;

            return (
              <div
                key={charId}
                draggable
                onDragStart={(event) => handleDragStart(event, charId)}
                onDragOver={(event) => handleDragOver(event, charId)}
                onDrop={(event) => handleDrop(event, charId)}
                onDragEnd={() => {
                  setDraggedCharId(null);
                  setDropIndicator(null);
                }}
                className={cn(
                  "relative flex items-center gap-2 rounded-lg bg-[var(--secondary)] px-2 py-1.5 transition-opacity",
                  draggedCharId === charId && "opacity-40",
                  isInactive && "opacity-65",
                )}
              >
                {showBefore && (
                  <div className="pointer-events-none absolute -top-1 left-2 right-2 h-0.5 rounded-full bg-[var(--primary)]" />
                )}
                {showAfter && (
                  <div className="pointer-events-none absolute -bottom-1 left-2 right-2 h-0.5 rounded-full bg-[var(--primary)]" />
                )}

                <span
                  className="cursor-grab text-[var(--muted-foreground)]/60 hover:text-[var(--muted-foreground)] active:cursor-grabbing"
                  aria-hidden="true"
                >
                  <GripVertical size="0.75rem" />
                </span>

                <button
                  type="button"
                  onClick={() => {
                    onCloseDrawer();
                    useUIStore.getState().openCharacterDetail(charId);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  {character?.avatarPath || character?.avatarFilePath || character?.avatarFilename ? (
                    <AvatarImage
                      src={character.avatarPath}
                      avatarFilePath={character.avatarFilePath}
                      avatarFilename={character.avatarFilename}
                      alt={display.name || "Character"}
                      crop={avatarCrop}
                      thumbnailSize={64}
                      className="h-7 w-7 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-[0.6875rem] font-bold">
                      {(display.name?.[0] ?? "?").toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-[var(--foreground)]">
                      {displayTitle || "Unknown"}
                    </span>
                    {display.comment && (
                      <span className="block truncate text-[0.5625rem] text-[var(--muted-foreground)]">
                        {display.comment}
                      </span>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleToggleActive(charId)}
                  aria-pressed={!isInactive}
                  title={isInactive ? "Activate character" : "Set character inactive"}
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[0.5625rem] font-medium transition-colors",
                    !isInactive
                      ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                      : "bg-[var(--background)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]",
                    toggleDisabled && "cursor-not-allowed opacity-50",
                  )}
                >
                  {isInactive ? "Inactive" : "Active"}
                </button>

                <button
                  type="button"
                  title="Preview public profile"
                  aria-label={`Preview public profile for ${display.name || "character"}`}
                  onClick={(event) => {
                    if (profilePopover?.charId === charId) {
                      setProfilePopover(null);
                      return;
                    }
                    const rect = event.currentTarget.getBoundingClientRect();
                    setProfilePopover({
                      charId,
                      anchorRect: {
                        top: rect.top,
                        right: rect.right,
                        bottom: rect.bottom,
                        left: rect.left,
                        width: rect.width,
                        height: rect.height,
                        x: rect.x,
                        y: rect.y,
                      },
                    });
                  }}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  <Info size="0.75rem" />
                </button>

                <button
                  type="button"
                  title="Remove from chat"
                  aria-label={`Remove ${display.name || "character"} from chat`}
                  onClick={() => handleRemoveCharacter(charId)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                >
                  <Trash2 size="0.75rem" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-2 space-y-1.5">
        {!showCharPicker ? (
          <button
            type="button"
            onClick={() => {
              setShowCharPicker(true);
              setShowGroupPicker(false);
              setCharSearch("");
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
          >
            <Plus size="0.75rem" /> Add Character
          </button>
        ) : (
          <div aria-label="Search characters">
            <PickerDropdown
              search={charSearch}
              onSearchChange={setCharSearch}
              onClose={() => setShowCharPicker(false)}
              placeholder="Search characters…"
            >
              {pickerQuery.isError ? (
                <p className="px-3 py-2 text-xs text-[var(--destructive)]">Characters could not be loaded.</p>
              ) : pickerQuery.isPending ? (
                <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">Loading characters...</p>
              ) : pickerAvailableCharacters.length === 0 ? (
                <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">All characters already added.</p>
              ) : filteredPickerCharacters.length === 0 ? (
                <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">No matches.</p>
              ) : (
                filteredPickerCharacters.map((character) => {
                  const display = parseCharacterDisplayData({ data: character.data, comment: character.comment });
                  return (
                    <button
                      key={character.id}
                      type="button"
                      onClick={() => handleAddCharacter(character)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]"
                    >
                      {character.avatarPath || character.avatarFilePath || character.avatarFilename ? (
                        <AvatarImage
                          src={character.avatarPath}
                          avatarFilePath={character.avatarFilePath}
                          avatarFilename={character.avatarFilename}
                          alt={display.name || "Character"}
                          thumbnailSize={64}
                          className="h-6 w-6 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-[0.625rem] font-bold">
                          {(display.name?.[0] ?? "?").toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-[var(--foreground)]">
                          {display.name || "Unknown"}
                        </span>
                        {display.comment && (
                          <span className="block truncate text-[0.625rem] text-[var(--muted-foreground)]">
                            {display.comment}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </PickerDropdown>
          </div>
        )}

        {characterGroups.length > 0 &&
          (!showGroupPicker ? (
            <button
              type="button"
              onClick={() => {
                setShowGroupPicker(true);
                setShowCharPicker(false);
                setGroupSearch("");
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
            >
              <FolderOpen size="0.75rem" /> Add from Group
            </button>
          ) : (
            <PickerDropdown
              search={groupSearch}
              onSearchChange={setGroupSearch}
              onClose={() => setShowGroupPicker(false)}
              placeholder="Search groups..."
            >
              {filteredGroups.length === 0 ? (
                <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">No matches.</p>
              ) : (
                filteredGroups.map((group) => {
                  const memberIds = Array.isArray(group.characterIds) ? group.characterIds : [];
                  const newCount = memberIds.filter((id) => !chatCharIdSet.has(id)).length;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      disabled={newCount === 0}
                      onClick={() => handleAddFromGroup(group)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="min-w-0 truncate font-medium text-[var(--foreground)]">{group.name}</span>
                      <span className="shrink-0 text-[0.625rem] text-[var(--muted-foreground)]">
                        {memberIds.length} {newCount > 0 ? `(· ${newCount} new)` : "(all added)"}
                      </span>
                    </button>
                  );
                })
              )}
            </PickerDropdown>
          ))}
      </div>

      {profilePopover && popoverCharacter && popoverResolvedProfile && (
        <CharacterPublicProfilePopover
          profile={popoverResolvedProfile}
          avatarUrl={popoverCharacter.avatarPath}
          avatarFilePath={popoverCharacter.avatarFilePath}
          avatarFilename={popoverCharacter.avatarFilename}
          avatarCrop={(popoverCharacter as { avatarCrop?: AvatarCrop }).avatarCrop}
          anchorRect={profilePopover.anchorRect}
          onClose={() => setProfilePopover(null)}
          onShuffleMusic={handleShuffleMusic}
          onPlayMusic={handlePlayMusic}
          onOpenFullProfile={() => {
            const id = popoverCharacter.id;
            setProfilePopover(null);
            onCloseDrawer();
            useUIStore.getState().openCharacterDetail(id);
          }}
        />
      )}
    </Section>
  );
}
