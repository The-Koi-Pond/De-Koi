import { boolish, readString } from "./runtime-records";

export type IllustratorAvatarReferenceMode = "inherit" | "enabled" | "disabled";

export function illustratorAvatarReferenceMode(
  settings: Record<string, unknown> | null | undefined,
): IllustratorAvatarReferenceMode {
  if (readString(settings?.useAvatarReferencesOverride).trim() === "disabled") {
    return "disabled";
  }
  if (boolish(settings?.useAvatarReferences, false)) {
    return "enabled";
  }
  if (settings?.useAvatarReferences != null) {
    return "disabled";
  }
  return "inherit";
}

export function illustratorAvatarReferencesEnabled(
  settings: Record<string, unknown> | null | undefined,
  chatMeta: Record<string, unknown> | null | undefined = null,
): boolean {
  const mode = illustratorAvatarReferenceMode(settings);
  if (mode === "enabled") return true;
  if (mode === "disabled") return false;
  return boolish(chatMeta?.illustrationUseAvatarReferences, false);
}

export function serializeIllustratorAvatarReferenceSettings(
  mode: IllustratorAvatarReferenceMode,
): Record<string, unknown> {
  if (mode === "enabled") {
    return { useAvatarReferences: true };
  }
  if (mode === "disabled") {
    return { useAvatarReferences: false, useAvatarReferencesOverride: "disabled" };
  }
  return {};
}
