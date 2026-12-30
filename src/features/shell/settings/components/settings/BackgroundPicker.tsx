import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Image as ImageIcon, Loader2, Pencil, Plus, Tag, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import {
  backgroundFileUrlFromPath,
  displayableAssetSrc,
  resolveManagedAssetThumbnailFileUrl,
  resolveManagedLocalAssetUrl,
  userBackgroundUrl,
} from "../../../../../shared/api/local-file-api";
import { backgroundsApi } from "../../../../../shared/api/settings-assets-api";
import { ImageUploadDropzone } from "../../../../../shared/components/ui/ImageUploadDropzone";
import { useMutation } from "../../../../../shared/hooks/use-mutation";
import { chatBackgroundUrlToMetadata } from "../../../../../shared/lib/backgrounds";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";

interface BackgroundPickerProps {
  selected: string | null;
  onSelect: (url: string | null) => void;
}

interface RawBackgroundItem {
  id?: string;
  filename?: string;
  name?: string;
  path?: string;
  absolutePath?: string | null;
  url?: string;
  tags?: unknown;
  source?: string;
  type?: string;
  isDirectory?: boolean;
  editable?: boolean;
  deletable?: boolean;
  renameable?: boolean;
}

interface NormalizedBackground {
  filename: string;
  url: string;
  absolutePath: string | null;
  tags: string[];
  isBuiltIn: boolean;
  canRename: boolean;
  canDelete: boolean;
  canEditTags: boolean;
}

interface BackgroundUploadResponse {
  success?: boolean;
  filename?: string;
  url?: string;
}

interface BackgroundRenameResponse {
  success?: boolean;
  filename?: string;
  url?: string;
}

function stripFileExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf(".");
  return dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
}

function sanitizeBackgroundTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, "")
    .trim()
    .slice(0, 40);
}

function isBackgroundSelected(selected: string | null, item: NormalizedBackground): boolean {
  if (!selected) return false;
  if (selected === item.url) return true;
  const selectedMeta = chatBackgroundUrlToMetadata(selected);
  const itemMeta = chatBackgroundUrlToMetadata(item.url);
  return Boolean(selectedMeta && (selectedMeta === item.filename || selectedMeta === itemMeta));
}

function BackgroundThumbnail({
  filename,
  absolutePath,
  url,
}: {
  filename: string;
  absolutePath: string | null;
  url: string;
}) {
  const syncFallback = useMemo(
    () => displayableAssetSrc(backgroundFileUrlFromPath(filename, absolutePath)),
    [absolutePath, filename],
  );
  const [src, setSrc] = useState<string | undefined>(syncFallback);
  const [triedFullFallback, setTriedFullFallback] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setTriedFullFallback(false);
    setSrc(syncFallback);

    const resolveFallback = async () => {
      if (syncFallback) {
        if (!cancelled) setSrc(syncFallback);
        return;
      }
      try {
        const resolved = await resolveManagedLocalAssetUrl(url);
        if (!cancelled) setSrc(displayableAssetSrc(resolved));
      } catch {
        if (!cancelled) setSrc(undefined);
      }
    };

    void (async () => {
      try {
        const thumb = await resolveManagedAssetThumbnailFileUrl("background", filename, 256);
        const displayThumb = displayableAssetSrc(thumb);
        if (displayThumb) {
          if (!cancelled) setSrc(displayThumb);
          return;
        }
      } catch {
        // Fall through to full asset fallback.
      }
      await resolveFallback();
    })();

    return () => {
      cancelled = true;
    };
  }, [filename, syncFallback, url]);

  const handleImageError = () => {
    if (triedFullFallback) {
      setSrc(undefined);
      return;
    }
    setTriedFullFallback(true);
    void (async () => {
      if (syncFallback && syncFallback !== src) {
        setSrc(syncFallback);
        return;
      }
      try {
        const resolved = await resolveManagedLocalAssetUrl(url);
        const nextSrc = displayableAssetSrc(resolved);
        setSrc(nextSrc && nextSrc !== src ? nextSrc : undefined);
      } catch {
        setSrc(undefined);
      }
    })();
  };

  if (!src) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[var(--secondary)]/60 text-[var(--muted-foreground)]">
        <ImageIcon size="1.125rem" aria-hidden />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={filename}
      loading="lazy"
      onError={handleImageError}
      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
    />
  );
}

