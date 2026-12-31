import { useMemo, useState, type ReactNode } from "react";
import { Drama, Feather, Loader2, MessageCircle, MessagesSquare, Orbit, Square } from "lucide-react";

import { FANFIC_SOURCE_MODES } from "../../../../../engine/modes/fanfic/from-chat";
import { TRANCE_SOURCE_MODES } from "../../../../../engine/modes/trance/source";
import { canLinkCarriedChat, carryOnTargets } from "../../../../../engine/shared/carry-on";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { useChatSurfaceCharacterSummariesByIds } from "../../../../catalog/characters/index";
import { useCarryChatOn } from "../hooks/use-carry-chat-on";
import { useStartFanficFromChat } from "../hooks/use-start-fanfic-from-chat";
import { useStartTranceFromChat } from "../hooks/use-start-trance-from-chat";

/** What the options need to know about the chat, roleplay, fic or script they start from. */
export interface MakeFromThisSource {
  id: string;
  mode: string;
  characterIds?: readonly string[] | null;
  /** Uncarded character names from the source (e.g. a fic's cast or a shared script's guide). */
  castNames?: readonly string[] | null;
  /** Whether it is already linked to another chat (conversation ↔ roleplay). */
  linked?: boolean;
}

type CastEntry =
  { kind: "card"; key: string; id: string; name: string } | { kind: "uncarded"; key: string; name: string };

const ALL_CAST = "__all__";

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function formatNameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function Option({
  icon,
  title,
  detail,
  disabled,
  onClick,
  children,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40 p-3">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="flex items-start gap-3 text-left disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)]/15 text-[var(--primary)]">
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-[var(--foreground)]">{title}</span>
          <span className="block text-xs leading-snug text-[var(--muted-foreground)]">{detail}</span>
        </span>
      </button>
      {children}
    </div>
  );
}

function Working({ text, onStop }: { text: string; onStop: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/40 p-3">
      <p className="flex-1 text-sm text-[var(--foreground)]" role="status">
        <Loader2 size="0.875rem" className="mr-1.5 inline animate-spin" aria-hidden="true" />
        {text}
        <span className="block text-xs text-[var(--muted-foreground)]">
          You can close this; it opens by itself when it&apos;s ready.
        </span>
      </p>
      <button
        type="button"
        onClick={onStop}
        className="flex items-center gap-1 rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs font-medium ring-1 ring-[var(--border)] hover:bg-[var(--accent)]"
      >
        <Square size="0.75rem" aria-hidden="true" />
        Stop
      </button>
    </div>
  );
}

/**
 * Everything that can be made from a chat, roleplay, fic or script, in one list: a fic (or sequel fic), a script
 * (with one or more characters, auto-creating cards when a fic or shared script has none), a roleplay or chat that
 * carries it on, and (for a fic) the continue panel for picking cast and chapter branch points. Nothing changes the
 * source.
 */
