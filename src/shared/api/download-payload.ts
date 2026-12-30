import { isRecord } from "../../engine/shared/value-readers";

interface ExportReportIncludedItem {
  character: string;
  asset: string;
}

interface ExportReportSkippedItem {
  character: string;
  asset: string;
  reason: string;
}

interface ExportReport {
  included: ExportReportIncludedItem[];
  skipped: ExportReportSkippedItem[];
}

export interface DownloadPayload {
  blob: Blob;
  filename: string;
  report?: ExportReport;
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function normalizeExportReport(value: unknown): ExportReport | undefined {
  if (!isRecord(value)) return undefined;
  const rawIncluded = Array.isArray(value.included) ? value.included : null;
  const rawSkipped = Array.isArray(value.skipped) ? value.skipped : null;
  if (!rawIncluded && !rawSkipped) return undefined;

  const included: ExportReportIncludedItem[] = [];
  for (const item of rawIncluded ?? []) {
    if (isRecord(item) && typeof item.character === "string" && typeof item.asset === "string") {
      included.push({ character: item.character, asset: item.asset });
    }
  }

  const skipped: ExportReportSkippedItem[] = [];
  for (const item of rawSkipped ?? []) {
    if (
      isRecord(item) &&
      typeof item.character === "string" &&
      typeof item.asset === "string" &&
      typeof item.reason === "string"
    ) {
      skipped.push({ character: item.character, asset: item.asset, reason: item.reason });
    }
  }

  return { included, skipped };
}

export function downloadPayloadFromApiValue(
  value: unknown,
  fallbackFilename: string,
  fallbackContentType?: string,
): DownloadPayload {
  if (isRecord(value)) {
    const filename = readNonEmptyString(value.filename) ?? fallbackFilename;
    const contentType =
      readNonEmptyString(value.contentType) ??
      readNonEmptyString(value.mimeType) ??
      readNonEmptyString(fallbackContentType);
    const report = normalizeExportReport(value.report);
    const reportField = report ? { report } : {};

    if (typeof value.base64 === "string") {
      return {
        blob: new Blob([base64ToUint8Array(value.base64)], {
          type: contentType ?? "application/octet-stream",
        }),
        filename,
        ...reportField,
      };
    }

    if (typeof value.body === "string") {
      return {
        blob: new Blob([value.body], { type: contentType ?? "text/plain;charset=utf-8" }),
        filename,
        ...reportField,
      };
    }

    if (typeof value.data === "string") {
      return {
        blob: new Blob([value.data], { type: contentType ?? "text/plain;charset=utf-8" }),
        filename,
        ...reportField,
      };
    }

    return {
      blob: new Blob([JSON.stringify(value, null, 2)], { type: contentType ?? "application/json" }),
      filename,
      ...reportField,
    };
  }

  if (typeof value === "string") {
    return {
      blob: new Blob([value], { type: readNonEmptyString(fallbackContentType) ?? "text/plain;charset=utf-8" }),
      filename: fallbackFilename,
    };
  }

  return {
    blob: new Blob([JSON.stringify(value ?? null, null, 2)], {
      type: readNonEmptyString(fallbackContentType) ?? "application/json",
    }),
    filename: fallbackFilename,
  };
}

export function triggerDownload(payload: DownloadPayload): void {
  const objectUrl = URL.createObjectURL(payload.blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = payload.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}
