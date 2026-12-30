import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type {
  CharacterBehavioralInterpretation,
  CharacterData,
  CharacterMemoryPersistence,
} from "../../../../engine/contracts/types/character";
import { showConfirmDialog } from "../../../../shared/lib/app-dialogs";
import type { QuoteFormat } from "../../../../shared/lib/dialogue-quotes";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { useUIStore } from "../../../../shared/stores/ui.store";
import {
  isDefaultImageGenerationConnection,
  type ImageGenerationConnectionOption,
} from "../../../../shared/types/image-generation";
import { useConnections } from "../../connections/index";
import { getCardLengthToastActions } from "../../lib/card-token-recommendation";
import { useCharacterEditorAvatar } from "../hooks/use-character-editor-avatar";
import { useCharacterEditorImportPersona } from "../hooks/use-character-editor-import-persona";
import { useCharacter, useDeleteCharacter, useDuplicateCharacter, useUpdateCharacter } from "../hooks/use-characters";
import { useStartChatFromCharacter } from "../hooks/use-start-chat-from-character";
import { characterAvatarUrl } from "../lib/character-avatar-url";
import {
  formatCharacterEditorExtension,
  formatCharacterEditorField,
  normalizeCharacterEditorData,
} from "../lib/character-editor-model";
import { estimateCharacterCardTokens } from "../lib/character-token-count";
import {
  buildEnhancedOpeningSavePatch,
  type SaveEnhancedOpeningAlternateInput,
} from "../lib/enhanced-opening-generation";
import { CharacterEditorDialogs } from "./CharacterEditorDialogs";
import { CharacterEditorHeader } from "./CharacterEditorHeader";
import { CharacterEditorTabContent } from "./CharacterEditorTabContent";
import { CharacterEditorTabRail, type CharacterEditorTabId } from "./CharacterEditorTabRail";
import { CharacterEditorUnsavedWarning } from "./CharacterEditorUnsavedWarning";

const EMPTY_CONNECTIONS: ImageGenerationConnectionOption[] = [];

type CharacterRecord = {
  id: string;
  data?: unknown;
  comment?: string | null;
  avatarPath?: string | null;
  avatarFilePath?: string | null;
  avatarFilename?: string | null;
  memoryPersistence?: CharacterMemoryPersistence;
  behavioralInterpretation?: CharacterBehavioralInterpretation;
};

function formatCharacterDataForSave(data: CharacterData, quoteFormat: QuoteFormat): CharacterData {
  return {
    ...data,
    description: formatCharacterEditorField("description", data.description, quoteFormat),
    personality: formatCharacterEditorField("personality", data.personality, quoteFormat),
    scenario: formatCharacterEditorField("scenario", data.scenario, quoteFormat),
    first_mes: formatCharacterEditorField("first_mes", data.first_mes, quoteFormat),
    mes_example: formatCharacterEditorField("mes_example", data.mes_example, quoteFormat),
    creator_notes: formatCharacterEditorField("creator_notes", data.creator_notes, quoteFormat),
    system_prompt: formatCharacterEditorField("system_prompt", data.system_prompt, quoteFormat),
    post_history_instructions: formatCharacterEditorField(
      "post_history_instructions",
      data.post_history_instructions,
      quoteFormat,
    ),
    alternate_greetings: formatCharacterEditorField("alternate_greetings", data.alternate_greetings, quoteFormat),
    extensions: {
      ...data.extensions,
      backstory: formatCharacterEditorExtension("backstory", data.extensions.backstory, quoteFormat) as string,
      appearance: formatCharacterEditorExtension("appearance", data.extensions.appearance, quoteFormat) as string,
      depth_prompt: formatCharacterEditorExtension(
        "depth_prompt",
        data.extensions.depth_prompt,
        quoteFormat,
      ) as CharacterData["extensions"]["depth_prompt"],
    },
  };
}

