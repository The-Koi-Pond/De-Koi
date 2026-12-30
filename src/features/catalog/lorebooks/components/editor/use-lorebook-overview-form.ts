import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Lorebook, LorebookCategory } from "../../../../../engine/contracts/types/lorebook";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { readBoolFlag } from "./lorebook-editor-utils";

interface LorebookOverviewFormSnapshot {
  name: string;
  description: string;
  category: LorebookCategory;
  enabled: boolean;
  isGlobal: boolean;
  excludeFromVectorization: boolean;
  scanDepth: number;
  tokenBudget: number;
  recursive: boolean;
  maxRecursionDepth: number;
  characterIds: string[];
  personaIds: string[];
  tags: string[];
}

interface UseLorebookOverviewFormParams {
  lorebook: Lorebook | undefined;
  lorebookId: string | null;
  onUpdateLorebook: (payload: { id: string } & Record<string, unknown>) => Promise<unknown>;
}

function dedupeIds(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean)));
}

function snapshotFromLorebook(lorebook: Lorebook | undefined): LorebookOverviewFormSnapshot {
  if (!lorebook) {
    return {
      name: "",
      description: "",
      category: "uncategorized",
      enabled: true,
      isGlobal: false,
      excludeFromVectorization: false,
      scanDepth: 2,
      tokenBudget: 2048,
      recursive: false,
      maxRecursionDepth: 3,
      characterIds: [],
      personaIds: [],
      tags: [],
    };
  }

  const rawCharacterIds =
    Array.isArray(lorebook.characterIds) && lorebook.characterIds.length > 0
      ? lorebook.characterIds
      : lorebook.characterId
        ? [lorebook.characterId]
        : [];
  const rawPersonaIds =
    Array.isArray(lorebook.personaIds) && lorebook.personaIds.length > 0
      ? lorebook.personaIds
      : lorebook.personaId
        ? [lorebook.personaId]
        : [];

  return {
    name: lorebook.name ?? "",
    description: lorebook.description ?? "",
    category: lorebook.category ?? "uncategorized",
    enabled: lorebook.enabled !== false,
    isGlobal: readBoolFlag(lorebook.isGlobal),
    excludeFromVectorization: readBoolFlag(lorebook.excludeFromVectorization),
    scanDepth: typeof lorebook.scanDepth === "number" ? lorebook.scanDepth : 2,
    tokenBudget: typeof lorebook.tokenBudget === "number" ? lorebook.tokenBudget : 2048,
    recursive: readBoolFlag(lorebook.recursiveScanning),
    maxRecursionDepth: typeof lorebook.maxRecursionDepth === "number" ? lorebook.maxRecursionDepth : 3,
    characterIds: dedupeIds(rawCharacterIds),
    personaIds: dedupeIds(rawPersonaIds),
    tags: Array.isArray(lorebook.tags) ? lorebook.tags : [],
  };
}

