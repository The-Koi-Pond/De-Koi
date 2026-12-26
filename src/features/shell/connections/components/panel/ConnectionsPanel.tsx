import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { ExternalLink, FolderPlus, Link, Plus } from "lucide-react";
import { toast } from "sonner";
import type { ConnectionFolder } from "../../../../../engine/contracts/types/connection";
import { showConfirmDialog } from "../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useChatStore } from "../../../../../shared/stores/chat.store";
import { useSetupJourneyStore } from "../../../../../shared/stores/setup-journey.store";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import {
  isSyntheticConnection,
  useConnectionFolders,
  useConnections,
  useCreateConnectionFolder,
  useDeleteConnectionFolder,
  useMoveConnection,
  useReorderConnectionFolders,
  useUpdateConnectionFolder,
  useUploadConnectionImage,
} from "../../../../catalog/connections";
import { hasUsableLanguageConnection, SetupJourneyContextBanner } from "../../../onboarding/shell";
import { TTSConfigCard } from "../../../settings/index";
import { useOpenRouterStarterConnection } from "../../lib/use-openrouter-starter-connection";
import { HelperModelsCard } from "../HelperModelsCard";
import { LocalSidecarCard } from "../LocalSidecarCard";
import { OpenRouterLoginCard } from "../OpenRouterLoginCard";
import { useConnectionFolderReorder } from "../connection-folder-reorder";
import { ConnectionFolderRow } from "./ConnectionFolderRow";
import { CONNECTION_DRAG_MIME, ConnectionRow } from "./ConnectionRow";
import {
  DefaultAgentConnectionCard,
  DefaultChatConnectionCard,
  DefaultIllustratorConnectionCard,
  type ConnectionRowData,
} from "./DefaultConnectionCards";
import { MoveToFolderModal } from "./MoveToFolderModal";

export { ConnectionFolderRow } from "./ConnectionFolderRow";
export { DefaultAgentConnectionCard, DefaultChatConnectionCard } from "./DefaultConnectionCards";

function toRowData(raw: Record<string, unknown>): ConnectionRowData {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    provider: String(raw.provider ?? ""),
    model: typeof raw.model === "string" ? raw.model : "",
    imagePath: typeof raw.imagePath === "string" ? raw.imagePath : null,
    imageFilename: typeof raw.imageFilename === "string" ? raw.imageFilename : null,
    useForRandom: (raw.useForRandom as string | boolean | null | undefined) ?? null,
    isDefault: (raw.isDefault as string | boolean | null | undefined) ?? null,
    default: (raw.default as string | boolean | null | undefined) ?? null,
    defaultForAgents: (raw.defaultForAgents as string | boolean | null | undefined) ?? null,
    folderId: typeof raw.folderId === "string" ? raw.folderId : null,
  };
}

function nextUniqueFolderName(existing: readonly ConnectionFolder[]): string {
  const names = new Set(existing.map((folder) => folder.name.trim().toLowerCase()));
  if (!names.has("new folder")) return "New Folder";
  let index = 2;
  while (names.has(`new folder ${index}`)) {
    index += 1;
  }
  return `New Folder ${index}`;
}