function CharacterEditorSkeleton() {
  return (
    <div className="flex h-full flex-col bg-[var(--background)]">
      <div className="flex items-center gap-3 border-b border-[var(--border)] px-6 py-4">
        <div className="shimmer h-9 w-9 rounded-xl" />
        <div className="shimmer h-12 w-12 rounded-2xl" />
        <div className="flex-1 space-y-2">
          <div className="shimmer h-5 w-48 rounded-lg" />
          <div className="shimmer h-3 w-32 rounded-md" />
        </div>
      </div>
      <div className="flex flex-1 gap-6 p-6">
        <div className="hidden w-48 space-y-2 lg:block">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="shimmer h-9 rounded-xl" />
          ))}
        </div>
        <div className="flex-1 space-y-4">
          <div className="shimmer h-6 w-40 rounded-lg" />
          <div className="shimmer h-64 rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export function CharacterEditor() {
  const characterId = useUIStore((state) => state.characterDetailId);
  const characterDetailDestination = useUIStore((state) => state.characterDetailDestination);
  const clearCharacterDetailDestination = useUIStore((state) => state.clearCharacterDetailDestination);
  const closeDetail = useUIStore((state) => state.closeCharacterDetail);
  const quoteFormat = useUIStore((state) => state.quoteFormat);
  const setEditorDirty = useUIStore((state) => state.setEditorDirty);

  const { data: characterData, isLoading, isFetching } = useCharacter(characterId, { refreshDerivedOnMount: true });
  const { data: connectionsData } = useConnections();
  const updateCharacter = useUpdateCharacter();
  const deleteCharacter = useDeleteCharacter();
  const duplicateCharacter = useDuplicateCharacter();
  const { startChatFromCharacter, isStartingChat } = useStartChatFromCharacter();

  const [activeTab, setActiveTab] = useState<CharacterEditorTabId>(() =>
    characterDetailDestination === "memories" ? "memories" : "description",
  );
  const [formData, setFormData] = useState<CharacterData | null>(null);
  const [characterComment, setCharacterComment] = useState("");
  const [memoryPersistence, setMemoryPersistence] = useState<CharacterMemoryPersistence>("character");
  const [behavioralInterpretation, setBehavioralInterpretation] = useState<
    CharacterBehavioralInterpretation | undefined
  >(undefined);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [avatarGenOpen, setAvatarGenOpen] = useState(false);
  const [newTag, setNewTag] = useState("");

  const loadedCharacterIdRef = useRef<string | null>(null);
  const pendingTabRef = useRef<CharacterEditorTabId | null>(
    characterDetailDestination === "memories" ? "memories" : null,
  );
  const editRevisionRef = useRef(0);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const cardLengthWarningToastIdRef = useRef<string | null>(null);

  const setDirtyState = useCallback((nextDirty: boolean) => {
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
  }, []);

  const setExtensionValue = useCallback((key: string, value: unknown) => {
    setFormData((previous) => {
      if (!previous) return previous;
      const nextExtensions = { ...previous.extensions };
      if (value === undefined) {
        delete nextExtensions[key];
      } else {
        nextExtensions[key] = value;
      }
      return { ...previous, extensions: nextExtensions };
    });
  }, []);

  const {
    avatarPreview,
    avatarUploading,
    handleAvatarUpload,
    handleGeneratedAvatar,
    handleRemoveAvatar: performRemoveAvatar,
    isAvatarUploadInFlight,
    setAvatarPreview,
  } = useCharacterEditorAvatar({
    characterId,
    currentAvatarCrop: formData?.extensions.avatarCrop,
    dirtyRef,
    editRevisionRef,
    saving,
    setDirtyState,
    setExtensionValue,
  });

  const { handleImportAsPersona, isImportingPersona } = useCharacterEditorImportPersona({
    avatarPreview,
    formData,
  });

  const character = characterData as CharacterRecord | null | undefined;

  const imageConnections = useMemo(() => {
    const connections = (connectionsData as ImageGenerationConnectionOption[] | undefined) ?? EMPTY_CONNECTIONS;
    return connections
      .filter((connection) => connection.provider === "image_generation")
      .sort(
        (left, right) =>
          Number(isDefaultImageGenerationConnection(right)) - Number(isDefaultImageGenerationConnection(left)),
      );
  }, [connectionsData]);

  const imageGenerationAvailable = imageConnections.length > 0;

  useEffect(() => {
    if (characterDetailDestination === "memories") {
      if (loadedCharacterIdRef.current !== characterId) {
        pendingTabRef.current = "memories";
      }
      setActiveTab("memories");
      clearCharacterDetailDestination();
    }
  }, [characterDetailDestination, characterId, clearCharacterDetailDestination]);

  useEffect(() => {
    if (!characterId) {
      loadedCharacterIdRef.current = null;
      pendingTabRef.current = null;
      setFormData(null);
      setCharacterComment("");
      setMemoryPersistence("character");
      setBehavioralInterpretation(undefined);
      setAvatarPreview(null);
      setDirtyState(false);
      setConfirmClose(false);
      setNewTag("");
      return;
    }

    if (!character || character.id !== characterId) return;

    const isSwitchingCharacter = loadedCharacterIdRef.current !== character.id;
    if (isSwitchingCharacter) {
      loadedCharacterIdRef.current = character.id;
      editRevisionRef.current += 1;
      setFormData(normalizeCharacterEditorData(character.data));
      setCharacterComment(typeof character.comment === "string" ? character.comment : "");
      setMemoryPersistence(character.memoryPersistence === "chat" ? "chat" : "character");
      setBehavioralInterpretation(character.behavioralInterpretation);
      setAvatarPreview(characterAvatarUrl(character));
      setDirtyState(false);
      setConfirmClose(false);
      setNewTag("");
      const nextTab = pendingTabRef.current ?? (characterDetailDestination === "memories" ? "memories" : "description");
      pendingTabRef.current = null;
      setActiveTab(nextTab);
      return;
    }

    if (!dirtyRef.current) {
      setFormData(normalizeCharacterEditorData(character.data));
      setCharacterComment(typeof character.comment === "string" ? character.comment : "");
      setMemoryPersistence(character.memoryPersistence === "chat" ? "chat" : "character");
      setBehavioralInterpretation(character.behavioralInterpretation);
      if (!isAvatarUploadInFlight()) {
        setAvatarPreview(characterAvatarUrl(character));
      }
    }
  }, [character, characterDetailDestination, characterId, isAvatarUploadInFlight, setAvatarPreview, setDirtyState]);

  useEffect(() => {
    setEditorDirty(dirty);
  }, [dirty, setEditorDirty]);

  useEffect(() => {
    return () => {
      setEditorDirty(false);
    };
  }, [setEditorDirty]);

  const tokenEstimate = useMemo(() => (formData ? estimateCharacterCardTokens(formData) : null), [formData]);

  useEffect(() => {
    const actions = getCardLengthToastActions({
      cardKind: "character",
      cardId: characterId,
      tokenEstimate,
      previousToastId: cardLengthWarningToastIdRef.current,
    });

    for (const action of actions) {
      if (action.action === "dismiss") {
        toast.dismiss(action.toastId);
        if (cardLengthWarningToastIdRef.current === action.toastId) {
          cardLengthWarningToastIdRef.current = null;
        }
      } else {
        toast.warning(action.title, {
          id: action.toastId,
          description: action.description,
          duration: action.duration,
          closeButton: action.closeButton,
        });
        cardLengthWarningToastIdRef.current = action.toastId;
      }
    }
  }, [characterId, tokenEstimate]);

  useEffect(() => {
    return () => {
      if (cardLengthWarningToastIdRef.current) {
        toast.dismiss(cardLengthWarningToastIdRef.current);
        cardLengthWarningToastIdRef.current = null;
      }
    };
  }, []);

  const updateField = useCallback(
    <K extends keyof CharacterData>(key: K, value: CharacterData[K]) => {
      editRevisionRef.current += 1;
      setFormData((previous) => (previous ? { ...previous, [key]: value } : previous));
      setDirtyState(true);
    },
    [setDirtyState],
  );

  const updateExtension = useCallback(
    (key: string, value: unknown) => {
      editRevisionRef.current += 1;
      setFormData((previous) =>
        previous
          ? {
              ...previous,
              extensions: {
                ...previous.extensions,
                [key]: value,
              },
            }
          : previous,
      );
      setDirtyState(true);
    },
    [setDirtyState],
  );

  const handleCommentChange = useCallback(
    (value: string) => {
      editRevisionRef.current += 1;
      setCharacterComment(value);
      setDirtyState(true);
    },
    [setDirtyState],
  );

  const handleMemoryPersistenceChange = useCallback(
    (value: CharacterMemoryPersistence) => {
      editRevisionRef.current += 1;
      setMemoryPersistence(value);
      setDirtyState(true);
    },
    [setDirtyState],
  );

  const handleToggleFavorite = useCallback(() => {
    if (!formData) return;
    updateExtension("fav", formData.extensions.fav !== true);
  }, [formData, updateExtension]);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!characterId || !formData || saving) return false;
    if (isAvatarUploadInFlight()) {
      toast.error("Wait for the avatar change to finish before saving.");
      return false;
    }

    const saveRevision = editRevisionRef.current;
    const formattedData = formatCharacterDataForSave(formData, quoteFormat);
    setSaving(true);
    try {
      await updateCharacter.mutateAsync({
        id: characterId,
        data: formattedData as unknown as Record<string, unknown>,
        comment: characterComment,
        memoryPersistence,
        ...(behavioralInterpretation ? { behavioralInterpretation } : {}),
      });
      if (editRevisionRef.current === saveRevision) {
        setFormData(formattedData);
        setDirtyState(false);
      }
      return true;
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't save character. Try again." }));
      return false;
    } finally {
      setSaving(false);
    }
  }, [
    behavioralInterpretation,
    characterComment,
    characterId,
    formData,
    isAvatarUploadInFlight,
    memoryPersistence,
    quoteFormat,
    saving,
    setDirtyState,
    updateCharacter,
  ]);

  const handleSaveEnhancedOpeningAlternate = useCallback(
    async (input: SaveEnhancedOpeningAlternateInput) => {
      if (!characterId || !formData) {
        throw new Error("Character is not loaded.");
      }
      if (isAvatarUploadInFlight()) {
        throw new Error("Wait for the avatar change to finish before saving.");
      }

      const { nextGreetings, patch } = buildEnhancedOpeningSavePatch({
        data: formData,
        comment: characterComment,
        candidate: input.candidate,
        expectedSourceFingerprint: input.sourceFingerprint,
        agencyGuidance: input.agencyGuidance,
        targetLength: input.targetLength,
      });

      await updateCharacter.mutateAsync({
        id: characterId,
        data: patch.data,
      });

      setFormData((previous) => (previous ? { ...previous, alternate_greetings: nextGreetings } : previous));
      toast.success("Saved alternate opening.");
    },
    [characterComment, characterId, formData, isAvatarUploadInFlight, updateCharacter],
  );

  const handleBehavioralInterpretationChange = useCallback(
    (nextProfile: CharacterBehavioralInterpretation) => {
      if (dirtyRef.current) {
        editRevisionRef.current += 1;
        setBehavioralInterpretation(nextProfile);
        setDirtyState(true);
        return;
      }

      const previousProfile = behavioralInterpretation;
      setBehavioralInterpretation(nextProfile);
      if (!characterId) return;

      void updateCharacter
        .mutateAsync({
          id: characterId,
          behavioralInterpretation: nextProfile,
          skipVersionSnapshot: true,
        })
        .catch((error) => {
          setBehavioralInterpretation(previousProfile);
          toast.error(toUserMessage(error, { fallback: "Couldn't update behavior profile. Try again." }));
        });
    },
    [behavioralInterpretation, characterId, setDirtyState, updateCharacter],
  );

  const handleRemoveAvatar = useCallback(async () => {
    const confirmed = await showConfirmDialog({
      title: "Remove Avatar",
      message: "Remove this character's avatar?",
      confirmLabel: "Remove",
      tone: "destructive",
    });
    if (!confirmed) return;
    await performRemoveAvatar();
  }, [performRemoveAvatar]);

  const handleDelete = useCallback(async () => {
    if (!characterId) return;
    const confirmed = await showConfirmDialog({
      title: "Delete Character",
      message: `Delete "${formData?.name || "this character"}"? This cannot be undone.`,
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      await deleteCharacter.mutateAsync(characterId);
      setDirtyState(false);
      setConfirmClose(false);
      closeDetail();
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete character. Try again." }));
    }
  }, [characterId, closeDetail, deleteCharacter, formData?.name, setDirtyState]);

  const handleDuplicate = useCallback(async () => {
    if (!characterId) return;
    try {
      await duplicateCharacter.mutateAsync(characterId);
      toast.success(`Duplicated "${formData?.name || "character"}".`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't duplicate character. Try again." }));
    }
  }, [characterId, duplicateCharacter, formData?.name]);

  const handleStartChat = useCallback(async () => {
    if (!characterId || !formData) return;
    if (isAvatarUploadInFlight()) {
      toast.error("Wait for the avatar change to finish before starting a chat.");
      return;
    }
    if (dirtyRef.current) {
      const saved = await handleSave();
      if (!saved) return;
    }
    startChatFromCharacter({
      characterId,
      characterName: formData.name || "Character",
      mode: "roleplay",
      firstMessage: formData.first_mes,
      alternateGreetings: formData.alternate_greetings,
    });
  }, [characterId, formData, handleSave, isAvatarUploadInFlight, startChatFromCharacter]);

  const handleClose = useCallback(() => {
    if (isAvatarUploadInFlight()) {
      toast.error("Wait for the avatar change to finish before closing.");
      return;
    }
    if (dirtyRef.current) {
      setConfirmClose(true);
      return;
    }
    closeDetail();
  }, [closeDetail, isAvatarUploadInFlight]);

  const handleDiscardAndClose = useCallback(() => {
    if (isAvatarUploadInFlight()) return;
    setDirtyState(false);
    setConfirmClose(false);
    closeDetail();
  }, [closeDetail, isAvatarUploadInFlight, setDirtyState]);

  const handleSaveAndClose = useCallback(async () => {
    const saved = await handleSave();
    if (saved) {
      setConfirmClose(false);
      closeDetail();
    }
  }, [closeDetail, handleSave]);

  if (isLoading || !formData) {
    return <CharacterEditorSkeleton />;
  }

  return (
    <div className="@container flex h-full flex-col overflow-hidden bg-[var(--background)]">
      <CharacterEditorHeader
        characterId={characterId}
        formData={formData}
        characterComment={characterComment}
        avatarPreview={avatarPreview}
        avatarUploading={avatarUploading}
        dirty={dirty}
        imageGenerationAvailable={imageGenerationAvailable}
        isImportingPersona={isImportingPersona}
        isStartingChat={isStartingChat}
        refreshingDerivedArtifact={isFetching && !isLoading}
        saving={saving}
        onAvatarUpload={handleAvatarUpload}
        onBack={handleClose}
        onCommentChange={handleCommentChange}
        onDelete={() => void handleDelete()}
        onDuplicate={() => void handleDuplicate()}
        onExport={() => setExportDialogOpen(true)}
        onGenerateAvatar={() => setAvatarGenOpen(true)}
        onImportAsPersona={() => void handleImportAsPersona()}
        onNameChange={(value) => updateField("name", value)}
        onRemoveAvatar={() => void handleRemoveAvatar()}
        onSave={() => void handleSave()}
        onStartChat={() => void handleStartChat()}
        onToggleFavorite={handleToggleFavorite}
      />

      {confirmClose && (
        <CharacterEditorUnsavedWarning
          avatarUploading={avatarUploading}
          saving={saving}
          onDiscard={handleDiscardAndClose}
          onKeepEditing={() => setConfirmClose(false)}
          onSaveAndClose={() => void handleSaveAndClose()}
        />
      )}

      <div className="flex min-h-0 flex-1 @max-xl:flex-col">
        <CharacterEditorTabRail activeTab={activeTab} onTabChange={setActiveTab} />

        <CharacterEditorTabContent
          activeTab={activeTab}
          characterId={characterId}
          formData={formData}
          characterComment={characterComment}
          avatarPreview={avatarPreview}
          newTag={newTag}
          setNewTag={setNewTag}
          imageConnections={imageConnections}
          memoryPersistence={memoryPersistence}
          onMemoryPersistenceChange={handleMemoryPersistenceChange}
          behavioralInterpretation={behavioralInterpretation}
          onBehavioralInterpretationChange={handleBehavioralInterpretationChange}
          updateField={updateField}
          updateExtension={updateExtension}
          onSaveEnhancedOpeningAlternate={handleSaveEnhancedOpeningAlternate}
        />
      </div>

      <CharacterEditorDialogs
        characterId={characterId}
        characterName={formData.name}
        defaultAppearance={formData.extensions.appearance || formData.description || formData.personality}
        avatarPreview={avatarPreview}
        imageConnections={imageConnections}
        exportDialogOpen={exportDialogOpen}
        onCloseExportDialog={() => setExportDialogOpen(false)}
        avatarGenOpen={avatarGenOpen}
        onCloseAvatarGen={() => setAvatarGenOpen(false)}
        onUseGeneratedAvatar={handleGeneratedAvatar}
      />
    </div>
  );
}
