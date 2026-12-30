import { useCallback, useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";
import { toast } from "sonner";

import { toUserMessage } from "../../../../shared/lib/error-message";
import { generateClientId } from "../../../../shared/lib/utils";
import { useRemoveAvatar, useUploadAvatar } from "./use-characters";

type AvatarUploadRecord = {
  token: string;
  characterId: string;
};

export function useCharacterEditorAvatar({
  characterId,
  currentAvatarCrop,
  dirtyRef,
  editRevisionRef,
  saving,
  setDirtyState,
  setExtensionValue,
}: {
  characterId: string | null;
  currentAvatarCrop: unknown;
  dirtyRef: RefObject<boolean>;
  editRevisionRef: RefObject<number>;
  saving: boolean;
  setDirtyState: (nextDirty: boolean) => void;
  setExtensionValue: (key: string, value: unknown) => void;
}) {
  const uploadAvatar = useUploadAvatar();
  const removeAvatar = useRemoveAvatar();

  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);

  const activeCharacterIdRef = useRef<string | null>(characterId);
  activeCharacterIdRef.current = characterId;
  const latestAvatarUploadRef = useRef<AvatarUploadRecord | null>(null);
  const avatarUploadInFlightRef = useRef(false);

  useEffect(() => {
    if (latestAvatarUploadRef.current && latestAvatarUploadRef.current.characterId !== characterId) {
      latestAvatarUploadRef.current = null;
      avatarUploadInFlightRef.current = false;
      setAvatarUploading(false);
    }
  }, [characterId]);

  const isAvatarUploadInFlight = useCallback(() => avatarUploadInFlightRef.current, []);

  const uploadAvatarDataUrl = useCallback(
    async (
      targetCharacterId: string,
      token: string,
      dataUrl: string,
      previousPreview: string | null,
      previousCrop: unknown,
      previousDirty: boolean,
      revisionAtStart: number,
    ) => {
      const isCurrent = () =>
        latestAvatarUploadRef.current?.token === token && activeCharacterIdRef.current === targetCharacterId;

      if (!isCurrent()) return;

      setAvatarPreview(dataUrl);
      const hadCrop = previousCrop !== undefined && previousCrop !== null;
      if (hadCrop) {
        setExtensionValue("avatarCrop", undefined);
      }

      try {
        await uploadAvatar.mutateAsync({ id: targetCharacterId, avatar: dataUrl });
      } catch (error) {
        if (!isCurrent()) return;
        toast.error(toUserMessage(error, { fallback: "Couldn't upload avatar. Try again." }));
        setAvatarPreview(previousPreview);
        if (editRevisionRef.current === revisionAtStart) {
          if (hadCrop) setExtensionValue("avatarCrop", previousCrop);
          setDirtyState(previousDirty);
        }
      } finally {
        if (isCurrent()) {
          avatarUploadInFlightRef.current = false;
          setAvatarUploading(false);
        }
      }
    },
    [editRevisionRef, setDirtyState, setExtensionValue, uploadAvatar],
  );

  const handleAvatarUpload = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || !characterId) return;
      if (saving || avatarUploadInFlightRef.current) {
        toast.error("Wait for the current save or avatar change to finish.");
        return;
      }

      const targetCharacterId = characterId;
      const token = generateClientId();
      const previousPreview = avatarPreview;
      const previousCrop = currentAvatarCrop;
      const previousDirty = dirtyRef.current;
      const revisionAtStart = editRevisionRef.current;

      latestAvatarUploadRef.current = { token, characterId: targetCharacterId };
      avatarUploadInFlightRef.current = true;
      setAvatarUploading(true);

      const isCurrent = () =>
        latestAvatarUploadRef.current?.token === token && activeCharacterIdRef.current === targetCharacterId;

      const reader = new FileReader();
      reader.onload = () => {
        if (!isCurrent()) return;
        const dataUrl = typeof reader.result === "string" ? reader.result : null;
        if (!dataUrl) {
          avatarUploadInFlightRef.current = false;
          setAvatarUploading(false);
          toast.error("Couldn't read that image. Pick a PNG, JPG, or WEBP file and try again.");
          return;
        }
        void uploadAvatarDataUrl(
          targetCharacterId,
          token,
          dataUrl,
          previousPreview,
          previousCrop,
          previousDirty,
          revisionAtStart,
        );
      };
      reader.onerror = () => {
        if (!isCurrent()) return;
        avatarUploadInFlightRef.current = false;
        setAvatarUploading(false);
        toast.error("Couldn't read that image. Pick a PNG, JPG, or WEBP file and try again.");
      };
      reader.readAsDataURL(file);
    },
    [avatarPreview, characterId, currentAvatarCrop, dirtyRef, editRevisionRef, saving, uploadAvatarDataUrl],
  );

  const handleGeneratedAvatar = useCallback(
    async (avatarDataUrl: string) => {
      if (!characterId) return;
      if (saving || avatarUploadInFlightRef.current) {
        toast.error("Wait for the current save or avatar change to finish.");
        return;
      }

      const targetCharacterId = characterId;
      const token = generateClientId();
      const previousPreview = avatarPreview;
      const previousCrop = currentAvatarCrop;
      const previousDirty = dirtyRef.current;
      const revisionAtStart = editRevisionRef.current;

      latestAvatarUploadRef.current = { token, characterId: targetCharacterId };
      avatarUploadInFlightRef.current = true;
      setAvatarUploading(true);

      await uploadAvatarDataUrl(
        targetCharacterId,
        token,
        avatarDataUrl,
        previousPreview,
        previousCrop,
        previousDirty,
        revisionAtStart,
      );
    },
    [avatarPreview, characterId, currentAvatarCrop, dirtyRef, editRevisionRef, saving, uploadAvatarDataUrl],
  );

  const handleRemoveAvatar = useCallback(async () => {
    if (!characterId) return;
    if (saving || avatarUploadInFlightRef.current) {
      toast.error("Wait for the current save or avatar change to finish.");
      return;
    }

    const targetCharacterId = characterId;
    const token = generateClientId();
    const previousPreview = avatarPreview;
    const previousCrop = currentAvatarCrop;
    const previousDirty = dirtyRef.current;
    const revisionAtStart = editRevisionRef.current;

    latestAvatarUploadRef.current = { token, characterId: targetCharacterId };
    avatarUploadInFlightRef.current = true;
    setAvatarUploading(true);

    const isCurrent = () =>
      latestAvatarUploadRef.current?.token === token && activeCharacterIdRef.current === targetCharacterId;

    setAvatarPreview(null);
    const hadCrop = previousCrop !== undefined && previousCrop !== null;
    if (hadCrop) {
      setExtensionValue("avatarCrop", undefined);
    }

    try {
      await removeAvatar.mutateAsync(targetCharacterId);
    } catch (error) {
      if (!isCurrent()) return;
      toast.error(toUserMessage(error, { fallback: "Couldn't remove avatar. Try again." }));
      setAvatarPreview(previousPreview);
      if (editRevisionRef.current === revisionAtStart) {
        if (hadCrop) setExtensionValue("avatarCrop", previousCrop);
        setDirtyState(previousDirty);
      }
    } finally {
      if (isCurrent()) {
        avatarUploadInFlightRef.current = false;
        setAvatarUploading(false);
      }
    }
  }, [
    avatarPreview,
    characterId,
    currentAvatarCrop,
    dirtyRef,
    editRevisionRef,
    removeAvatar,
    saving,
    setDirtyState,
    setExtensionValue,
  ]);

  return {
    avatarPreview,
    avatarUploading,
    handleAvatarUpload,
    handleGeneratedAvatar,
    handleRemoveAvatar,
    isAvatarUploadInFlight,
    setAvatarPreview,
  };
}
