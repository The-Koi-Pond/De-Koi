import { useEffect, useState, type DragEvent } from "react";
import { Camera, Check, Copy, FolderInput, Link, Shuffle, Trash2 } from "lucide-react";
import { boolish } from "../../../../../engine/generation/runtime-records";
import { resolveEntityImageUrl } from "../../../../../shared/api/local-file-api";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useDeleteConnection, useDuplicateConnection, useUpdateConnection } from "../../../../catalog/connections";
import type { ConnectionRowData } from "./DefaultConnectionCards";

export const CONNECTION_DRAG_MIME = "application/x-de-koi-connection-id";

const PROVIDER_BADGE_GRADIENTS: Record<string, string> = {
  openai: "from-emerald-500/30 to-teal-600/30 text-emerald-300",
  openai_chatgpt: "from-emerald-500/30 to-cyan-600/30 text-emerald-300",
  anthropic: "from-amber-500/30 to-orange-600/30 text-amber-300",
  claude_subscription: "from-amber-500/30 to-rose-600/30 text-amber-300",
  google: "from-sky-500/30 to-indigo-600/30 text-sky-300",
  google_ai_plan: "from-sky-500/30 to-blue-600/30 text-sky-300",
  google_vertex: "from-blue-500/30 to-indigo-600/30 text-blue-300",
  openrouter: "from-violet-500/30 to-fuchsia-600/30 text-violet-300",
  mistral: "from-orange-500/30 to-red-600/30 text-orange-300",
  cohere: "from-teal-500/30 to-cyan-600/30 text-teal-300",
  xai: "from-zinc-500/30 to-slate-600/30 text-zinc-200",
  nanogpt: "from-lime-500/30 to-emerald-600/30 text-lime-300",
  image_generation: "from-pink-500/30 to-purple-600/30 text-pink-300",
  custom: "from-slate-500/30 to-zinc-600/30 text-slate-300",
};

interface ConnectionRowProps {
  conn: ConnectionRowData;
  showMoveButton: boolean;
  onRequestImageUpload: (connectionId: string) => void;
  onRequestMove: (conn: ConnectionRowData) => void;
  onDragStart?: (connectionId: string) => void;
  onDragEnd?: () => void;
}

export function ConnectionRow({
  conn,
  showMoveButton,
  onRequestImageUpload,
  onRequestMove,
  onDragStart,
  onDragEnd,
}: ConnectionRowProps) {
  const openConnectionDetail = useUIStore((state) => state.openConnectionDetail);
  const connectionDetailId = useUIStore((state) => state.connectionDetailId);
  const activeChat = useChatStore((state) => state.activeChat);

  const updateConnection = useUpdateConnection();
  const duplicateConnection = useDuplicateConnection();
  const deleteConnection = useDeleteConnection();

  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!conn.imagePath && !conn.imageFilename) {
      setImageUrl(null);
      return;
    }
    void resolveEntityImageUrl("connections", conn.imagePath, conn.imageFilename)
      .then((resolved) => {
        if (!cancelled) setImageUrl(resolved);
      })
      .catch(() => {
        if (!cancelled) setImageUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [conn.imagePath, conn.imageFilename]);

  const inRandomPool = boolish(conn.useForRandom, false);
  const isSelected = activeChat?.connectionId === conn.id;
  const isEditing = connectionDetailId === conn.id;
  const pictureActionLabel = conn.imagePath ? "Replace connection picture" : "Upload connection picture";
  const badgeGradient = PROVIDER_BADGE_GRADIENTS[conn.provider] ?? PROVIDER_BADGE_GRADIENTS.custom;

  const handleDragStart = (event: DragEvent<HTMLDivElement>) => {
    if (!showMoveButton) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(CONNECTION_DRAG_MIME, conn.id);
    event.dataTransfer.setData("text/plain", conn.id);
    onDragStart?.(conn.id);
  };

  const handleDelete = async () => {
    const confirmed = await showConfirmDialog({
      title: "Delete Connection",
      message: `Delete "${conn.name}"? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;
    deleteConnection.mutate(conn.id);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={showMoveButton}
      onDragStart={handleDragStart}
      onDragEnd={() => onDragEnd?.()}
      onClick={() => openConnectionDetail(conn.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openConnectionDetail(conn.id);
        }
      }}
      className={cn(
        "group relative flex flex-col gap-2 rounded-xl border px-2.5 py-2 transition-colors md:flex-row md:items-center md:gap-2.5",
        isEditing
          ? "border-[var(--primary)]/50 bg-[var(--primary)]/10"
          : "border-[var(--border)]/60 bg-[var(--card)]/60 hover:bg-[var(--accent)]/60",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <button
          type="button"
          title={pictureActionLabel}
          aria-label={pictureActionLabel}
          onClick={(event) => {
            event.stopPropagation();
            onRequestImageUpload(conn.id);
          }}
          className={cn(
            "relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br ring-1 ring-[var(--border)]/60",
            badgeGradient,
          )}
        >
          {imageUrl ? (
            <img src={imageUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <Link size="0.9375rem" aria-hidden="true" />
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100">
            <Camera size="0.8125rem" aria-hidden="true" />
          </span>
          {isSelected && (
            <span
              aria-label="Active connection"
              className="absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white shadow"
            >
              <Check size="0.625rem" aria-hidden="true" />
            </span>
          )}
        </button>

        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-[var(--foreground)]" title={conn.name}>
            {conn.name}
          </p>
          <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">
            {conn.provider} • {conn.model || "No model set"}
          </p>
        </div>
      </div>

      <div
        data-de-koi-action-group="connection"
        className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:justify-end max-md:border-t max-md:border-[var(--border)]/30 max-md:pt-1.5 max-md:opacity-100 md:absolute md:right-2 md:top-1/2 md:-translate-y-1/2 md:rounded-lg md:bg-[var(--sidebar)] md:px-1 md:py-0.5 md:shadow-sm md:ring-1 md:ring-[var(--border)]"
      >
        <button
          type="button"
          title={inRandomPool ? "In random pool (click to remove)" : "Add to random pool"}
          aria-label={inRandomPool ? "In random pool (click to remove)" : "Add to random pool"}
          onClick={(event) => {
            event.stopPropagation();
            updateConnection.mutate({ id: conn.id, useForRandom: !inRandomPool });
          }}
          className={cn(
            "rounded p-1.5 transition-colors",
            inRandomPool
              ? "bg-[var(--primary)]/15 text-[var(--primary)]"
              : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
          )}
        >
          <Shuffle size="0.75rem" aria-hidden="true" />
        </button>

        {showMoveButton && (
          <button
            type="button"
            title="Move to folder"
            aria-label="Move to folder"
            onClick={(event) => {
              event.stopPropagation();
              onRequestMove(conn);
            }}
            className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
          >
            <FolderInput size="0.75rem" aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          title="Duplicate"
          aria-label="Duplicate"
          onClick={(event) => {
            event.stopPropagation();
            duplicateConnection.mutate(conn.id, {
              onSuccess: (data) => {
                if (data?.id) openConnectionDetail(data.id);
              },
            });
          }}
          className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
        >
          <Copy size="0.75rem" aria-hidden="true" />
        </button>

        <button
          type="button"
          title="Delete"
          aria-label="Delete"
          onClick={(event) => {
            event.stopPropagation();
            void handleDelete();
          }}
          className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
        >
          <Trash2 size="0.75rem" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
