import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  Pencil,
  Plus,
  Search,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BUILT_IN_AGENTS, type BuiltInAgentMeta } from "../../../../engine/contracts/types/agent";
import { boolish } from "../../../../engine/generation/runtime-records";
import { resolveEntityImageUrl } from "../../../../shared/api/local-file-api";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { cn } from "../../../../shared/lib/utils";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  agentEnabledFlag,
  agentKeys,
  isCustomAgentConfig,
  useAgentConfigs,
  useCreateAgent,
  useDeleteAgent,
  useSetAgentEnabledByType,
  useUploadAgentImage,
  type AgentConfigRow,
} from "../hooks/use-agents";
import {
  useCustomTools,
  useDeleteCustomTool,
  useSetCustomToolEnabled,
  type CustomToolRow,
} from "../hooks/use-custom-tools";
import { commitAgentImportBatch, type StagedAgentImportPayload } from "../lib/agent-import-batch";
import { normalizeAgentImportPayloads } from "../lib/agent-import-export";

const CATEGORY_SECTIONS = [
  { key: "writer", title: "Writer Agents" },
  { key: "tracker", title: "Tracker Agents" },
  { key: "misc", title: "Misc Agents" },
] as const;

function AgentAvatar({
  imagePath,
  imageFilename,
  label,
  onUpload,
}: {
  imagePath?: string | null;
  imageFilename?: string | null;
  label: string;
  onUpload: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!imagePath && !imageFilename) {
      setUrl(null);
      return;
    }
    void resolveEntityImageUrl("agents", imagePath, imageFilename)
      .then((resolved) => {
        if (!cancelled) setUrl(resolved);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [imageFilename, imagePath]);

  const actionLabel = imagePath || imageFilename ? `Replace picture for ${label}` : `Upload picture for ${label}`;

  return (
    <button
      type="button"
      title={actionLabel}
      aria-label={actionLabel}
      onClick={(event) => {
        event.stopPropagation();
        onUpload();
      }}
      className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--secondary)] text-[var(--muted-foreground)] ring-1 ring-[var(--border)]/60 transition-colors hover:ring-[var(--primary)]/50"
    >
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <Bot size="0.875rem" aria-hidden="true" />
      )}
      <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100">
        <Camera size="0.75rem" aria-hidden="true" />
      </span>
    </button>
  );
}