export function MakeFromThisOptions({
  source,
  onContinueAsChat,
}: {
  source: MakeFromThisSource;
  /** A fic's own "carry on as a roleplay or chat" form; shown as an option when given. */
  onContinueAsChat?: () => void;
}) {
  const fic = useStartFanficFromChat();
  const trance = useStartTranceFromChat();
  const carry = useCarryChatOn();
  const ids = useMemo(() => (source.characterIds ?? []).filter((id) => id.trim()), [source.characterIds]);
  const { data: rows } = useChatSurfaceCharacterSummariesByIds(ids, ids.length > 0);
  const guides = useMemo(
    () =>
      ((rows ?? []) as Array<{ id: string; data?: { name?: string } }>).map((row) => ({
        id: row.id,
        name: row.data?.name?.trim() || "Unnamed",
      })),
    [rows],
  );
  const castEntries = useMemo<CastEntry[]>(() => {
    const entries: CastEntry[] = guides.map((guide) => ({
      kind: "card",
      key: `id:${guide.id}`,
      id: guide.id,
      name: guide.name,
    }));
    // When character cards are still loading, keep their ids represented so buttons stay enabled.
    for (const id of ids) {
      if (!entries.some((entry) => entry.kind === "card" && entry.id === id)) {
        entries.push({ kind: "card", key: `id:${id}`, id, name: "" });
      }
    }
    for (const raw of source.castNames ?? []) {
      const name = raw.trim();
      if (!name || entries.some((entry) => entry.name && sameName(entry.name, name))) continue;
      entries.push({ kind: "uncarded", key: `name:${name.toLowerCase()}`, name });
    }
    return entries;
  }, [guides, ids, source.castNames]);

  const isTrance = source.mode === "trance";
  const isFic = source.mode === "fanfic";
  const defaultScriptPick =
    castEntries.length > 1 && !isFic && castEntries.every((entry) => entry.kind === "card")
      ? ALL_CAST
      : (castEntries[0]?.key ?? "");
  const [scriptPickRaw, setScriptPickRaw] = useState("");
  const scriptPick =
    scriptPickRaw === ALL_CAST && castEntries.length > 1
      ? ALL_CAST
      : castEntries.some((entry) => entry.key === scriptPickRaw)
        ? scriptPickRaw
        : defaultScriptPick;
  const selectedScriptCast = useMemo(
    () => (scriptPick === ALL_CAST ? castEntries : castEntries.filter((entry) => entry.key === scriptPick)),
    [castEntries, scriptPick],
  );
  const newScriptCardNames = useMemo(
    () => selectedScriptCast.filter((entry) => entry.kind === "uncarded").map((entry) => entry.name),
    [selectedScriptCast],
  );

  const [chatPickRaw, setChatPickRaw] = useState("");
  const chatWhoId = chatPickRaw && ids.includes(chatPickRaw) ? chatPickRaw : (ids[0] ?? "");
  const chatWhoName =
    guides.find((guide) => guide.id === chatWhoId)?.name || (ids.length === 0 ? castEntries[0]?.name : undefined) || "";
  const targets = carryOnTargets(source.mode);
  const willLink = canLinkCarriedChat(source.mode, !!source.linked);
  const busy = !!fic.drafting || !!trance.drafting || !!carry.carrying;
  const uncardedOnly = ids.length === 0 && castEntries.length > 0;
  const uncardedAllNames = castEntries.filter((entry) => entry.kind === "uncarded").map((entry) => entry.name);

  const startScript = () => {
    const selectedIds = selectedScriptCast
      .filter((entry): entry is Extract<CastEntry, { kind: "card" }> => entry.kind === "card")
      .map((entry) => entry.id);
    const selectedNames = selectedScriptCast
      .filter((entry): entry is Extract<CastEntry, { kind: "uncarded" }> => entry.kind === "uncarded")
      .map((entry) => entry.name);
    void trance.start(source.id, {
      ...(selectedIds.length > 0 ? { characterIds: selectedIds } : {}),
      ...(selectedNames.length > 0 ? { characterNames: selectedNames } : {}),
    });
  };

  const scriptTitle = (() => {
    if (isTrance) {
      if (selectedScriptCast.length === 1 && selectedScriptCast[0]?.name) {
        return `A follow-up script with ${selectedScriptCast[0].name}`;
      }
      return "A follow-up script";
    }
    if (selectedScriptCast.length === 1 && selectedScriptCast[0]?.name) {
      return `A script with ${selectedScriptCast[0].name}`;
    }
    if (selectedScriptCast.length > 1) {
      return `A script (${selectedScriptCast.length} characters)`;
    }
    return "A script";
  })();

  return (
    <div className="flex flex-col gap-2">
      {fic.drafting && (
        <Working
          text={fic.drafting === source.id ? "Reading this and drafting the fic's request…" : "Making a fic…"}
          onStop={fic.stop}
        />
      )}
      {trance.drafting && (
        <Working
          text={trance.drafting === source.id ? "Reading this and thinking up script ideas…" : "Making a script…"}
          onStop={trance.stop}
        />
      )}
      {carry.carrying && (
        <Working
          text={carry.carrying === source.id ? "Reading this and setting up where it picks up…" : "Carrying a chat on…"}
          onStop={carry.stop}
        />
      )}
      {FANFIC_SOURCE_MODES.has(source.mode) && (
        <Option
          icon={<Feather size="1.1rem" aria-hidden="true" />}
          title={isFic ? "A sequel or spin-off fic" : "A fic"}
          detail={
            isFic
              ? "Drafts a new fic picking up from this one. You check the request before anything is written."
              : isTrance
                ? "Retells this script as a story. You check the request before anything is written."
                : "Retells this story as chapters. You check the request before anything is written, and the two stay linked."
          }
          disabled={busy}
          onClick={() => void fic.start(source.id)}
        />
      )}
      {TRANCE_SOURCE_MODES.has(source.mode) && (
        <Option
          icon={<Orbit size="1.1rem" aria-hidden="true" />}
          title={scriptTitle}
          detail={
            castEntries.length === 0
              ? "Add a character first: a script needs someone to speak."
              : isTrance
                ? "A new direct-to-you script growing out of this one. It opens on three ideas; nothing is written until you pick one."
                : "A direct-to-you script built from what happened here. It opens on three ideas; nothing is written until you pick one."
          }
          disabled={busy || castEntries.length === 0}
          onClick={startScript}
        >
          {castEntries.length > 1 && (
            <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              With
              <select
                aria-label="Characters for the script"
                value={scriptPick}
                onChange={(event) => setScriptPickRaw(event.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1.5 text-xs text-[var(--foreground)]"
              >
                <option value={ALL_CAST}>
                  All ({castEntries.map((entry) => entry.name || "Character").join(", ")})
                </option>
                {castEntries.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.name || "Character"}
                    {entry.kind === "uncarded" ? " (creates card)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {newScriptCardNames.length > 0 && (
            <p className="text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">
              Adds {newScriptCardNames.length === 1 ? "a character card" : "character cards"} for{" "}
              {formatNameList(newScriptCardNames)} to your library.
            </p>
          )}
        </Option>
      )}
      {targets.map((carryTo) => (
        <Option
          key={carryTo}
          icon={
            carryTo === "roleplay" ? (
              <Drama size="1.1rem" aria-hidden="true" />
            ) : (
              <MessageCircle size="1.1rem" aria-hidden="true" />
            )
          }
          title={
            carryTo === "roleplay"
              ? "A roleplay"
              : isTrance
                ? `Talk it over with ${chatWhoName || "your guide"}`
                : chatWhoName
                  ? `A chat with ${chatWhoName}`
                  : "A chat"
          }
          detail={
            castEntries.length === 0
              ? "Add a character first: they carry it on."
              : isTrance && carryTo === "roleplay"
                ? `Pick up right after this script in person, with the script in the roleplay's memory.${uncardedOnly ? ` Creates ${uncardedAllNames.length === 1 ? "a character card" : "character cards"} for ${formatNameList(uncardedAllNames)}.` : ""}`
                : isTrance
                  ? `Texts from ${chatWhoName || "your guide"} after the script, checking in on how it went, with the script in the chat's memory.${uncardedOnly && chatWhoName ? ` Creates a character card for ${chatWhoName}.` : ""}`
                  : `${carryTo === "roleplay" ? "Meet in person, in a scene that picks up from these texts" : "Texts that pick up after this roleplay"}, with the story so far in its memory.${willLink ? " The two stay linked, so each knows what happens in the other." : ""}`
          }
          disabled={busy || castEntries.length === 0}
          onClick={() => void carry.start(source.id, carryTo === "conversation" ? chatWhoId : undefined, carryTo)}
        >
          {carryTo === "conversation" && ids.length > 1 && guides.length > 1 && (
            <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              With
              <select
                aria-label="Character to chat with"
                value={chatWhoId}
                onChange={(event) => setChatPickRaw(event.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1.5 text-xs text-[var(--foreground)]"
              >
                {guides.map((guide) => (
                  <option key={guide.id} value={guide.id}>
                    {guide.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </Option>
      ))}
      {onContinueAsChat && (
        <Option
          icon={<MessagesSquare size="1.1rem" aria-hidden="true" />}
          title="A roleplay or chat"
          detail="Carries the story on after the last chapter or any earlier one: you play your persona or one of its characters."
          disabled={busy}
          onClick={onContinueAsChat}
        />
      )}
    </div>
  );
}

/** The "Make from this" picker, opened from a chat's, roleplay's or fic's top bar. */
export function MakeFromThisDialog({
  open,
  onClose,
  source,
  onContinueAsChat,
}: {
  open: boolean;
  onClose: () => void;
  source: MakeFromThisSource;
  onContinueAsChat?: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Make something from this">
      <MakeFromThisOptions
        source={source}
        onContinueAsChat={
          onContinueAsChat
            ? () => {
                onClose();
                onContinueAsChat();
              }
            : undefined
        }
      />
    </Modal>
  );
}
