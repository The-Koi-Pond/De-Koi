import type { APIConnection } from "../../../engine/contracts/types/connection";

export interface ConnectionRow extends Partial<APIConnection> {
  id: string;
  name: string;
  provider: APIConnection["provider"];
  apiKey?: string;
  hasApiKey?: boolean | null;
  synthetic?: boolean;
  capabilities?: Record<string, unknown> | null;
  providerMetadata?: Record<string, unknown> | null;
  capabilitiesStale?: boolean | null;
  default?: unknown;
  [key: string]: unknown;
}

export interface ConnectionTestResult {
  success: boolean;
  warning?: boolean;
  message?: string;
  error?: string;
  latencyMs: number;
  modelName?: string | null;
  code?: string;
  details?: unknown;
}
