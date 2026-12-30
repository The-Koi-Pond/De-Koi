export function stripAvatarPathsReplacer(key: string, value: unknown): unknown {
  return key === "avatarPath" ? undefined : value;
}
