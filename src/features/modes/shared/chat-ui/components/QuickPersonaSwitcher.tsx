import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Folder, FolderOpen, UserRound } from "lucide-react";

import { isRecord } from "../../../../../engine/generation/runtime-records";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useChat, useUpdateChat } from "../../../../catalog/chats/index";
import {
  PersonaAvatarImage,
  usePersona,
  usePersonaGroups,
  usePersonaSummaries,
  type PersonaSummary,
} from "../../../../catalog/personas/index";
import {
  CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS,
  CHAT_INPUT_ICON_BUTTON_CLASS,
  CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
} from "./input-button-styles";

interface QuickPersonaSwitcherProps {
  className?: string;
}

interface ResolvedPersonaGroup {
  id: string;
  name: string;
  members: PersonaSummary[];
}

interface FloatingPosition {
  top: number;
  left: number;
}

const MENU_WIDTH_PX = 256;
const VIEWPORT_MARGIN_PX = 8;
const MENU_GAP_PX = 4;
const MAX_COMMENT_LENGTH = 60;

function readPersonaSummary(value: unknown): PersonaSummary | null {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id) return null;
  return value as unknown as PersonaSummary;
}

function getPersonaInitial(persona: Pick<PersonaSummary, "name">): string | null {
  const trimmed = persona.name?.trim();
  if (!trimmed) return null;
  return trimmed.charAt(0).toUpperCase();
}

function truncateComment(comment: string | null | undefined): string | null {
  if (!comment) return null;
  const trimmed = comment.trim();
  if (!trimmed) return null;
  return trimmed.length <= MAX_COMMENT_LENGTH ? trimmed : `${trimmed.slice(0, MAX_COMMENT_LENGTH)}…`;
}

function PersonaAvatarBadge({ persona, sizeClass }: { persona: PersonaSummary; sizeClass: string }) {
  const initial = getPersonaInitial(persona);
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--muted)] text-[0.6875rem] font-semibold text-[var(--muted-foreground)]",
        sizeClass,
      )}
    >
      {persona.avatarPath ? (
        <PersonaAvatarImage persona={persona} alt={persona.name || "Persona"} className="h-full w-full object-cover" />
      ) : initial ? (
        <span>{initial}</span>
      ) : (
        <UserRound size="0.875rem" aria-hidden="true" />
      )}
    </span>
  );
}

function PersonaOptionRow({
  persona,
  isActive,
  onSelect,
}: {
  persona: PersonaSummary;
  isActive: boolean;
  onSelect: (personaId: string) => void;
}) {
  const displayName = persona.name?.trim() || "Unnamed persona";
  const comment = truncateComment(persona.comment);

  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={isActive}
      onClick={() => onSelect(persona.id)}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--accent)]",
        isActive ? "bg-[var(--accent)]/60 font-semibold text-[var(--foreground)]" : "text-[var(--foreground)]",
      )}
    >
      <PersonaAvatarBadge persona={persona} sizeClass="h-6 w-6" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{displayName}</span>
        {comment && (
          <span className="block truncate text-[0.6875rem] font-normal text-[var(--muted-foreground)]">{comment}</span>
        )}
      </span>
      {isActive && <Check size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />}
    </button>
  );
}

