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
  name: string;
  description?: string;
  css?: string | null;
  js?: string | null;
  enabled: boolean;
  installedAt: string;
  createdAt?: string;
  updatedAt?: string;
  packageId?: string | null;
  packageVersion?: string | null;
  manifestVersion?: number | null;
  compatibility?: {
    deKoi?: string;
  } | null;
  permissions?: ExtensionPackagePermission[];
  uiContributions?: {
    slots?: ExtensionPackageUiSlot[];
  } | null;
  source?: "package" | "file" | "inline" | string | null;
  storageNamespaceId?: string | null;
}

export interface ExtensionDataRetention {
  id: string;
  originalExtensionId: string;
  name?: string | null;
  packageId?: string | null;
  packageVersion?: string | null;
  storageNamespaceId?: string | null;
  rowCount: number;
  retainedAt: string;
}