export function BackgroundPicker({ selected, onSelect }: BackgroundPickerProps) {
  const qc = useQueryClient();
  const tagSuggestionsId = useId();
  const [renamingFilename, setRenamingFilename] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [editingTagsFilename, setEditingTagsFilename] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");

  const { data: rawBackgrounds = [], isLoading } = useQuery({
    queryKey: ["backgrounds"],
    queryFn: () => backgroundsApi.list<RawBackgroundItem[]>(),
  });

  const { data: rawAvailableTags = [] } = useQuery({
    queryKey: ["background-tags"],
    queryFn: () => backgroundsApi.tags<string[]>(),
  });

  const backgrounds = useMemo<NormalizedBackground[]>(() => {
    if (!Array.isArray(rawBackgrounds)) return [];
    const items: NormalizedBackground[] = [];
    for (const raw of rawBackgrounds) {
      if (!raw || raw.type === "folder" || raw.isDirectory === true) continue;
      const filename = (raw.filename ?? raw.name ?? raw.path ?? "").trim();
      if (!filename) continue;
      const isBuiltIn = raw.source === "built_in" || raw.editable === false;
      const tags = Array.isArray(raw.tags)
        ? raw.tags.map((tag) => (typeof tag === "string" ? sanitizeBackgroundTag(tag) : "")).filter(Boolean)
        : [];
      items.push({
        filename,
        url: raw.url?.trim() || userBackgroundUrl(filename),
        absolutePath: typeof raw.absolutePath === "string" ? raw.absolutePath : null,
        tags,
        isBuiltIn,
        canRename: !isBuiltIn && raw.renameable !== false,
        canDelete: !isBuiltIn && raw.deletable !== false,
        canEditTags: !isBuiltIn && raw.editable !== false,
      });
    }
    return items;
  }, [rawBackgrounds]);

  const availableTags = useMemo(() => {
    if (!Array.isArray(rawAvailableTags)) return [];
    return Array.from(
      new Set(
        rawAvailableTags.map((tag) => (typeof tag === "string" ? sanitizeBackgroundTag(tag) : "")).filter(Boolean),
      ),
    ).sort();
  }, [rawAvailableTags]);

  const uploadMutation = useMutation({
    mutationFn: async (files: File[]) => {
      const results = await Promise.allSettled(
        files.map((file) => backgroundsApi.upload<BackgroundUploadResponse>(file)),
      );
      let succeeded = 0;
      let lastUrl: string | null = null;
      const errors: string[] = [];

      for (const result of results) {
        if (result.status === "fulfilled") {
          succeeded += 1;
          const uploadedUrl =
            result.value?.url?.trim() || (result.value?.filename ? userBackgroundUrl(result.value.filename) : null);
          if (uploadedUrl) lastUrl = uploadedUrl;
        } else {
          errors.push(toUserMessage(result.reason, { fallback: "Failed to upload background." }));
        }
      }

      return { total: files.length, succeeded, lastUrl, errors };
    },
    meta: { handlesOwnErrors: true },
    onSuccess: ({ total, succeeded, lastUrl, errors }) => {
      if (succeeded > 0) {
        void qc.invalidateQueries({ queryKey: ["backgrounds"] });
        void qc.invalidateQueries({ queryKey: ["background-tags"] });
        if (lastUrl) onSelect(lastUrl);
        toast.success(succeeded === 1 ? "Uploaded 1 background." : `Uploaded ${succeeded} backgrounds.`);
      }
      if (errors.length > 0) {
        const uniqueError = errors[0] ?? "Failed to upload background.";
        toast.error(
          errors.length === 1 && total === 1
            ? uniqueError
            : `${errors.length} of ${total} background upload${total === 1 ? "" : "s"} failed: ${uniqueError}`,
        );
      }
    },
    onError: (error) => {
      toast.error(toUserMessage(error, { fallback: "Failed to upload background." }));
    },
  });

  const renameMutation = useMutation({
    mutationFn: ({ filename, name }: { filename: string; name: string; wasSelected: boolean }) =>
      backgroundsApi.rename<BackgroundRenameResponse>(filename, name),
    meta: { handlesOwnErrors: true },
    onSuccess: (data, variables) => {
      void qc.invalidateQueries({ queryKey: ["backgrounds"] });
      if (variables.wasSelected) {
        const nextUrl = data?.url?.trim() || (data?.filename ? userBackgroundUrl(data.filename) : null);
        if (nextUrl) onSelect(nextUrl);
      }
      setRenamingFilename(null);
      setRenameDraft("");
      toast.success("Background renamed.");
    },
    onError: (error) => {
      toast.error(toUserMessage(error, { fallback: "Failed to rename background." }));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ filename }: { filename: string; wasSelected: boolean }) => backgroundsApi.delete(filename),
    meta: { handlesOwnErrors: true },
    onSuccess: (_data, variables) => {
      void qc.invalidateQueries({ queryKey: ["backgrounds"] });
      void qc.invalidateQueries({ queryKey: ["background-tags"] });
      if (variables.wasSelected) {
        onSelect(null);
      }
      if (renamingFilename === variables.filename) {
        setRenamingFilename(null);
        setRenameDraft("");
      }
      if (editingTagsFilename === variables.filename) {
        setEditingTagsFilename(null);
        setTagDraft("");
      }
      toast.success("Background deleted.");
    },
    onError: (error) => {
      toast.error(toUserMessage(error, { fallback: "Failed to delete background." }));
    },
  });

  const updateTagsMutation = useMutation({
    mutationFn: ({ filename, tags }: { filename: string; tags: string[] }) => backgroundsApi.updateTags(filename, tags),
    meta: { handlesOwnErrors: true },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["backgrounds"] });
      void qc.invalidateQueries({ queryKey: ["background-tags"] });
    },
    onError: (error) => {
      toast.error(toUserMessage(error, { fallback: "Failed to update background tags." }));
    },
  });

  const handleRenameSubmit = (event: FormEvent, item: NormalizedBackground) => {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      toast.error("Enter a background name.");
      return;
    }
    renameMutation.mutate({
      filename: item.filename,
      name: trimmed,
      wasSelected: isBackgroundSelected(selected, item),
    });
  };

  const handleAddTagSubmit = (event: FormEvent, item: NormalizedBackground) => {
    event.preventDefault();
    const incoming = tagDraft
      .split(",")
      .map((part) => sanitizeBackgroundTag(part))
      .filter(Boolean);
    if (incoming.length === 0) {
      setTagDraft("");
      return;
    }
    const merged = Array.from(new Set([...item.tags, ...incoming]));
    setTagDraft("");
    if (merged.length === item.tags.length) return;
    updateTagsMutation.mutate({ filename: item.filename, tags: merged });
  };

  const handleRemoveTag = (item: NormalizedBackground, tagToRemove: string) => {
    const nextTags = item.tags.filter((tag) => tag !== tagToRemove);
    updateTagsMutation.mutate({ filename: item.filename, tags: nextTags });
  };

  const activeEditingBackground = useMemo(
    () => backgrounds.find((item) => item.filename === editingTagsFilename) ?? null,
    [backgrounds, editingTagsFilename],
  );

  const datalistTags = useMemo(() => {
    const existing = new Set(activeEditingBackground?.tags ?? []);
    return availableTags.filter((tag) => !existing.has(tag));
  }, [activeEditingBackground, availableTags]);

  return (
    <div className="min-w-0 space-y-2.5">
      <ImageUploadDropzone
        label="Upload background images"
        pending={uploadMutation.isPending}
        pendingLabel="Uploading…"
        dragLabel="Drop background images to upload"
        icon={
          uploadMutation.isPending ? <Loader2 size="0.875rem" className="animate-spin" /> : <Upload size="0.875rem" />
        }
        multiple
        onFilesSelected={(files) => uploadMutation.mutate(files)}
        className="w-full px-3 py-4"
      />

      <datalist id={tagSuggestionsId}>
        {datalistTags.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>

      {isLoading ? (
        <div className="flex items-center gap-2 rounded-lg bg-[var(--secondary)]/35 px-3 py-3 text-xs text-[var(--muted-foreground)]">
          <Loader2 size="0.875rem" className="animate-spin" />
          <span>Loading backgrounds…</span>
        </div>
      ) : backgrounds.length === 0 ? (
        <p className="rounded-lg bg-[var(--secondary)]/30 px-3 py-3 text-xs text-[var(--muted-foreground)]">
          No backgrounds yet. Upload images above to build your library.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {backgrounds.map((item) => {
            const active = isBackgroundSelected(selected, item);
            const isRenaming = renamingFilename === item.filename;
            const isEditingTags = editingTagsFilename === item.filename;
            const expanded = isRenaming || isEditingTags;

            return (
              <div
                key={item.filename}
                className={cn(
                  "min-w-0 overflow-hidden rounded-lg border bg-[var(--background)]/45 transition-colors",
                  active ? "border-[var(--primary)] ring-1 ring-[var(--primary)]/40" : "border-[var(--border)]",
                  expanded && "col-span-2",
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(active ? null : item.url)}
                  aria-pressed={active}
                  className="group relative block aspect-video w-full overflow-hidden bg-[var(--secondary)]/50 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--primary)]"
                >
                  <BackgroundThumbnail filename={item.filename} absolutePath={item.absolutePath} url={item.url} />
                  <span
                    className={cn(
                      "absolute left-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[0.5625rem] font-medium backdrop-blur-sm",
                      item.isBuiltIn
                        ? "bg-black/65 text-white/90"
                        : "bg-[var(--background)]/80 text-[var(--foreground)] ring-1 ring-[var(--border)]",
                    )}
                  >
                    {item.isBuiltIn ? "Built-in" : "Library"}
                  </span>
                  {active && (
                    <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm">
                      <Check size="0.75rem" strokeWidth={3} aria-hidden />
                    </span>
                  )}
                </button>

                <div className="min-w-0 space-y-1.5 p-2">
                  <div className="flex min-w-0 items-center justify-between gap-1.5">
                    <span
                      className="min-w-0 flex-1 truncate text-[0.6875rem] font-medium text-[var(--foreground)]"
                      title={item.filename}
                    >
                      {stripFileExtension(item.filename)}
                    </span>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {item.canEditTags && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditingTags) {
                              setEditingTagsFilename(null);
                              setTagDraft("");
                            } else {
                              setEditingTagsFilename(item.filename);
                              setTagDraft("");
                              setRenamingFilename(null);
                            }
                          }}
                          aria-label={`Edit tags for ${item.filename}`}
                          title="Edit tags"
                          className={cn(
                            "flex h-6 w-6 items-center justify-center rounded-md transition-colors",
                            isEditingTags
                              ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                              : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
                          )}
                        >
                          <Tag size="0.6875rem" aria-hidden />
                        </button>
                      )}
                      {item.canRename && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isRenaming) {
                              setRenamingFilename(null);
                              setRenameDraft("");
                            } else {
                              setRenamingFilename(item.filename);
                              setRenameDraft(stripFileExtension(item.filename));
                              setEditingTagsFilename(null);
                            }
                          }}
                          aria-label={`Rename ${item.filename}`}
                          title="Rename background"
                          className={cn(
                            "flex h-6 w-6 items-center justify-center rounded-md transition-colors",
                            isRenaming
                              ? "bg-[var(--primary)]/15 text-[var(--primary)]"
                              : "text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]",
                          )}
                        >
                          <Pencil size="0.6875rem" aria-hidden />
                        </button>
                      )}
                      {item.canDelete && (
                        <button
                          type="button"
                          disabled={deleteMutation.isPending}
                          onClick={() =>
                            deleteMutation.mutate({
                              filename: item.filename,
                              wasSelected: active,
                            })
                          }
                          aria-label={`Delete ${item.filename}`}
                          title="Delete background"
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)]/10 hover:text-[var(--destructive)] disabled:opacity-40"
                        >
                          <Trash2 size="0.6875rem" aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>

                  {!isEditingTags && item.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          className="max-w-full truncate rounded-full bg-[var(--secondary)]/70 px-1.5 py-0.5 text-[0.5625rem] text-[var(--muted-foreground)]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {isRenaming && (
                    <form
                      onSubmit={(event) => handleRenameSubmit(event, item)}
                      className="flex min-w-0 items-center gap-1 pt-0.5"
                    >
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        aria-label={`New name for ${item.filename}`}
                        placeholder="Background name"
                        autoFocus
                        className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
                      />
                      <button
                        type="submit"
                        disabled={renameMutation.isPending}
                        aria-label="Save background name"
                        title="Save"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] transition-colors hover:brightness-110 disabled:opacity-50"
                      >
                        {renameMutation.isPending ? (
                          <Loader2 size="0.75rem" className="animate-spin" />
                        ) : (
                          <Check size="0.75rem" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingFilename(null);
                          setRenameDraft("");
                        }}
                        aria-label="Cancel rename"
                        title="Cancel"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
                      >
                        <X size="0.75rem" />
                      </button>
                    </form>
                  )}

                  {isEditingTags && (
                    <div className="min-w-0 space-y-1.5 border-t border-[var(--border)]/60 pt-1.5">
                      {item.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--secondary)] px-2 py-0.5 text-[0.625rem] text-[var(--foreground)]"
                            >
                              <span className="truncate">{tag}</span>
                              <button
                                type="button"
                                disabled={updateTagsMutation.isPending}
                                onClick={() => handleRemoveTag(item, tag)}
                                aria-label={`Remove tag ${tag}`}
                                className="shrink-0 text-[var(--muted-foreground)] hover:text-[var(--destructive)] disabled:opacity-40"
                              >
                                <X size="0.625rem" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <form
                        onSubmit={(event) => handleAddTagSubmit(event, item)}
                        className="flex min-w-0 items-center gap-1"
                      >
                        <input
                          type="text"
                          list={tagSuggestionsId}
                          value={tagDraft}
                          onChange={(event) => setTagDraft(event.target.value)}
                          aria-label={`Add tag to ${item.filename}`}
                          placeholder="Add tag…"
                          className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
                        />
                        <button
                          type="submit"
                          disabled={updateTagsMutation.isPending || !sanitizeBackgroundTag(tagDraft)}
                          aria-label="Add tag"
                          title="Add tag"
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[var(--primary)] px-2 text-[0.6875rem] font-medium text-[var(--primary-foreground)] transition-colors hover:brightness-110 disabled:opacity-40"
                        >
                          <Plus size="0.75rem" />
                          <span>Add</span>
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