function SectionHeader({
  title,
  count,
  open,
  onToggle,
  action,
}: {
  title: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-1 py-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
      >
        {open ? (
          <ChevronDown size="0.75rem" className="shrink-0" aria-hidden="true" />
        ) : (
          <ChevronRight size="0.75rem" className="shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">{title}</span>
        <span className="rounded-full bg-[var(--secondary)] px-1.5 py-0.5 text-[0.625rem] font-medium text-[var(--muted-foreground)]">
          {count}
        </span>
      </button>
      {action}
    </div>
  );
}

export function AgentsPanel() {
  const qc = useQueryClient();
  const { data: agents, isLoading: loadingAgents } = useAgentConfigs();
  const { data: customTools, isLoading: loadingTools } = useCustomTools();

  const createAgent = useCreateAgent();
  const deleteAgent = useDeleteAgent();
  const uploadAgentImage = useUploadAgentImage();
  const agentToggle = useSetAgentEnabledByType();
  const toolToggle = useSetCustomToolEnabled();
  const deleteCustomTool = useDeleteCustomTool();

  const agentDetailId = useUIStore((s) => s.agentDetailId);
  const toolDetailId = useUIStore((s) => s.toolDetailId);
  const openAgentDetail = useUIStore((s) => s.openAgentDetail);
  const openToolDetail = useUIStore((s) => s.openToolDetail);

  const [search, setSearch] = useState("");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    writer: true,
    tracker: true,
    misc: true,
    custom: true,
    tools: true,
  });
  const [importing, setImporting] = useState(false);
  const [importFailures, setImportFailures] = useState<string[]>([]);
  const [imageUploadTarget, setImageUploadTarget] = useState<{ id?: string; agentType: string } | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const agentByType = useMemo(() => {
    const map = new Map<string, AgentConfigRow>();
    for (const row of agents ?? []) {
      map.set(row.type, row);
    }
    return map;
  }, [agents]);

  const query = search.trim().toLowerCase();

  const matchesSearch = (name: string, description: string, type = "") => {
    if (!query) return true;
    return (
      name.toLowerCase().includes(query) ||
      description.toLowerCase().includes(query) ||
      type.toLowerCase().includes(query)
    );
  };

  const builtInByCategory = useMemo(() => {
    const map: Record<BuiltInAgentMeta["category"], BuiltInAgentMeta[]> = {
      writer: [],
      tracker: [],
      misc: [],
    };
    for (const meta of BUILT_IN_AGENTS) {
      const row = agentByType.get(meta.id);
      const description = row?.description ?? meta.description;
      if (matchesSearch(meta.name, description, meta.id)) {
        map[meta.category].push(meta);
      }
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentByType, query]);

  const customAgents = useMemo(() => {
    return (agents ?? [])
      .filter(isCustomAgentConfig)
      .filter((row) => matchesSearch(row.name, row.description ?? "", row.type))
      .sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, query]);

  const filteredTools = useMemo(() => {
    return (customTools ?? [])
      .filter((tool) => matchesSearch(tool.name, tool.description ?? ""))
      .sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customTools, query]);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const requestAgentImageUpload = (target: { id?: string; agentType: string }) => {
    setImageUploadTarget(target);
    imageInputRef.current?.click();
  };

  const handleImageFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    const target = imageUploadTarget;
    setImageUploadTarget(null);
    if (!file || !target) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file.");
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) {
        toast.error("Couldn't read the selected image.");
        return;
      }
      try {
        await uploadAgentImage.mutateAsync({
          id: target.id,
          agentType: target.agentType,
          image: dataUrl,
          filename: file.name,
        });
        toast.success("Agent picture updated.");
      } catch (error) {
        toast.error(toUserMessage(error, { fallback: "Couldn't upload agent picture." }));
      }
    };
    reader.onerror = () => {
      toast.error("Couldn't read the selected image.");
    };
    reader.readAsDataURL(file);
  };

  const handleImportFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    setImporting(true);
    setImportFailures([]);

    try {
      const usedTypes = new Set<string>((agents ?? []).map((row) => row.type));
      const staged: StagedAgentImportPayload[] = [];
      const stagingFailures: string[] = [];

      for (const file of files) {
        try {
          const text = await file.text();
          const parsed = JSON.parse(text) as unknown;
          const payloads = normalizeAgentImportPayloads(parsed, usedTypes);
          for (const payload of payloads) {
            staged.push({ fileName: file.name, payload });
          }
        } catch (error) {
          const reason = error instanceof Error ? error.message : "Invalid agent JSON file.";
          stagingFailures.push(`${file.name}: ${reason}`);
        }
      }

      if (stagingFailures.length > 0) {
        setImportFailures(stagingFailures);
        toast.error(
          stagingFailures.length === 1
            ? stagingFailures[0]
            : `Couldn't import agents (${stagingFailures.length} file errors).`,
        );
        return;
      }

      if (staged.length === 0) {
        toast.error("No custom agents found in the selected file(s).");
        return;
      }

      const result = await commitAgentImportBatch(
        staged,
        (payload) => createAgent.mutateAsync(payload),
        (id) => deleteAgent.mutateAsync(id),
      );

      if (result.atomic) {
        toast.success(`Imported ${result.imported} custom ${result.imported === 1 ? "agent" : "agents"}.`);
        return;
      }

      setImportFailures(result.failures);
      if (result.kept.length > 0) {
        void qc.invalidateQueries({ queryKey: agentKeys.all });
        toast.warning(
          `Agent import failed and ${result.kept.length} created ${result.kept.length === 1 ? "agent" : "agents"} could not be rolled back.`,
        );
      } else {
        toast.error("Agent import failed. Changes were rolled back.");
      }
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteTool = async (tool: CustomToolRow) => {
    const confirmed = await showConfirmDialog({
      title: "Delete Custom Tool",
      message: `Delete "${tool.name}"? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;
    try {
      await deleteCustomTool.mutateAsync(tool.id);
      toast.success(`Deleted "${tool.name}".`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete custom tool. Try again." }));
    }
  };

  const renderAgentRow = ({
    id,
    type,
    name,
    description,
    enabled,
    imagePath,
    imageFilename,
    detailId,
  }: {
    id?: string;
    type: string;
    name: string;
    description: string;
    enabled: boolean;
    imagePath?: string | null;
    imageFilename?: string | null;
    detailId: string;
  }) => {
    const pendingEnabled = agentToggle.pendingEnabledById.get(type);
    const effectiveEnabled = pendingEnabled ?? enabled;
    const isBusy = pendingEnabled !== undefined;
    const isSelected = agentDetailId === detailId || agentDetailId === type;

    return (
      <div
        key={detailId}
        role="button"
        tabIndex={0}
        onClick={() => openAgentDetail(detailId)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openAgentDetail(detailId);
          }
        }}
        className={cn(
          "group relative flex items-center gap-2.5 overflow-hidden rounded-xl border px-2.5 py-2 transition-colors max-md:flex-wrap",
          isSelected
            ? "border-[var(--primary)]/50 bg-[var(--primary)]/10"
            : "border-[var(--border)]/60 bg-[var(--card)]/60 hover:bg-[var(--accent)]/60",
        )}
      >
        <AgentAvatar
          imagePath={imagePath}
          imageFilename={imageFilename}
          label={name}
          onUpload={() => requestAgentImageUpload({ id, agentType: type })}
        />

        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-[var(--foreground)]">{name}</p>
          {description && <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{description}</p>}
        </div>

        <div
          data-de-koi-action-group="agent-row"
          className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:static max-md:ml-auto max-md:translate-y-0 max-md:opacity-100 md:absolute md:right-2 md:top-1/2 md:-translate-y-1/2 md:rounded-lg md:bg-[var(--sidebar)] md:px-1 md:py-0.5 md:shadow-sm md:ring-1 md:ring-[var(--border)]"
        >
          <button
            type="button"
            title={`Edit ${name}`}
            aria-label={`Edit ${name}`}
            onClick={(event) => {
              event.stopPropagation();
              openAgentDetail(detailId);
            }}
            className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
          >
            <Pencil size="0.75rem" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={isBusy}
            aria-pressed={effectiveEnabled}
            aria-label={`${effectiveEnabled ? "Disable" : "Enable"} ${name}`}
            title={effectiveEnabled ? "Disable agent" : "Enable agent"}
            onClick={(event) => {
              event.stopPropagation();
              agentToggle.setEnabled({ id: type, enabled: !effectiveEnabled });
            }}
            className={cn(
              "rounded p-1 transition-colors disabled:opacity-50",
              effectiveEnabled
                ? "text-[var(--primary)] hover:bg-[var(--primary)]/15"
                : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)]",
            )}
          >
            {effectiveEnabled ? (
              <ToggleRight size="1.125rem" aria-hidden="true" />
            ) : (
              <ToggleLeft size="1.125rem" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        className="hidden"
        onChange={(event) => void handleImportFiles(event)}
      />
      <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageFileChange} />

      <div className="flex items-center gap-1.5 border-b border-[var(--border)]/60 p-2.5">
        <label className="relative flex min-w-0 flex-1 items-center">
          <Search
            size="0.8125rem"
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 text-[var(--muted-foreground)]"
          />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search agents and tools..."
            aria-label="Search agents and tools..."
            className="h-8 w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--background)] pl-8 pr-2.5 text-xs text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]/60 focus:ring-1 focus:ring-[var(--ring)]"
          />
        </label>
        <button
          type="button"
          disabled={importing}
          onClick={() => importInputRef.current?.click()}
          title="Import custom agent"
          aria-label="Import custom agent"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
        >
          <Download size="0.8125rem" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => openAgentDetail("__new__")}
          className="flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[var(--primary)] px-2.5 text-xs font-medium text-[var(--primary-foreground)] transition-colors hover:brightness-110"
        >
          <Plus size="0.8125rem" aria-hidden="true" />
          <span>New</span>
        </button>
      </div>

      {importFailures.length > 0 && (
        <div
          role="alert"
          className="mx-2.5 mt-2.5 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 p-2.5 text-xs text-[var(--destructive)]"
        >
          <div className="flex items-center justify-between gap-2 font-medium">
            <span>Agent import issues</span>
            <button
              type="button"
              onClick={() => setImportFailures([])}
              aria-label="Dismiss import errors"
              className="rounded p-0.5 hover:bg-[var(--destructive)]/15"
            >
              <X size="0.75rem" aria-hidden="true" />
            </button>
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[0.6875rem]">
            {importFailures.map((failure, index) => (
              <li key={`${index}-${failure}`} className="break-words">
                {failure}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="min-w-0 flex-1 space-y-3 overflow-y-auto p-2.5">
        {loadingAgents && <p className="py-4 text-center text-xs text-[var(--muted-foreground)]">Loading agents...</p>}

        {CATEGORY_SECTIONS.map(({ key, title }) => {
          const items = builtInByCategory[key];
          if (query && items.length === 0) return null;
          const isOpen = openSections[key] ?? true;
          return (
            <section key={key} className="space-y-1.5">
              <SectionHeader title={title} count={items.length} open={isOpen} onToggle={() => toggleSection(key)} />
              {isOpen && (
                <div className="space-y-1.5">
                  {items.map((meta) => {
                    const row = agentByType.get(meta.id);
                    return renderAgentRow({
                      id: row?.id,
                      type: meta.id,
                      name: meta.name,
                      description: row?.description ?? meta.description,
                      enabled: row ? agentEnabledFlag(row.enabled, meta.enabledByDefault) : meta.enabledByDefault,
                      imagePath: row?.imagePath,
                      imageFilename: row?.imageFilename,
                      detailId: meta.id,
                    });
                  })}
                </div>
              )}
            </section>
          );
        })}

        <section className="space-y-1.5">
          <SectionHeader
            title="Custom Agents"
            count={customAgents.length}
            open={openSections.custom ?? true}
            onToggle={() => toggleSection("custom")}
          />
          {(openSections.custom ?? true) && (
            <div className="space-y-1.5">
              {customAgents.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2.5 text-center text-xs text-[var(--muted-foreground)]">
                  {query ? "No matching custom agents." : "No custom agents yet."}
                </p>
              ) : (
                customAgents.map((row) =>
                  renderAgentRow({
                    id: row.id,
                    type: row.type,
                    name: row.name,
                    description: row.description ?? "",
                    enabled: agentEnabledFlag(row.enabled, true),
                    imagePath: row.imagePath,
                    imageFilename: row.imageFilename,
                    detailId: row.id,
                  }),
                )
              )}
            </div>
          )}
        </section>

        <section className="space-y-1.5">
          <SectionHeader
            title="Custom Tools"
            count={filteredTools.length}
            open={openSections.tools ?? true}
            onToggle={() => toggleSection("tools")}
            action={
              <button
                type="button"
                onClick={() => openToolDetail("__new__")}
                title="New custom tool"
                aria-label="New custom tool"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
              >
                <Plus size="0.75rem" aria-hidden="true" />
              </button>
            }
          />
          {(openSections.tools ?? true) && (
            <div className="space-y-1.5">
              {loadingTools ? (
                <p className="py-2 text-center text-xs text-[var(--muted-foreground)]">Loading tools...</p>
              ) : filteredTools.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-2.5 text-center text-xs text-[var(--muted-foreground)]">
                  {query ? "No matching custom tools." : "No custom tools yet."}
                </p>
              ) : (
                filteredTools.map((tool) => {
                  const pendingEnabled = toolToggle.pendingEnabledById.get(tool.id);
                  const effectiveEnabled = pendingEnabled ?? boolish(tool.enabled, false);
                  const isBusy = pendingEnabled !== undefined;
                  const isSelected = toolDetailId === tool.id;
                  return (
                    <div
                      key={tool.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => openToolDetail(tool.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openToolDetail(tool.id);
                        }
                      }}
                      className={cn(
                        "group relative flex items-center gap-2.5 overflow-hidden rounded-xl border px-2.5 py-2 transition-colors max-md:flex-wrap",
                        isSelected
                          ? "border-[var(--primary)]/50 bg-[var(--primary)]/10"
                          : "border-[var(--border)]/60 bg-[var(--card)]/60 hover:bg-[var(--accent)]/60",
                      )}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/10 text-[var(--primary)]">
                        <Wrench size="0.875rem" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-xs font-medium text-[var(--foreground)]">{tool.name}</p>
                        {tool.description && (
                          <p className="truncate text-[0.6875rem] text-[var(--muted-foreground)]">{tool.description}</p>
                        )}
                      </div>
                      <div
                        data-de-koi-action-group="agent-row"
                        className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-md:static max-md:ml-auto max-md:translate-y-0 max-md:opacity-100 md:absolute md:right-2 md:top-1/2 md:-translate-y-1/2 md:rounded-lg md:bg-[var(--sidebar)] md:px-1 md:py-0.5 md:shadow-sm md:ring-1 md:ring-[var(--border)]"
                      >
                        <button
                          type="button"
                          title={`Edit ${tool.name}`}
                          aria-label={`Edit ${tool.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            openToolDetail(tool.id);
                          }}
                          className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
                        >
                          <Pencil size="0.75rem" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          title={`Delete ${tool.name}`}
                          aria-label={`Delete ${tool.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleDeleteTool(tool);
                          }}
                          className="rounded p-1.5 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/15 hover:text-[var(--destructive)]"
                        >
                          <Trash2 size="0.75rem" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          aria-pressed={effectiveEnabled}
                          aria-label={`${effectiveEnabled ? "Disable" : "Enable"} ${tool.name}`}
                          title={effectiveEnabled ? "Disable tool" : "Enable tool"}
                          onClick={(event) => {
                            event.stopPropagation();
                            toolToggle.setEnabled({ id: tool.id, enabled: !effectiveEnabled });
                          }}
                          className={cn(
                            "rounded p-1 transition-colors disabled:opacity-50",
                            effectiveEnabled
                              ? "text-[var(--primary)] hover:bg-[var(--primary)]/15"
                              : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)]",
                          )}
                        >
                          {effectiveEnabled ? (
                            <ToggleRight size="1.125rem" aria-hidden="true" />
                          ) : (
                            <ToggleLeft size="1.125rem" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
