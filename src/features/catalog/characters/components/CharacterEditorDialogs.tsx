import { useEffect, useState } from "react";

import { exportApi } from "../../../../shared/api/export-api";
import { AvatarGenerationModal } from "../../../../shared/components/ui/AvatarGenerationModal";
import { ExportFormatDialog, type ExportFormatChoice } from "../../../../shared/components/ui/ExportFormatDialog";
import type { ImageGenerationConnectionOption } from "../../../../shared/types/image-generation";
import { toastExportError, triggerDownloadWithToast } from "../../../shared/lib/export-feedback";

interface CharacterEditorDialogsProps {
  characterId: string | null;
  characterName: string;
  defaultAppearance?: string;
  avatarPreview: string | null;
  imageConnections: ImageGenerationConnectionOption[];
  exportDialogOpen: boolean;
  onCloseExportDialog: () => void;
  avatarGenOpen: boolean;
  onCloseAvatarGen: () => void;
  onUseGeneratedAvatar: (avatarDataUrl: string) => Promise<void> | void;
}

export function CharacterEditorDialogs({
  characterId,
  characterName,
  defaultAppearance,
  avatarPreview,
  imageConnections,
  exportDialogOpen,
  onCloseExportDialog,
  avatarGenOpen,
  onCloseAvatarGen,
  onUseGeneratedAvatar,
}: CharacterEditorDialogsProps) {
  const [includeMemories, setIncludeMemories] = useState(false);

  useEffect(() => {
    setIncludeMemories(false);
  }, [exportDialogOpen]);

  const handleExport = async (format: ExportFormatChoice) => {
    const exportMemories = includeMemories;
    setIncludeMemories(false);
    onCloseExportDialog();
    if (!characterId) return;

    try {
      const payload =
        format === "compatible-png"
          ? await exportApi.characterPng(characterId)
          : await exportApi.character(
              characterId,
              format,
              format === "native" ? { includeMemories: exportMemories } : undefined,
            );
      triggerDownloadWithToast(payload, "Character exported.");
    } catch (error) {
      toastExportError(error, "Couldn't export character. Try again.");
    }
  };

  return (
    <>
      <ExportFormatDialog
        open={exportDialogOpen}
        title="Export Character"
        description="Native keeps De-Koi metadata. The other formats work in SillyTavern, Chub, RisuAI, and similar apps."
        compatibleDescription="Exports a direct Chara Card V2 JSON file without the native wrapper."
        showPngOption
        showCardV3Options
        onClose={() => {
          setIncludeMemories(false);
          onCloseExportDialog();
        }}
        option={{
          checked: includeMemories,
          label: "Include character memories",
          description:
            "Only De-Koi Native exports can include memories. Source chat and message IDs are never exported.",
          onCheckedChange: setIncludeMemories,
        }}
        onSelect={(format) => void handleExport(format)}
      />

      <AvatarGenerationModal
        open={avatarGenOpen}
        title="Generate Character Avatar"
        entityName={characterName}
        defaultAppearance={defaultAppearance}
        defaultAvatarUrl={avatarPreview}
        imageConnections={imageConnections}
        onClose={onCloseAvatarGen}
        onUseAvatar={onUseGeneratedAvatar}
      />
    </>
  );
}
