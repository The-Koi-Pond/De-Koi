import { Check, CircleUser, Link2, Sparkles } from "lucide-react";
import { PersonaAvatarImage, type PersonaSummary } from "../../../../catalog/personas/index";
import type { AvailableConnectionSummary } from "../../../../../shared/api/connection-catalog-api";
import { cn } from "../../../../../shared/lib/utils";

export type DekiContextMenuMode = "connections" | "personas" | "both";

type DekiContextMenuProps = {
  mode: DekiContextMenuMode;
  connections: readonly AvailableConnectionSummary[];
  selectedConnectionId: string | null;
  onSelectConnection: (connectionId: string | null) => void;
  personas: readonly PersonaSummary[];
  selectedPersonaId: string | null;
  onSelectPersona: (personaId: string | null) => void;
  onClose: () => void;
};

export function DekiContextMenu({
  mode,
  connections,
  selectedConnectionId,
  onSelectConnection,
  personas,
  selectedPersonaId,
  onSelectPersona,
  onClose,
}: DekiContextMenuProps) {
  const showConnections = mode === "connections" || mode === "both";
  const showPersonas = mode === "personas" || mode === "both";

  return (
    <div
      className="absolute bottom-full left-0 z-30 mb-2 max-h-80 w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--card)] p-2 text-xs text-[var(--foreground)] shadow-xl"
      role="menu"
    >
      {showConnections && (
        <div className="grid gap-1">
          <div className="flex items-center gap-1.5 px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            <Link2 size="0.75rem" />
            Connections
          </div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={selectedConnectionId === null}
            onClick={() => {
              onSelectConnection(null);
              onClose();
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--accent)]",
              selectedConnectionId === null && "bg-[var(--accent)]/70 font-semibold",
            )}
          >
            <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">No connection selected</span>
            {selectedConnectionId === null && <Check size="0.75rem" className="shrink-0 text-[var(--primary)]" />}
          </button>
          {connections.map((connection) => {
            const active = selectedConnectionId === connection.id;
            return (
              <button
                key={connection.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onSelectConnection(connection.id);
                  onClose();
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--accent)]",
                  active && "bg-[var(--accent)]/70 font-semibold",
                )}
              >
                <Sparkles size="0.75rem" className="shrink-0 text-[var(--muted-foreground)]" />
                <span className="min-w-0 flex-1 truncate">{connection.name || connection.id}</span>
                {connection.provider && (
                  <span className="shrink-0 rounded bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] text-[var(--muted-foreground)]">
                    {connection.provider}
                  </span>
                )}
                {active && <Check size="0.75rem" className="shrink-0 text-[var(--primary)]" />}
              </button>
            );
          })}
        </div>
      )}

      {showConnections && showPersonas && <div className="my-2 border-t border-[var(--border)]" />}

      {showPersonas && (
        <div className="grid gap-1">
          <div className="flex items-center gap-1.5 px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
            <CircleUser size="0.75rem" />
            Personas
          </div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={selectedPersonaId === null}
            onClick={() => {
              onSelectPersona(null);
              onClose();
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--accent)]",
              selectedPersonaId === null && "bg-[var(--accent)]/70 font-semibold",
            )}
          >
            <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">No persona selected</span>
            {selectedPersonaId === null && <Check size="0.75rem" className="shrink-0 text-[var(--primary)]" />}
          </button>
          {personas.map((persona) => {
            const active = selectedPersonaId === persona.id;
            const label = persona.name?.trim() || "Unnamed persona";
            const hasAvatar = Boolean(persona.avatarPath || persona.avatarFilePath || persona.avatarFilename);
            return (
              <button
                key={persona.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onSelectPersona(persona.id);
                  onClose();
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--accent)]",
                  active && "bg-[var(--accent)]/70 font-semibold",
                )}
              >
                {hasAvatar ? (
                  <PersonaAvatarImage
                    persona={persona}
                    thumbnailSize={64}
                    className="h-6 w-6 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--secondary)] text-[0.6875rem] font-semibold text-[var(--muted-foreground)]">
                    {label.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{label}</span>
                  {persona.comment && (
                    <span className="block truncate text-[0.625rem] font-normal text-[var(--muted-foreground)]">
                      {persona.comment}
                    </span>
                  )}
                </span>
                {active && <Check size="0.75rem" className="shrink-0 text-[var(--primary)]" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
