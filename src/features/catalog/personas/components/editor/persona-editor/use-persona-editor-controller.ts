import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { exportApi } from "../../../../../../shared/api/export-api";
import type { ExportFormatChoice } from "../../../../../../shared/components/ui/ExportFormatDialog";
import { showConfirmDialog } from "../../../../../../shared/lib/app-dialogs";
import { toUserMessage } from "../../../../../../shared/lib/error-message";
import { generateClientId } from "../../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../../shared/stores/ui.store";
import {
  isDefaultImageGenerationConnection,
  type ImageGenerationConnectionOption,
} from "../../../../../../shared/types/image-generation";
import { toastExportError, triggerDownloadWithToast } from "../../../../../shared/lib/export-feedback";
import { useConnections } from "../../../../connections/index";
import { getCardLengthToastActions } from "../../../../lib/card-token-recommendation";
import { useDeletePersona, usePersona, useUpdatePersona, useUploadPersonaAvatar } from "../../../hooks/use-personas";
import {
  buildPersonaFormData,
  buildPersonaSavePayload,
  type PersonaFormData,
  type PersonaRow,
} from "../../../lib/persona-editor-model";
import { estimatePersonaCardTokens } from "../../../lib/persona-token-count";

const EMPTY_CONNECTIONS: ImageGenerationConnectionOption[] = [];

type PendingAvatarUpload = {
  token: string;
  personaId: string;
};

function extractFileExtension(filename: string): string {
  const parts = filename.split(".");
  if (parts.length < 2) return "png";
  const ext = parts[parts.length - 1]?.toLowerCase().replace(/[^a-z0-9]/g, "");
  return ext || "png";
}