export function QuickPersonaSwitcher({ className }: QuickPersonaSwitcherProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const [open, setOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [menuPos, setMenuPos] = useState<FloatingPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const { data: chat } = useChat(activeChatId);
  const activePersonaId = chat?.personaId ?? null;
  const { data: rawActivePersona } = usePersona(activePersonaId);
  const { data: personasData } = usePersonaSummaries(open);
  const { data: rawGroupsData } = usePersonaGroups(open);
  const updateChat = useUpdateChat();

  const activePersona = useMemo(() => readPersonaSummary(rawActivePersona), [rawActivePersona]);

  const { groups, ungrouped, totalCount } = useMemo(() => {
    const personas = [...(personasData ?? [])].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    const byId = new Map<string, PersonaSummary>();
    for (const persona of personas) byId.set(persona.id, persona);

    const resolvedGroups: ResolvedPersonaGroup[] = [];
    const groupedIds = new Set<string>();

    for (const rawGroup of rawGroupsData ?? []) {
      if (!isRecord(rawGroup) || typeof rawGroup.id !== "string" || !rawGroup.id) continue;
      const groupName = typeof rawGroup.name === "string" ? rawGroup.name : "";
      const rawIds = Array.isArray(rawGroup.personaIds) ? rawGroup.personaIds : [];
      const members: PersonaSummary[] = [];
      const seen = new Set<string>();
      for (const rawId of rawIds) {
        if (typeof rawId !== "string" || seen.has(rawId)) continue;
        const member = byId.get(rawId);
        if (!member) continue;
        seen.add(rawId);
        members.push(member);
      }
      if (members.length === 0) continue;
      for (const member of members) groupedIds.add(member.id);
      resolvedGroups.push({ id: rawGroup.id, name: groupName, members });
    }

    resolvedGroups.sort((a, b) => a.name.localeCompare(b.name));
    const ungroupedPersonas = personas.filter((persona) => !groupedIds.has(persona.id));

    return { groups: resolvedGroups, ungrouped: ungroupedPersonas, totalCount: personas.length };
  }, [personasData, rawGroupsData]);

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuEl = menuRef.current;
    const menuWidth = menuEl?.offsetWidth || MENU_WIDTH_PX;
    const menuHeight = menuEl?.offsetHeight || 280;
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - menuWidth - VIEWPORT_MARGIN_PX);
    const left = Math.min(Math.max(VIEWPORT_MARGIN_PX, rect.left), maxLeft);
    const preferredTop = rect.top - menuHeight - MENU_GAP_PX;
    const top = Math.max(
      VIEWPORT_MARGIN_PX,
      Math.min(preferredTop, window.innerHeight - menuHeight - VIEWPORT_MARGIN_PX),
    );
    setMenuPos({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, groups.length, ungrouped.length, expandedGroups, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleViewportChange = () => updateMenuPosition();

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open, updateMenuPosition]);

  if (!activeChatId) return null;

  const handleSwitch = (personaId: string | null) => {
    updateChat.mutate({ id: activeChatId, personaId });
    setOpen(false);
  };

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const triggerInitial = activePersona ? getPersonaInitial(activePersona) : null;

  return (
    <div ref={containerRef} className={cn("relative inline-flex", className)}>
      <button
        ref={triggerRef}
        type="button"
        title="Quick Persona Switcher"
        aria-label={activePersona?.name ? `Persona: ${activePersona.name}` : "Choose persona"}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          CHAT_INPUT_ICON_BUTTON_CLASS,
          open || activePersona ? CHAT_INPUT_ICON_BUTTON_ACTIVE_CLASS : CHAT_INPUT_ICON_BUTTON_IDLE_CLASS,
        )}
      >
        {activePersona?.avatarPath ? (
          <span className="h-5 w-5 overflow-hidden rounded-full">
            <PersonaAvatarImage
              persona={activePersona}
              alt={activePersona.name || "Active persona"}
              className="h-full w-full object-cover"
            />
          </span>
        ) : triggerInitial ? (
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)]/20 text-[0.6875rem] font-semibold text-[var(--primary)]">
            {triggerInitial}
          </span>
        ) : (
          <UserRound size="1rem" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Quick Persona Switcher"
          style={menuPos ? { top: menuPos.top, left: menuPos.left } : { visibility: "hidden", top: 0, left: 0 }}
          className="fixed z-[9999] flex max-h-80 w-64 max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2">
            <span className="text-xs font-semibold text-[var(--foreground)]">Persona</span>
          </div>

          <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={!activePersonaId}
              onClick={() => handleSwitch(null)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--accent)]",
                !activePersonaId
                  ? "bg-[var(--accent)]/60 font-semibold text-[var(--foreground)]"
                  : "text-[var(--foreground)]",
              )}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]">
                <UserRound size="0.875rem" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">None</span>
                <span className="block truncate text-[0.6875rem] font-normal text-[var(--muted-foreground)]">
                  No persona selected
                </span>
              </span>
              {!activePersonaId && (
                <Check size="0.8125rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
              )}
            </button>

            <div className="my-1 border-t border-[var(--border)]" />

            {totalCount === 0 ? (
              <div className="px-2.5 py-4 text-center text-xs text-[var(--muted-foreground)]">No personas found.</div>
            ) : (
              <>
                {groups.map((group) => {
                  const isExpanded = expandedGroups.has(group.id);
                  const firstMember = group.members[0];
                  return (
                    <div key={group.id} className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={isExpanded}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                      >
                        {firstMember ? (
                          <PersonaAvatarBadge persona={firstMember} sizeClass="h-6 w-6" />
                        ) : (
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--muted-foreground)]">
                            <UserRound size="0.875rem" aria-hidden="true" />
                          </span>
                        )}
                        <span className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true">
                          {isExpanded ? <FolderOpen size="0.875rem" /> : <Folder size="0.875rem" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">
                            {group.name} ({group.members.length})
                          </span>
                        </span>
                        <span className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true">
                          {isExpanded ? <ChevronDown size="0.875rem" /> : <ChevronRight size="0.875rem" />}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="ml-3 flex flex-col gap-0.5 border-l border-[var(--border)] pl-2">
                          {group.members.map((member) => (
                            <PersonaOptionRow
                              key={member.id}
                              persona={member}
                              isActive={member.id === activePersonaId}
                              onSelect={handleSwitch}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}

                {ungrouped.map((persona) => (
                  <PersonaOptionRow
                    key={persona.id}
                    persona={persona}
                    isActive={persona.id === activePersonaId}
                    onSelect={handleSwitch}
                  />
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
