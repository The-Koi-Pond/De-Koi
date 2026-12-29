export type ExtensionPackagePermission =
  | "ui:styles"
  | "ui:settings"
  | "ui:overlay"
  | "ui:messages"
  | "storage:plugin-memory"
  | "runtime:dom"
  | "prompt:read"
  | "generation:request";

export type ExtensionPackageUiSlot = "settings" | "overlay" | "messages" | "theme";

export interface InstalledExtension {
  id: string;
  storageNamespaceId?: string | null;
  name: string;
  description: string;
  css?: string | null;
  js?: string | null;
  enabled: boolean;
  installedAt: string;
  packageId?: string | null;
  packageVersion?: string | null;
  manifestVersion?: number | null;
  compatibility?: { deKoi?: string } | null;
  permissions?: ExtensionPackagePermission[] | null;
  uiContributions?: { slots?: ExtensionPackageUiSlot[] } | null;
  source?: "file" | "package" | "profile" | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExtensionDataRetention {
  id: string;
  storageNamespaceId: string;
  originalExtensionId: string;
  packageId?: string | null;
  packageVersion?: string | null;
  name?: string | null;
  rowCount: number;
  retainedAt: string;
  updatedAt: string;
}
