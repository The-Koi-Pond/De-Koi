import { useCallback, useState } from "react";
import { toast } from "sonner";

import type { CharacterData, RPGStatsConfig } from "../../../../engine/contracts/types/character";
import { toUserMessage } from "../../../../shared/lib/error-message";
import { urlToDataUrl } from "../../../../shared/lib/url-blob";
import { useCreatePersona, useUploadPersonaAvatar } from "../../personas/index";

const DEFAULT_PERSONA_STAT_BARS = [
  { name: "Satiety", value: 100, max: 100, color: "#f59e0b" },
  { name: "Energy", value: 100, max: 100, color: "#22c55e" },
  { name: "Hygiene", value: 100, max: 100, color: "#3b82f6" },
  { name: "Mood", value: 100, max: 100, color: "#ec4899" },
] as const;

function buildPersonaStatsFromRpgStats(rpgStats: RPGStatsConfig | undefined) {
  if (!rpgStats) return undefined;
  return {
    enabled: false,
    bars: DEFAULT_PERSONA_STAT_BARS.map((bar) => ({ ...bar })),
    rpgStats: {
      enabled: Boolean(rpgStats.enabled),
      attributes: Array.isArray(rpgStats.attributes)
        ? rpgStats.attributes.map((attribute) => ({ name: attribute.name, value: attribute.value }))
        : [],
      hp: {
        value: rpgStats.hp?.value ?? 100,
        max: rpgStats.hp?.max ?? 100,
      },
    },
  };
}

export function useCharacterEditorImportPersona({
  avatarPreview,
  formData,
}: {
  avatarPreview: string | null;
  formData: CharacterData | null;
}) {
  const createPersona = useCreatePersona();
  const uploadPersonaAvatar = useUploadPersonaAvatar();
  const [importing, setImporting] = useState(false);

  const handleImportAsPersona = useCallback(async () => {
    if (importing) return;
    const trimmedName = formData?.name.trim() ?? "";
    if (!formData || !trimmedName) {
      toast.error("Give this character a name before importing as a persona.");
      return;
    }

    setImporting(true);
    try {
      const personaStats = buildPersonaStatsFromRpgStats(formData.extensions.rpgStats);
      const created = await createPersona.mutateAsync({
        name: trimmedName,
        description: formData.description,
        personality: formData.personality,
        scenario: formData.scenario,
        backstory: formData.extensions.backstory,
        appearance: formData.extensions.appearance,
        nameColor: formData.extensions.nameColor,
        dialogueColor: formData.extensions.dialogueColor,
        boxColor: formData.extensions.boxColor,
        tags: formData.tags,
        avatarCrop: formData.extensions.avatarCrop,
        ...(personaStats ? { personaStats } : {}),
      });

      const personaId = (created as { id?: string } | null | undefined)?.id;
      if (personaId && avatarPreview) {
        try {
          const avatarDataUrl = await urlToDataUrl(avatarPreview, "Failed to read the character avatar.");
          await uploadPersonaAvatar.mutateAsync({ id: personaId, avatar: avatarDataUrl });
        } catch {
          toast.error(`Imported "${trimmedName}" as a persona, but couldn't copy the avatar.`);
          return;
        }
      }

      toast.success(`Imported "${trimmedName}" as a persona.`);
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't import character as a persona. Try again." }));
    } finally {
      setImporting(false);
    }
  }, [avatarPreview, createPersona, formData, importing, uploadPersonaAvatar]);

  return {
    handleImportAsPersona,
    isImportingPersona: importing || createPersona.isPending || uploadPersonaAvatar.isPending,
  };
}
