import { isRecord } from "../../engine/shared/value-readers";
import { ApiError } from "./api-errors";
import { invokeTauri } from "./tauri-client";

export interface ExpungeSuccessReceipt {
  success: true;
  requestedScopes: string[];
  completedScopes: string[];
  remainingScopes: [];
  clearedCollections: string[];
}

export interface ExpungeFailureReceipt {
  success: false;
  requestedScopes: string[];
  completedScopes: string[];
  remainingScopes: string[];
  failedScope: string | null;
  clearedCollections: string[];
  cause?: {
    code?: string;
    message?: string;
  };
}

export class ExpungeError extends ApiError {
  public readonly receipt: ExpungeFailureReceipt;

  constructor(message: string, status: number, receipt: ExpungeFailureReceipt) {
    super(message, status, receipt);
    this.name = "ExpungeError";
    this.receipt = receipt;
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function dedupeScopes(scopes: readonly string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const scope of scopes) {
    if (seen.has(scope)) continue;
    seen.add(scope);
    deduped.push(scope);
  }
  return deduped;
}

function parseFailureCause(value: unknown): { code?: string; message?: string } | undefined {
  if (!isRecord(value)) return undefined;
  const code = typeof value.code === "string" ? value.code : undefined;
  const message = typeof value.message === "string" ? value.message : undefined;
  if (code === undefined && message === undefined) return undefined;
  return {
    ...(code !== undefined ? { code } : {}),
    ...(message !== undefined ? { message } : {}),
  };
}

function parseFailureReceipt(value: unknown): ExpungeFailureReceipt | null {
  if (!isRecord(value) || value.success !== false) return null;
  if (
    !isStringArray(value.requestedScopes) ||
    !isStringArray(value.completedScopes) ||
    !isStringArray(value.remainingScopes) ||
    !isStringArray(value.clearedCollections)
  ) {
    return null;
  }
  if (value.failedScope !== null && typeof value.failedScope !== "string") {
    return null;
  }
  const cause = parseFailureCause(value.cause);
  return {
    success: false,
    requestedScopes: [...value.requestedScopes],
    completedScopes: [...value.completedScopes],
    remainingScopes: [...value.remainingScopes],
    failedScope: value.failedScope,
    clearedCollections: [...value.clearedCollections],
    ...(cause ? { cause } : {}),
  };
}

export function getExpungeFailureReceipt(error: unknown): ExpungeFailureReceipt | null {
  if (error instanceof ExpungeError) {
    return error.receipt;
  }
  if (error instanceof ApiError) {
    const direct = parseFailureReceipt(error.details);
    if (direct) return direct;
    if (isRecord(error.details)) {
      const nested = parseFailureReceipt(error.details.details);
      if (nested) return nested;
    }
  }
  return null;
}

function conservativeFailureReceipt(
  requestedScopes: readonly string[],
  cause?: { code?: string; message?: string },
): ExpungeFailureReceipt {
  return {
    success: false,
    requestedScopes: [...requestedScopes],
    completedScopes: [],
    remainingScopes: [...requestedScopes],
    failedScope: null,
    clearedCollections: [],
    ...(cause ? { cause } : {}),
  };
}

function normalizeSuccessReceipt(value: unknown, requestedScopes: readonly string[]): ExpungeSuccessReceipt | null {
  if (!isRecord(value) || value.success !== true) return null;

  const hasModernFields = "requestedScopes" in value || "completedScopes" in value || "remainingScopes" in value;

  if (!hasModernFields) {
    if ("clearedCollections" in value && value.clearedCollections !== undefined) {
      if (!isStringArray(value.clearedCollections)) return null;
      return {
        success: true,
        requestedScopes: [...requestedScopes],
        completedScopes: [...requestedScopes],
        remainingScopes: [],
        clearedCollections: [...value.clearedCollections],
      };
    }
    return {
      success: true,
      requestedScopes: [...requestedScopes],
      completedScopes: [...requestedScopes],
      remainingScopes: [],
      clearedCollections: [],
    };
  }

  if (
    !isStringArray(value.requestedScopes) ||
    !isStringArray(value.completedScopes) ||
    !isStringArray(value.remainingScopes) ||
    !isStringArray(value.clearedCollections)
  ) {
    return null;
  }

  if (value.remainingScopes.length !== 0) return null;
  if (!arraysEqual(value.requestedScopes, requestedScopes)) return null;
  if (!arraysEqual(value.completedScopes, requestedScopes)) return null;

  return {
    success: true,
    requestedScopes: [...value.requestedScopes],
    completedScopes: [...value.completedScopes],
    remainingScopes: [],
    clearedCollections: [...value.clearedCollections],
  };
}

export const adminApi = {
  expunge: async (scopes: readonly string[]): Promise<ExpungeSuccessReceipt> => {
    const requestedScopes = dedupeScopes(scopes);
    try {
      const response = await invokeTauri<unknown>("admin_expunge_command", { scopes: requestedScopes });
      const normalized = normalizeSuccessReceipt(response, requestedScopes);
      if (!normalized) {
        throw new ExpungeError(
          "Could not verify that the selected data was erased.",
          500,
          conservativeFailureReceipt(requestedScopes),
        );
      }
      return normalized;
    } catch (error) {
      if (error instanceof ExpungeError) throw error;
      const structured = getExpungeFailureReceipt(error);
      const message = error instanceof Error && error.message ? error.message : "Could not finish erasing data.";
      const status = error instanceof ApiError ? error.status : 500;
      if (structured) {
        throw new ExpungeError(message, status, structured);
      }
      const code =
        error instanceof ApiError && isRecord(error.details) && typeof error.details.code === "string"
          ? error.details.code
          : undefined;
      throw new ExpungeError(
        message,
        status,
        conservativeFailureReceipt(requestedScopes, {
          ...(code ? { code } : {}),
          message,
        }),
      );
    }
  },

  clearAll: (confirm = true) => invokeTauri<Record<string, unknown>>("admin_clear_all_command", { confirm }),
};
