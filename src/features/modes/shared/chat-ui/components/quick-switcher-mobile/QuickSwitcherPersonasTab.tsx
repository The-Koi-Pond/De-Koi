import { ChevronDown, ChevronRight, Folder, FolderOpen } from "lucide-react";
import { cn } from "../../../../../../shared/lib/utils";
import { PersonaAvatarImage, type PersonaSummary } from "../../../../../catalog/personas/index";
import { getPersonaInitial, truncatePersonaComment, type ResolvedPersonaGroup } from "./quick-switcher-helpers";

interface QuickSwitcherPersonasTabProps {
  activePersonaId: string | null;
  sortedPersonas: readonly PersonaSummary[];
  groups: readonly ResolvedPersonaGroup[];
  ungrouped: readonly PersonaSummary[];
  expandedGroups: ReadonlySet<string>;
  onToggleGroup: (groupId: string) => void;
  onSelectPersona: (personaId: string | null) => void;
}

interface PersonaOptionRowProps {
  persona: PersonaSummary;
  isActive: boolean;
  onSelect: (personaId: string) => void;
}

function PersonaOptionRow({ persona, isActive, onSelect }: PersonaOptionRowProps) {
  const displayName = persona.name || persona.id;
  const truncatedComment = truncatePersonaComment(persona.comment);

  return (
    <button
      type="button"
      onClick={() => onSelect(persona.id)}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--accent)]",
        isActive ? "bg-[var(--accent)]/60 font-semibold text-[var(--foreground)]" : "text-[var(--foreground)]",
      )}
    >
      <div className="relative flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--muted)] text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">
        {persona.avatarPath ? (
          <PersonaAvatarImage persona={persona} alt={displayName} className="h-full w-full object-cover" />
        ) : (
          <span>{getPersonaInitial(persona)}</span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="truncate">{displayName}</div>
        {truncatedComment && (
          <div className="truncate text-[0.6875rem] font-normal text-[var(--muted-foreground)]">{truncatedComment}</div>
        )}
      </div>

      {isActive && <span className="shrink-0 text-[var(--primary)]">✓</span>}
    </button>
  );
}

export function QuickSwitcherPersonasTab({
  activePersonaId,
  sortedPersonas,
  groups,
  ungrouped,
  expandedGroups,
  onToggleGroup,
  onSelectPersona,
}: QuickSwitcherPersonasTabProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <button
        type="button"
        onClick={() => onSelectPersona(null)}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--accent)]",
          !activePersonaId
            ? "bg-[var(--accent)]/60 font-semibold text-[var(--foreground)]"
            : "text-[var(--foreground)]",
        )}
      >
        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--muted)] text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">
          ?
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate">None</div>
          <div className="truncate text-[0.6875rem] font-normal text-[var(--muted-foreground)]">
            No persona selected
          </div>
        </div>
        {!activePersonaId && <span className="shrink-0 text-[var(--primary)]">✓</span>}
      </button>

      <div className="my-1 border-t border-[var(--border)]" />

      {sortedPersonas.length === 0 ? (
        <div className="px-2.5 py-4 text-center text-xs text-[var(--muted-foreground)]">No personas found.</div>
      ) : (
        <>
          {groups.map((group) => {
            const isExpanded = expandedGroups.has(group.id);
            const firstMember = group.members[0];
            const memberCountLabel = `${group.members.length} ${group.members.length === 1 ? "persona" : "personas"}`;

            return (
              <div key={group.id} className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => onToggleGroup(group.id)}
                  aria-expanded={isExpanded}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                >
                  <div className="relative flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--muted)] text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">
                    {firstMember?.avatarPath ? (
                      <PersonaAvatarImage
                        persona={firstMember}
                        alt={firstMember.name || group.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span>
                        {firstMember ? getPersonaInitial(firstMember) : (group.name.charAt(0) || "?").toUpperCase()}
                      </span>
                    )}
                  </div>

                  <span className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true">
                    {isExpanded ? <FolderOpen size="0.875rem" /> : <Folder size="0.875rem" />}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {group.name} ({group.members.length})
                    </div>
                    <div className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{memberCountLabel}</div>
                  </div>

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
                        onSelect={onSelectPersona}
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
              onSelect={onSelectPersona}
            />
          ))}
        </>
      )}
    </div>
  );
}
