export type FolderForest<T extends { id: string; parentFolderId: string | null; order: number }> = {
  roots: T[];
  childrenByParent: Map<string, T[]>;
};

export function canReparentFolder(
  folders: ReadonlyArray<{ id: string; parentFolderId: string | null; lorebookId?: string }>,
  folderId: string,
  newParentId: string | null,
): { ok: true } | { ok: false; reason: string } {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const folder = byId.get(folderId);
  if (!folder) {
    return { ok: false, reason: "Folder not found." };
  }
  if (newParentId === null) {
    return { ok: true };
  }
  if (newParentId === folderId) {
    return { ok: false, reason: "A folder cannot be its own parent." };
  }

  const targetParent = byId.get(newParentId);
  if (!targetParent) {
    return { ok: false, reason: "Target parent folder not found." };
  }
  if ((folder.lorebookId ?? null) !== (targetParent.lorebookId ?? null)) {
    return { ok: false, reason: "A folder can only nest under a folder in the same lorebook." };
  }

  const seen = new Set<string>();
  let cursor: string | null = newParentId;
  while (cursor) {
    if (cursor === folderId) {
      return { ok: false, reason: "A folder cannot be nested inside one of its own subfolders." };
    }
    if (seen.has(cursor)) break;
    seen.add(cursor);
    cursor = byId.get(cursor)?.parentFolderId ?? null;
  }

  return { ok: true };
}

export function collectHiddenFolderIds(
  folders: ReadonlyArray<{ id: string; parentFolderId: string | null }>,
  collapsedFolderIds: ReadonlySet<string>,
): Set<string> {
  const hidden = new Set<string>();
  if (collapsedFolderIds.size === 0) return hidden;

  const childrenByParent = new Map<string, string[]>();
  for (const folder of folders) {
    if (!folder.parentFolderId) continue;
    const children = childrenByParent.get(folder.parentFolderId);
    if (children) children.push(folder.id);
    else childrenByParent.set(folder.parentFolderId, [folder.id]);
  }

  const queue: string[] = [];
  for (const collapsedId of collapsedFolderIds) {
    if (!hidden.has(collapsedId)) {
      hidden.add(collapsedId);
      queue.push(collapsedId);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByParent.get(current);
    if (!children) continue;
    for (const childId of children) {
      if (!hidden.has(childId)) {
        hidden.add(childId);
        queue.push(childId);
      }
    }
  }

  return hidden;
}

export function buildFolderForest<T extends { id: string; parentFolderId: string | null; order: number }>(
  folders: readonly T[],
): FolderForest<T> {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const roots: T[] = [];
  const childrenByParent = new Map<string, T[]>();

  for (const folder of folders) {
    const parentId = folder.parentFolderId;
    if (parentId && parentId !== folder.id && byId.has(parentId)) {
      const siblings = childrenByParent.get(parentId);
      if (siblings) siblings.push(folder);
      else childrenByParent.set(parentId, [folder]);
    } else {
      roots.push(folder);
    }
  }

  const reachable = new Set<string>();
  const markReachable = (startId: string) => {
    const queue = [startId];
    reachable.add(startId);
    while (queue.length > 0) {
      const current = queue.shift()!;
      const children = childrenByParent.get(current);
      if (!children) continue;
      for (const child of children) {
        if (!reachable.has(child.id)) {
          reachable.add(child.id);
          queue.push(child.id);
        }
      }
    }
  };

  for (const root of roots) {
    if (!reachable.has(root.id)) markReachable(root.id);
  }

  const orderedFolders = [...folders].sort((a, b) => a.order - b.order);
  for (const folder of orderedFolders) {
    if (reachable.has(folder.id)) continue;
    roots.push(folder);
    if (folder.parentFolderId) {
      const siblings = childrenByParent.get(folder.parentFolderId);
      if (siblings) {
        const remaining = siblings.filter((child) => child.id !== folder.id);
        if (remaining.length > 0) childrenByParent.set(folder.parentFolderId, remaining);
        else childrenByParent.delete(folder.parentFolderId);
      }
    }
    markReachable(folder.id);
  }

  roots.sort((a, b) => a.order - b.order);
  for (const siblings of childrenByParent.values()) {
    siblings.sort((a, b) => a.order - b.order);
  }

  return { roots, childrenByParent };
}
