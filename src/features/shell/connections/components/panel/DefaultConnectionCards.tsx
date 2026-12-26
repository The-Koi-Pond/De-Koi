import { Bot, Image as ImageIcon, MessageSquare } from "lucide-react";
import { boolish } from "../../../../../engine/generation/runtime-records";
import { useUIStore } from "../../../../../shared/stores/ui.store";

export interface ConnectionRowData {
  id: string;
  name: string;
  provider: string;
  model: string;
  imagePath?: string | null;
  imageFilename?: string | null;
  useForRandom?: string | boolean | null;
  isDefault?: string | boolean | null;
  default?: string | boolean | null;
  defaultForAgents?: string | boolean | null;
  folderId?: string | null;
}

export function DefaultChatConnectionCard({ connectionsList }: { connectionsList: ConnectionRowData[] }) {
  const openConnectionDetail = useUIStore((state) => state.openConnectionDetail);
  const defaultChat = connectionsList.find(
    (conn) => conn.provider !== "image_generation" && (boolish(conn.isDefault, false) || boolish(conn.default, false)),
  );

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/15 text-[var(--primary)]">
            <MessageSquare size="0.875rem" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--foreground)]">Default for Chats</p>
            <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">
              {defaultChat
                ? `${defaultChat.name} • ${defaultChat.model || "No model set"}`
                : "No default chat connection set"}
            </p>
          </div>
        </div>
        {defaultChat && (
          <button
            type="button"
            title="Open default chat connection"
            onClick={() => openConnectionDetail(defaultChat.id)}
            className="shrink-0 rounded-lg border border-[var(--border)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Open
          </button>
        )}
      </div>
      {!defaultChat && (
        <p className="mt-2 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
          Open a text connection and turn on <strong>Use as default chat connection</strong>.
        </p>
      )}
    </div>
  );
}

export function DefaultAgentConnectionCard({ connectionsList }: { connectionsList: ConnectionRowData[] }) {
  const openConnectionDetail = useUIStore((state) => state.openConnectionDetail);
  const defaultAgent = connectionsList.find(
    (conn) => conn.provider !== "image_generation" && boolish(conn.defaultForAgents, false),
  );

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-400">
            <Bot size="0.875rem" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--foreground)]">Default for Agents</p>
            <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">
              {defaultAgent
                ? `${defaultAgent.name} • ${defaultAgent.model || "No model set"}`
                : "No default agent connection set"}
            </p>
          </div>
        </div>
        {defaultAgent && (
          <button
            type="button"
            title="Open default agent connection"
            onClick={() => openConnectionDetail(defaultAgent.id)}
            className="shrink-0 rounded-lg border border-[var(--border)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Open
          </button>
        )}
      </div>
      {!defaultAgent && (
        <p className="mt-2 text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
          Open a text connection and turn on <strong>Use as default agent connection</strong>.
        </p>
      )}
    </div>
  );
}

export function DefaultIllustratorConnectionCard({ connectionsList }: { connectionsList: ConnectionRowData[] }) {
  const openConnectionDetail = useUIStore((state) => state.openConnectionDetail);
  const defaultIllustrator = connectionsList.find(
    (conn) => conn.provider === "image_generation" && boolish(conn.defaultForAgents, false),
  );

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <ImageIcon size="0.875rem" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--foreground)]">Default for Illustrator</p>
            <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">
              {defaultIllustrator
                ? `${defaultIllustrator.name} • ${defaultIllustrator.model || "Image generation"}`
                : "No default Illustrator connection set"}
            </p>
          </div>
        </div>
        {defaultIllustrator && (
          <button
            type="button"
            title="Open default Illustrator connection"
            onClick={() => openConnectionDetail(defaultIllustrator.id)}
            className="shrink-0 rounded-lg border border-[var(--border)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Open
          </button>
        )}
      </div>
    </div>
  );
}
