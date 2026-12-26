import { Check, User, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Chat } from "../../../../../../engine/contracts/types/chat";
import { PersonaAvatarImage, usePersonaSummaries } from "../../../../../catalog/personas/index";
import { useUpdateChat } from "../../../../../catalog/chats/index";
import { ChatSettingsSection as Section, PickerDropdown } from "../settings/ChatSettingsSections";

export function PersonaSection({ chat }: { chat: Chat }) {
  const { data: personas } = usePersonaSummaries();
  const updateChat = useUpdateChat();
  const [showPicker, setShowPicker] = useState(false);
  const [search, setSearch] = useState("");

  const activePersona = useMemo(
    () => (chat.personaId ? ((personas ?? []).find((p) => p.id === chat.personaId) ?? null) : null),
    [chat.personaId, personas],
  );

  const filteredPersonas = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return personas ?? [];
    return (personas ?? []).filter((persona) => {
      const name = (persona.name ?? "").toLowerCase();
      const comment = (persona.comment ?? "").toLowerCase();
      return name.includes(query) || comment.includes(query);
    });
  }, [personas, search]);

  const selectPersona = (personaId: string | null) => {
    updateChat.mutate({ id: chat.id, personaId });
    setShowPicker(false);
  };

  return (
    <Section
      label="Persona"
      icon={<User size="0.875rem" />}
      help="Choose which user persona represents you in this chat."
    >
      {chat.personaId ? (
        <div className="flex items-center gap-2.5 rounded-lg bg-[var(--secondary)] px-3 py-2">
          {activePersona?.avatarPath || activePersona?.avatarFilePath || activePersona?.avatarFilename ? (
            <PersonaAvatarImage
              persona={activePersona}
              thumbnailSize={64}
              className="h-7 w-7 shrink-0 rounded-full object-cover"
            />
          ) : (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-[0.6875rem] font-bold text-white">
              {(activePersona?.name?.[0] ?? "?").toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-[var(--foreground)]">
              {activePersona?.name ?? "Unknown persona"}
            </span>
            {activePersona?.comment && (
              <span className="block truncate text-[0.625rem] italic text-[var(--muted-foreground)]">
                {activePersona.comment}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => selectPersona(null)}
            title="Remove persona"
            aria-label="Remove persona"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
          >
            <X size="0.75rem" />
          </button>
        </div>
      ) : (
        <p className="text-xs text-[var(--muted-foreground)]">No persona selected.</p>
      )}

      {!showPicker ? (
        <button
          type="button"
          onClick={() => {
            setShowPicker(true);
            setSearch("");
          }}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-3 py-2 text-xs text-[var(--muted-foreground)] transition-colors hover:border-[var(--primary)]/40 hover:text-[var(--primary)]"
        >
          {chat.personaId ? "Change Persona" : "Choose Persona"}
        </button>
      ) : (
        <PickerDropdown
          search={search}
          onSearchChange={setSearch}
          onClose={() => setShowPicker(false)}
          placeholder="Search personas..."
        >
          <button
            type="button"
            onClick={() => selectPersona(null)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            <span>None</span>
            {!chat.personaId && <Check size="0.75rem" className="text-[var(--primary)]" />}
          </button>
          {filteredPersonas.map((persona) => {
            const isSelected = chat.personaId === persona.id;
            return (
              <button
                key={persona.id}
                type="button"
                onClick={() => selectPersona(persona.id)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[var(--accent)]"
              >
                {persona.avatarPath || persona.avatarFilePath || persona.avatarFilename ? (
                  <PersonaAvatarImage
                    persona={persona}
                    thumbnailSize={64}
                    className="h-6 w-6 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 text-[0.625rem] font-bold text-white">
                    {(persona.name?.[0] ?? "?").toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-[var(--foreground)]">{persona.name}</span>
                  {persona.comment && (
                    <span className="block truncate text-[0.625rem] italic text-[var(--muted-foreground)]">
                      {persona.comment}
                    </span>
                  )}
                </div>
                {isSelected && <Check size="0.75rem" className="shrink-0 text-[var(--primary)]" />}
              </button>
            );
          })}
          {filteredPersonas.length === 0 && (
            <p className="px-3 py-2 text-xs text-[var(--muted-foreground)]">No personas match.</p>
          )}
        </PickerDropdown>
      )}
    </Section>
  );
}