export function ConnectionsPanel() {
  const { data: rawConnections, isLoading } = useConnections();
  const { data: rawFolders } = useConnectionFolders();
  const createFolder = useCreateConnectionFolder();
  const updateFolder = useUpdateConnectionFolder();
  const deleteFolder = useDeleteConnectionFolder();
  const reorderFolders = useReorderConnectionFolders();
  const moveConnection = useMoveConnection();
  const uploadConnectionImage = useUploadConnectionImage();

  const openModal = useUIStore((state) => state.openModal);
  const closeConnectionDetail = useUIStore((state) => state.closeConnectionDetail);
  const closeRightPanel = useUIStore((state) => state.closeRightPanel);
  const linkApiBannerDismissed = useUIStore((state) => state.linkApiBannerDismissed);
  const dismissLinkApiBanner = useUIStore((state) => state.dismissLinkApiBanner);
  const activeChat = useChatStore((state) => state.activeChat);
  const setupIntent = useSetupJourneyStore((state) => state.intent);

  const openRouterStarter = useOpenRouterStarterConnection();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadTargetId, setUploadTargetId] = useState<string | null>(null);
  const [moveTarget, setMoveTarget] = useState<ConnectionRowData | null>(null);
  const [draggedConnectionId, setDraggedConnectionId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | "root" | null>(null);

  const displayConnections = useMemo(() => {
    const list = (rawConnections ?? []) as Array<Record<string, unknown> & { id: string; synthetic?: boolean }>;
    return list.filter((conn) => !isSyntheticConnection(conn)).map(toRowData);
  }, [rawConnections]);

  const sortedFoldersFromServer = useMemo(() => {
    return [...(rawFolders ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [rawFolders]);

  const [optimisticOrder, setOptimisticOrder] = useState<string[] | null>(null);

  useEffect(() => {
    setOptimisticOrder(null);
  }, [rawFolders]);

  const sortedFolders = useMemo(() => {
    if (!optimisticOrder) return sortedFoldersFromServer;
    const byId = new Map(sortedFoldersFromServer.map((folder) => [folder.id, folder]));
    const ordered: ConnectionFolder[] = [];
    for (const id of optimisticOrder) {
      const folder = byId.get(id);
      if (folder) {
        ordered.push(folder);
        byId.delete(id);
      }
    }
    for (const folder of byId.values()) {
      ordered.push(folder);
    }
    return ordered;
  }, [optimisticOrder, sortedFoldersFromServer]);

  const folderOrder = useMemo(() => sortedFolders.map((folder) => folder.id), [sortedFolders]);

  const { drag: folderDrag, startDrag: startFolderDrag } = useConnectionFolderReorder(folderOrder, (nextOrder) => {
    setOptimisticOrder(nextOrder);
    reorderFolders.mutate(nextOrder);
  });

  const folderIds = useMemo(() => new Set(sortedFolders.map((folder) => folder.id)), [sortedFolders]);

  const { connectionsByFolder, unfiledConnections } = useMemo(() => {
    const map = new Map<string, ConnectionRowData[]>();
    const unfiled: ConnectionRowData[] = [];
    for (const conn of displayConnections) {
      if (conn.folderId && folderIds.has(conn.folderId)) {
        const list = map.get(conn.folderId) ?? [];
        list.push(conn);
        map.set(conn.folderId, list);
      } else {
        unfiled.push(conn);
      }
    }
    return { connectionsByFolder: map, unfiledConnections: unfiled };
  }, [displayConnections, folderIds]);

  const noConnectionsYet = !isLoading && displayConnections.length === 0 && sortedFolders.length === 0;
  const showMoveButton = sortedFolders.length > 0;

  const handleRequestImageUpload = (connectionId: string) => {
    setUploadTargetId(connectionId);
    fileInputRef.current?.click();
  };

  const handleImageFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    const targetId = uploadTargetId;
    setUploadTargetId(null);
    if (!file || !targetId) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file.");
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result) {
        toast.error("Couldn't read the selected image.");
        return;
      }
      try {
        await uploadConnectionImage.mutateAsync({ id: targetId, image: result, filename: file.name });
        toast.success("Connection picture updated.");
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't upload connection picture." }));
      }
    };
    reader.onerror = () => {
      toast.error("Couldn't read the selected image.");
    };
    reader.readAsDataURL(file);
  };

  const handleCreateFolder = () => {
    createFolder.mutate({ name: nextUniqueFolderName(sortedFolders) });
  };

  const handleToggleCollapse = (folder: ConnectionFolder) => {
    updateFolder.mutate({ id: folder.id, collapsed: !folder.collapsed });
  };

  const handleRenameFolder = (folderId: string, rawName: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) return;
    updateFolder.mutate({ id: folderId, name: trimmed });
  };

  const handleDeleteFolder = async (folder: ConnectionFolder) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Folder",
      message: `Delete folder "${folder.name}"? Connections inside will move back to Unfiled.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;
    deleteFolder.mutate(folder.id);
  };

  const readDraggedConnectionId = (event: DragEvent<HTMLElement>): string | null => {
    const fromMime = event.dataTransfer.getData(CONNECTION_DRAG_MIME);
    if (fromMime) return fromMime;
    const fromText = event.dataTransfer.getData("text/plain");
    if (fromText) return fromText;
    return draggedConnectionId;
  };

  const handleFolderDragOver = (event: DragEvent<HTMLElement>, folderId: string) => {
    if (!draggedConnectionId && !event.dataTransfer.types.includes(CONNECTION_DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTargetFolderId(folderId);
  };

  const handleFolderDragLeave = (event: DragEvent<HTMLElement>, folderId: string) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTargetFolderId((current) => (current === folderId ? null : current));
  };

  const handleFolderDrop = (event: DragEvent<HTMLElement>, folderId: string) => {
    event.preventDefault();
    const connId = readDraggedConnectionId(event);
    setDropTargetFolderId(null);
    setDraggedConnectionId(null);
    if (connId) {
      moveConnection.mutate({ connectionId: connId, folderId });
    }
  };

  const handleRootDragOver = (event: DragEvent<HTMLElement>) => {
    if (!draggedConnectionId && !event.dataTransfer.types.includes(CONNECTION_DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTargetFolderId("root");
  };

  const handleRootDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTargetFolderId((current) => (current === "root" ? null : current));
  };

  const handleRootDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const connId = readDraggedConnectionId(event);
    setDropTargetFolderId(null);
    setDraggedConnectionId(null);
    if (connId) {
      moveConnection.mutate({ connectionId: connId, folderId: null });
    }
  };

  const renderConnectionRow = (conn: ConnectionRowData) => (
    <ConnectionRow
      key={conn.id}
      conn={conn}
      showMoveButton={showMoveButton}
      onRequestImageUpload={handleRequestImageUpload}
      onRequestMove={setMoveTarget}
      onDragStart={setDraggedConnectionId}
      onDragEnd={() => {
        setDraggedConnectionId(null);
        setDropTargetFolderId(null);
      }}
    />
  );

  return (
    <div className="flex flex-col gap-3 p-3">
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageFileChange} />

      {setupIntent && !setupIntent.completed && (
        <SetupJourneyContextBanner
          owner="connection"
          mode={setupIntent.mode}
          ready={hasUsableLanguageConnection(rawConnections)}
          onReturn={() => {
            closeConnectionDetail();
            closeRightPanel();
          }}
        />
      )}

      {(noConnectionsYet || openRouterStarter.active) && (
        <OpenRouterLoginCard
          variant="hero"
          prepare={openRouterStarter.prepare}
          onCancel={() => void openRouterStarter.cancel()}
        />
      )}

      {noConnectionsYet ? (
        <>
          <div className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] px-4 py-4">
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/15 text-[var(--primary)]">
                <Link size="1rem" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--foreground)]">Connect a language model</h3>
                <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
                  Add an API key, subscription login, or local server so your characters can reply.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openModal("create-connection")}
              className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
            >
              <Plus size="0.875rem" aria-hidden="true" />
              Add your first connection
            </button>
          </div>

          <LocalSidecarCard />

          {!linkApiBannerDismissed && (
            <div className="flex flex-col gap-2 rounded-xl border border-[var(--border)]/70 bg-[var(--secondary)]/40 px-3.5 py-3">
              <p className="text-[0.6875rem] font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                Optional provider suggestion
              </p>
              <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
                Need an OpenAI-compatible aggregator? You can check out LinkAPI or use any provider you prefer.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href="https://linkapi.ai/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                >
                  <ExternalLink size="0.75rem" aria-hidden="true" />
                  Explore LinkAPI
                </a>
                <button
                  type="button"
                  onClick={dismissLinkApiBanner}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
                >
                  Don&apos;t show again
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openModal("create-connection")}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-2 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
            >
              <Plus size="0.875rem" aria-hidden="true" />
              Add Connection
            </button>
            <button
              type="button"
              onClick={handleCreateFolder}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
            >
              <FolderPlus size="0.875rem" aria-hidden="true" />
              New Folder
            </button>
          </div>

          {activeChat && (
            <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
              Click to edit · Set active connection in Chat Settings
            </p>
          )}

          {isLoading ? (
            <div className="space-y-2">
              <div className="h-12 animate-pulse rounded-xl bg-[var(--secondary)]/60" />
              <div className="h-12 animate-pulse rounded-xl bg-[var(--secondary)]/60" />
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {sortedFolders.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {sortedFolders.map((folder) => (
                    <ConnectionFolderRow
                      key={folder.id}
                      folder={folder}
                      entries={connectionsByFolder.get(folder.id) ?? []}
                      renderConnectionRow={renderConnectionRow}
                      isDropTarget={dropTargetFolderId === folder.id}
                      isDragging={folderDrag?.folderId === folder.id}
                      folderLandsAt={folderDrag?.overId === folder.id ? folderDrag.landsAt : null}
                      draggedConnectionId={draggedConnectionId}
                      onGripPointerDown={startFolderDrag}
                      onToggleCollapse={handleToggleCollapse}
                      onRename={handleRenameFolder}
                      onDelete={(target) => void handleDeleteFolder(target)}
                      onConnectionDragOver={handleFolderDragOver}
                      onConnectionDragLeave={handleFolderDragLeave}
                      onConnectionDrop={handleFolderDrop}
                    />
                  ))}
                </div>
              )}

              <div
                data-connection-folder-root
                onDragOver={handleRootDragOver}
                onDragLeave={handleRootDragLeave}
                onDrop={handleRootDrop}
                className={cn(
                  "flex flex-col gap-1.5 rounded-lg transition-colors",
                  dropTargetFolderId === "root" && "bg-[var(--primary)]/10 p-1.5 ring-1 ring-[var(--primary)]/40",
                )}
              >
                {unfiledConnections.map((conn) => renderConnectionRow(conn))}
              </div>
            </div>
          )}

          <div className="mt-2 flex flex-col gap-2.5 border-t border-[var(--border)]/50 pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              Defaults and extras
            </h3>
            <LocalSidecarCard />
            <TTSConfigCard />
            <DefaultChatConnectionCard connectionsList={displayConnections} />
            <DefaultAgentConnectionCard connectionsList={displayConnections} />
            <DefaultIllustratorConnectionCard connectionsList={displayConnections} />
            <HelperModelsCard />
          </div>
        </>
      )}

      <MoveToFolderModal
        connection={moveTarget}
        folders={sortedFolders}
        onClose={() => setMoveTarget(null)}
        onMove={(connectionId, folderId) => moveConnection.mutate({ connectionId, folderId })}
      />
    </div>
  );
}