export function useLorebookOverviewForm({ lorebook, lorebookId, onUpdateLorebook }: UseLorebookOverviewFormParams) {
  const initial = snapshotFromLorebook(lorebook);

  const [formName, setFormNameState] = useState<string>(initial.name);
  const [formDescription, setFormDescriptionState] = useState<string>(initial.description);
  const [formCategory, setFormCategoryState] = useState<LorebookCategory>(initial.category);
  const [formEnabled, setFormEnabledState] = useState<boolean>(initial.enabled);
  const [formIsGlobal, setFormIsGlobalState] = useState<boolean>(initial.isGlobal);
  const [formExcludeFromVectorization, setFormExcludeFromVectorizationState] = useState<boolean>(
    initial.excludeFromVectorization,
  );
  const [formScanDepth, setFormScanDepthState] = useState<number>(initial.scanDepth);
  const [formTokenBudget, setFormTokenBudgetState] = useState<number>(initial.tokenBudget);
  const [formRecursive, setFormRecursiveState] = useState<boolean>(initial.recursive);
  const [formMaxRecursionDepth, setFormMaxRecursionDepthState] = useState<number>(initial.maxRecursionDepth);
  const [formCharacterIds, setFormCharacterIdsState] = useState<string[]>(initial.characterIds);
  const [formPersonaIds, setFormPersonaIdsState] = useState<string[]>(initial.personaIds);
  const [formTags, setFormTagsState] = useState<string[]>(initial.tags);
  const [newTag, setNewTag] = useState("");
  const [characterLinkSearch, setCharacterLinkSearch] = useState("");
  const [personaLinkSearch, setPersonaLinkSearch] = useState("");
  const [characterLinkPickerOpen, setCharacterLinkPickerOpen] = useState(false);
  const [personaLinkPickerOpen, setPersonaLinkPickerOpen] = useState(false);
  const [lorebookDirty, setLorebookDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadedLorebookIdRef = useRef<string | null>(lorebook?.id ?? null);
  const dirtyVersionRef = useRef(0);
  const formSnapshotRef = useRef<LorebookOverviewFormSnapshot>(initial);

  useEffect(() => {
    if (!lorebookId) {
      loadedLorebookIdRef.current = null;
      return;
    }
    if (!lorebook || loadedLorebookIdRef.current === lorebook.id) return;

    const next = snapshotFromLorebook(lorebook);
    loadedLorebookIdRef.current = lorebook.id;
    dirtyVersionRef.current = 0;
    formSnapshotRef.current = next;

    setFormNameState(next.name);
    setFormDescriptionState(next.description);
    setFormCategoryState(next.category);
    setFormEnabledState(next.enabled);
    setFormIsGlobalState(next.isGlobal);
    setFormExcludeFromVectorizationState(next.excludeFromVectorization);
    setFormScanDepthState(next.scanDepth);
    setFormTokenBudgetState(next.tokenBudget);
    setFormRecursiveState(next.recursive);
    setFormMaxRecursionDepthState(next.maxRecursionDepth);
    setFormCharacterIdsState(next.characterIds);
    setFormPersonaIdsState(next.personaIds);
    setFormTagsState(next.tags);
    setNewTag("");
    setCharacterLinkSearch("");
    setPersonaLinkSearch("");
    setCharacterLinkPickerOpen(false);
    setPersonaLinkPickerOpen(false);
    setLorebookDirty(false);
  }, [lorebook, lorebookId]);

  const setFormName = useCallback((value: string) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, name: value };
    setFormNameState(value);
  }, []);

  const setFormDescription = useCallback((value: string) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, description: value };
    setFormDescriptionState(value);
  }, []);

  const setFormCategory = useCallback((value: LorebookCategory) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, category: value };
    setFormCategoryState(value);
  }, []);

  const setFormEnabled = useCallback((value: boolean) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, enabled: value };
    setFormEnabledState(value);
  }, []);

  const setFormIsGlobal = useCallback((value: boolean) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, isGlobal: value };
    setFormIsGlobalState(value);
  }, []);

  const setFormExcludeFromVectorization = useCallback((value: boolean) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, excludeFromVectorization: value };
    setFormExcludeFromVectorizationState(value);
  }, []);

  const setFormScanDepth = useCallback((value: number) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, scanDepth: value };
    setFormScanDepthState(value);
  }, []);

  const setFormTokenBudget = useCallback((value: number) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, tokenBudget: value };
    setFormTokenBudgetState(value);
  }, []);

  const setFormRecursive = useCallback((value: boolean) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, recursive: value };
    setFormRecursiveState(value);
  }, []);

  const setFormMaxRecursionDepth = useCallback((value: number) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, maxRecursionDepth: value };
    setFormMaxRecursionDepthState(value);
  }, []);

  const setFormCharacterIds = useCallback((value: string[] | ((prev: string[]) => string[])) => {
    setFormCharacterIdsState((prev) => {
      const next = typeof value === "function" ? value(prev) : value;
      formSnapshotRef.current = { ...formSnapshotRef.current, characterIds: next };
      return next;
    });
  }, []);

  const setFormPersonaIds = useCallback((value: string[] | ((prev: string[]) => string[])) => {
    setFormPersonaIdsState((prev) => {
      const next = typeof value === "function" ? value(prev) : value;
      formSnapshotRef.current = { ...formSnapshotRef.current, personaIds: next };
      return next;
    });
  }, []);

  const setFormTags = useCallback((value: string[]) => {
    formSnapshotRef.current = { ...formSnapshotRef.current, tags: value };
    setFormTagsState(value);
  }, []);

  const markLorebookDirty = useCallback(() => {
    dirtyVersionRef.current += 1;
    setLorebookDirty(true);
  }, []);

  const handleSaveLorebook = useCallback(async (): Promise<boolean> => {
    if (!lorebookId) return false;
    const saveVersion = dirtyVersionRef.current;
    const saveSnapshot = formSnapshotRef.current;
    setSaving(true);
    try {
      const clampedScanDepth = Math.max(
        0,
        Math.round(Number.isFinite(saveSnapshot.scanDepth) ? saveSnapshot.scanDepth : 2),
      );
      const clampedTokenBudget = Math.max(
        0,
        Math.round(Number.isFinite(saveSnapshot.tokenBudget) ? saveSnapshot.tokenBudget : 2048),
      );
      const clampedMaxRecursion = Math.max(
        1,
        Math.min(10, Math.round(Number.isFinite(saveSnapshot.maxRecursionDepth) ? saveSnapshot.maxRecursionDepth : 3)),
      );

      await onUpdateLorebook({
        id: lorebookId,
        name: saveSnapshot.name.trim() || lorebook?.name || "Untitled Lorebook",
        description: saveSnapshot.description,
        category: saveSnapshot.category,
        enabled: saveSnapshot.enabled,
        isGlobal: saveSnapshot.isGlobal,
        excludeFromVectorization: saveSnapshot.excludeFromVectorization,
        scanDepth: clampedScanDepth,
        tokenBudget: clampedTokenBudget,
        recursiveScanning: saveSnapshot.recursive,
        maxRecursionDepth: clampedMaxRecursion,
        characterId: null,
        characterIds: saveSnapshot.isGlobal ? [] : dedupeIds(saveSnapshot.characterIds),
        personaId: null,
        personaIds: saveSnapshot.isGlobal ? [] : dedupeIds(saveSnapshot.personaIds),
        tags: saveSnapshot.tags,
      });

      if (dirtyVersionRef.current === saveVersion) {
        setLorebookDirty(false);
      }
      return true;
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't save lorebook. Try again." }));
      return false;
    } finally {
      setSaving(false);
    }
  }, [lorebook?.name, lorebookId, onUpdateLorebook]);

  return {
    formName,
    setFormName,
    formDescription,
    setFormDescription,
    formCategory,
    setFormCategory,
    formEnabled,
    setFormEnabled,
    formIsGlobal,
    setFormIsGlobal,
    formExcludeFromVectorization,
    setFormExcludeFromVectorization,
    formScanDepth,
    setFormScanDepth,
    formTokenBudget,
    setFormTokenBudget,
    formRecursive,
    setFormRecursive,
    formMaxRecursionDepth,
    setFormMaxRecursionDepth,
    formCharacterIds,
    setFormCharacterIds,
    formPersonaIds,
    setFormPersonaIds,
    formTags,
    setFormTags,
    newTag,
    setNewTag,
    characterLinkSearch,
    setCharacterLinkSearch,
    personaLinkSearch,
    setPersonaLinkSearch,
    characterLinkPickerOpen,
    setCharacterLinkPickerOpen,
    personaLinkPickerOpen,
    setPersonaLinkPickerOpen,
    lorebookDirty,
    setLorebookDirty,
    saving,
    markLorebookDirty,
    handleSaveLorebook,
  };
}