export function usePersonaEditorController() {
  const personaId = useUIStore((state) => state.personaDetailId);
  const closeDetail = useUIStore((state) => state.closePersonaDetail);
  const quoteFormat = useUIStore((state) => state.quoteFormat);
  const setEditorDirty = useUIStore((state) => state.setEditorDirty);

  const { data: personaData, isLoading } = usePersona(personaId);
  const { data: connectionsData } = useConnections();
  const updatePersona = useUpdatePersona();
  const uploadAvatar = useUploadPersonaAvatar();
  const deletePersona = useDeletePersona();

  const [formData, setFormData] = useState<PersonaFormData | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [avatarGenOpen, setAvatarGenOpen] = useState(false);

  const loadedPersonaIdRef = useRef<string | null>(null);
  const editRevisionRef = useRef(0);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const latestAvatarUploadRef = useRef<PendingAvatarUpload | null>(null);
  const cardLengthWarningToastIdRef = useRef<string | null>(null);

  const persona = personaData as PersonaRow | null | undefined;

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
    if (!personaId) {
      loadedPersonaIdRef.current = null;
      latestAvatarUploadRef.current = null;
      setFormData(null);
      setAvatarPreview(null);
      setDirty(false);
      setConfirmClose(false);
      return;
    }

    if (!persona || persona.id !== personaId) return;

    const isSwitchingPersona = loadedPersonaIdRef.current !== persona.id;
    if (isSwitchingPersona) {
      loadedPersonaIdRef.current = persona.id;
      latestAvatarUploadRef.current = null;
      editRevisionRef.current += 1;
      setFormData(buildPersonaFormData(persona));
      setAvatarPreview(persona.avatarPath ?? null);
      setDirty(false);
      setConfirmClose(false);
      return;
    }

    if (!dirtyRef.current) {
      setFormData(buildPersonaFormData(persona));
      setAvatarPreview(persona.avatarPath ?? null);
    }
  }, [persona, personaId]);

  useEffect(() => {
    setEditorDirty(dirty);
  }, [dirty, setEditorDirty]);

  useEffect(() => {
    return () => {
      setEditorDirty(false);
    };
  }, [setEditorDirty]);

  const tokenEstimate = useMemo(() => (formData ? estimatePersonaCardTokens(formData) : null), [formData]);

  useEffect(() => {
    const actions = getCardLengthToastActions({
      cardKind: "persona",
      cardId: personaId,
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
  }, [personaId, tokenEstimate]);

  useEffect(() => {
    return () => {
      if (cardLengthWarningToastIdRef.current) {
        toast.dismiss(cardLengthWarningToastIdRef.current);
        cardLengthWarningToastIdRef.current = null;
      }
    };
  }, []);

  const updateField = useCallback(<K extends keyof PersonaFormData>(key: K, value: PersonaFormData[K]) => {
    editRevisionRef.current += 1;
    setFormData((previous) => (previous ? { ...previous, [key]: value } : previous));
    setDirty(true);
  }, []);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!personaId || !formData || saving) return false;
    const saveRevision = editRevisionRef.current;
    setSaving(true);
    try {
      await updatePersona.mutateAsync({
        id: personaId,
        ...buildPersonaSavePayload(formData, quoteFormat),
      });
      if (editRevisionRef.current === saveRevision) {
        setDirty(false);
      }
      return true;
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't save persona. Try again." }));
      return false;
    } finally {
      setSaving(false);
    }
  }, [formData, personaId, quoteFormat, saving, updatePersona]);

  const handleAvatarUpload = useCallback(
    (file: File) => {
      if (!personaId) return;
      const uploadPersonaId = personaId;
      const uploadToken = generateClientId();
      latestAvatarUploadRef.current = { token: uploadToken, personaId: uploadPersonaId };

      const fallbackAvatarPath = avatarPreview;
      const fallbackAvatarCrop = formData?.avatarCrop ?? null;
      const fallbackDirty = dirtyRef.current;
      const editRevisionAtStart = editRevisionRef.current;
      const extension = extractFileExtension(file.name);

      const isCurrentUpload = () =>
        latestAvatarUploadRef.current?.token === uploadToken && loadedPersonaIdRef.current === uploadPersonaId;

      const reader = new FileReader();
      reader.onload = async () => {
        if (!isCurrentUpload()) return;
        const dataUrl = typeof reader.result === "string" ? reader.result : null;
        if (!dataUrl) return;

        setAvatarPreview(dataUrl);
        if (fallbackAvatarCrop !== null) {
          setFormData((previous) => (previous ? { ...previous, avatarCrop: null } : previous));
        }

        try {
          await uploadAvatar.mutateAsync({
            id: uploadPersonaId,
            avatar: dataUrl,
            filename: `persona-${uploadPersonaId}-${Date.now()}.${extension}`,
          });
        } catch (error) {
          if (!isCurrentUpload()) return;
          toast.error(toUserMessage(error, { fallback: "Couldn't upload avatar. Try again." }));
          setAvatarPreview(fallbackAvatarPath);
          if (editRevisionRef.current === editRevisionAtStart) {
            setFormData((previous) => (previous ? { ...previous, avatarCrop: fallbackAvatarCrop } : previous));
            setDirty(fallbackDirty);
          }
        }
      };

      reader.onerror = () => {
        if (!isCurrentUpload()) return;
        toast.error("Couldn't read that image. Pick a PNG, JPG or WEBP file and try again.");
      };

      reader.readAsDataURL(file);
    },
    [avatarPreview, formData?.avatarCrop, personaId, uploadAvatar],
  );

  const handleGeneratedAvatar = useCallback(
    async (avatarDataUrl: string) => {
      if (!personaId) return;
      const uploadPersonaId = personaId;
      const uploadToken = generateClientId();
      latestAvatarUploadRef.current = { token: uploadToken, personaId: uploadPersonaId };

      const fallbackAvatarPath = avatarPreview;
      const fallbackAvatarCrop = formData?.avatarCrop ?? null;
      const fallbackDirty = dirtyRef.current;
      const editRevisionAtStart = editRevisionRef.current;

      const isCurrentUpload = () =>
        latestAvatarUploadRef.current?.token === uploadToken && loadedPersonaIdRef.current === uploadPersonaId;

      setAvatarPreview(avatarDataUrl);
      if (fallbackAvatarCrop !== null) {
        setFormData((previous) => (previous ? { ...previous, avatarCrop: null } : previous));
      }

      try {
        await uploadAvatar.mutateAsync({
          id: uploadPersonaId,
          avatar: avatarDataUrl,
          filename: `persona-${uploadPersonaId}-${Date.now()}.png`,
        });
        if (isCurrentUpload()) {
          toast.success("Persona avatar generated.");
        }
      } catch (error) {
        if (isCurrentUpload()) {
          setAvatarPreview(fallbackAvatarPath);
          if (editRevisionRef.current === editRevisionAtStart) {
            setFormData((previous) => (previous ? { ...previous, avatarCrop: fallbackAvatarCrop } : previous));
            setDirty(fallbackDirty);
          }
        }
        throw error;
      }
    },
    [avatarPreview, formData?.avatarCrop, personaId, uploadAvatar],
  );

  const handleExport = useCallback(
    async (format: ExportFormatChoice) => {
      setExportDialogOpen(false);
      if (!personaId) return;
      try {
        const payload = await exportApi.persona(personaId, format);
        triggerDownloadWithToast(payload, "Persona exported.");
      } catch (error) {
        toastExportError(error, "Couldn't export persona. Try again.");
      }
    },
    [personaId],
  );

  const handleDelete = useCallback(async () => {
    if (!personaId) return;
    const confirmed = await showConfirmDialog({
      title: "Delete Persona",
      message: "Are you sure you want to delete this persona?",
      confirmLabel: "Delete",
      tone: "destructive",
    });
    if (!confirmed) return;

    try {
      await deletePersona.mutateAsync(personaId);
      setDirty(false);
      setConfirmClose(false);
      closeDetail();
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't delete persona. Try again." }));
    }
  }, [closeDetail, deletePersona, personaId]);

  const handleClose = useCallback(() => {
    if (dirtyRef.current) {
      setConfirmClose(true);
      return;
    }
    closeDetail();
  }, [closeDetail]);

  const handleDiscardAndClose = useCallback(() => {
    setDirty(false);
    setConfirmClose(false);
    closeDetail();
  }, [closeDetail]);

  const handleSaveAndClose = useCallback(async () => {
    const saved = await handleSave();
    if (saved) {
      setConfirmClose(false);
      closeDetail();
    }
  }, [closeDetail, handleSave]);

  return {
    personaId,
    isLoading,
    formData,
    avatarPreview,
    dirty,
    saving,
    confirmClose,
    setConfirmClose,
    exportDialogOpen,
    setExportDialogOpen,
    avatarGenOpen,
    setAvatarGenOpen,
    imageConnections,
    imageGenerationAvailable,
    updateField,
    handleSave,
    handleAvatarUpload,
    handleGeneratedAvatar,
    handleExport,
    handleDelete,
    handleClose,
    handleDiscardAndClose,
    handleSaveAndClose,
  };
}
