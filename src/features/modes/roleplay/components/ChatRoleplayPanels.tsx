import { useEffect, useRef, useState } from "react";
import { PenLine, X } from "lucide-react";
import { useUpdateChatMetadata } from "../../../catalog/chats/index";

type AuthorNotesRole = "system" | "user" | "assistant";

interface AuthorNotesPanelProps {
  chatId: string;
  chatMeta: Record<string, unknown>;
  isMobile?: boolean;
  onClose?: () => void;
}

const DEFAULT_DEPTH = 4;
const DEFAULT_INTERVAL = 1;

function readNonNegativeInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  return fallback;
}

function readAuthorNotesRole(value: unknown): AuthorNotesRole {
  return value === "user" || value === "assistant" ? value : "system";
}

function parseDigits(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.trunc(parsed);
}

export function AuthorNotesPanel({ chatId, chatMeta, isMobile, onClose }: AuthorNotesPanelProps) {
  const updateMeta = useUpdateChatMetadata();

  const savedNotes = typeof chatMeta.authorNotes === "string" ? chatMeta.authorNotes : "";
  const savedDepth = readNonNegativeInt(chatMeta.authorNotesDepth, DEFAULT_DEPTH);
  const savedInterval = readNonNegativeInt(chatMeta.authorNotesInterval, DEFAULT_INTERVAL);
  const savedRole = readAuthorNotesRole(chatMeta.authorNotesRole);

  const [notes, setNotes] = useState(savedNotes);
  const [depthStr, setDepthStr] = useState(String(savedDepth));
  const [intervalStr, setIntervalStr] = useState(String(savedInterval));

  const baselineRef = useRef({
    notes: savedNotes,
    depth: savedDepth,
    interval: savedInterval,
  });
  const latestRef = useRef({
    notes,
    depthStr,
    intervalStr,
  });
  const mutateRef = useRef(updateMeta.mutate);

  latestRef.current.notes = notes;
  latestRef.current.depthStr = depthStr;
  latestRef.current.intervalStr = intervalStr;
  mutateRef.current = updateMeta.mutate;

  useEffect(() => {
    setNotes(savedNotes);
    baselineRef.current.notes = savedNotes;
  }, [savedNotes]);

  useEffect(() => {
    setDepthStr(String(savedDepth));
    baselineRef.current.depth = savedDepth;
  }, [savedDepth]);

  useEffect(() => {
    setIntervalStr(String(savedInterval));
    baselineRef.current.interval = savedInterval;
  }, [savedInterval]);

  // Clicking outside the popover triggers mousedown and unmounts before onBlur fires,
  // so flush any pending edits on unmount or chat switch.
  useEffect(() => {
    const capturedChatId = chatId;
    const latest = latestRef.current;
    const baseline = baselineRef.current;
    return () => {
      const nextDepth = parseDigits(latest.depthStr, DEFAULT_DEPTH);
      const nextInterval = parseDigits(latest.intervalStr, DEFAULT_INTERVAL);
      if (latest.notes !== baseline.notes || nextDepth !== baseline.depth || nextInterval !== baseline.interval) {
        mutateRef.current({
          id: capturedChatId,
          authorNotes: latest.notes,
          authorNotesDepth: nextDepth,
          authorNotesInterval: nextInterval,
        });
      }
    };
  }, [chatId]);

  const handleNotesBlur = () => {
    if (notes === baselineRef.current.notes) return;
    baselineRef.current.notes = notes;
    updateMeta.mutate({ id: chatId, authorNotes: notes });
  };

  const handleDepthBlur = () => {
    const nextDepth = parseDigits(depthStr, DEFAULT_DEPTH);
    setDepthStr(String(nextDepth));
    if (nextDepth === baselineRef.current.depth && notes === baselineRef.current.notes) return;
    baselineRef.current.notes = notes;
    baselineRef.current.depth = nextDepth;
    updateMeta.mutate({
      id: chatId,
      authorNotes: notes,
      authorNotesDepth: nextDepth,
    });
  };

  const handleIntervalBlur = () => {
    const nextInterval = parseDigits(intervalStr, DEFAULT_INTERVAL);
    setIntervalStr(String(nextInterval));
    if (nextInterval === baselineRef.current.interval) return;
    baselineRef.current.interval = nextInterval;
    updateMeta.mutate({
      id: chatId,
      authorNotesInterval: nextInterval,
    });
  };

  const handleRoleChange = (nextRole: AuthorNotesRole) => {
    updateMeta.mutate({ id: chatId, authorNotesRole: nextRole });
  };

  return (
    <div className="flex flex-col gap-3 text-[var(--foreground)]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <PenLine size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
          <span className="text-xs font-semibold">Author&apos;s Notes</span>
        </div>
        {isMobile && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Author's Notes"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            <X size="0.875rem" aria-hidden="true" />
          </button>
        )}
      </div>

      <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
        Inject persistent writing guidance, tone reminders, or scene instructions directly into the prompt.
      </p>

      <textarea
        rows={4}
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        onBlur={handleNotesBlur}
        placeholder="Write guidance to steer style, pacing, or scene details..."
        aria-label="Author's Notes"
        className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-2 text-xs leading-relaxed text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]/60 focus:border-[var(--primary)]/60 focus:ring-1 focus:ring-[var(--primary)]/40"
      />

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`author-notes-depth-${chatId}`} className="text-[0.6875rem] font-medium">
            Injection Depth
          </label>
          <input
            id={`author-notes-depth-${chatId}`}
            type="text"
            inputMode="numeric"
            value={depthStr}
            onChange={(event) => setDepthStr(event.target.value.replace(/\D/g, ""))}
            onBlur={handleDepthBlur}
            className="w-16 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-right text-xs tabular-nums text-[var(--foreground)] outline-none focus:border-[var(--primary)]/60 focus:ring-1 focus:ring-[var(--primary)]/40"
          />
        </div>
        <p className="text-[0.625rem] text-[var(--muted-foreground)]">
          Depth 0 = end of conversation, 4 = four messages from the end.
        </p>
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
          <span className="font-medium">Every</span>
          <input
            type="text"
            inputMode="numeric"
            aria-label="Insert every this many messages"
            value={intervalStr}
            onChange={(event) => setIntervalStr(event.target.value.replace(/\D/g, ""))}
            onBlur={handleIntervalBlur}
            className="w-12 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-right text-xs tabular-nums text-[var(--foreground)] outline-none focus:border-[var(--primary)]/60 focus:ring-1 focus:ring-[var(--primary)]/40"
          />
          <span className="text-[var(--muted-foreground)]">messages, as</span>
          <select
            aria-label="Author's Notes role"
            value={savedRole}
            onChange={(event) => handleRoleChange(readAuthorNotesRole(event.target.value))}
            className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]/60 focus:ring-1 focus:ring-[var(--primary)]/40"
          >
            <option value="system">System</option>
            <option value="user">User</option>
            <option value="assistant">Assistant</option>
          </select>
        </div>
        <p className="text-[0.625rem] text-[var(--muted-foreground)]">
          0 = disabled, 1 = every turn, 2 = every other turn.
        </p>
      </div>
    </div>
  );
}
