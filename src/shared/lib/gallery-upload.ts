interface GalleryUploadFailure {
  name: string;
  reason: string;
}

interface GalleryUploadBatchResult<T> {
  uploaded: T[];
  failures: GalleryUploadFailure[];
}

function extractFailureReason(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  return "Upload failed";
}

export function describeGalleryUploadFailures(failures: readonly GalleryUploadFailure[]): string {
  if (failures.length === 0) return "";

  const listed = failures.slice(0, 3).map((failure) => {
    const cleanReason = failure.reason.trim().replace(/\.+$/, "") || "Upload failed";
    return `${failure.name} — ${cleanReason}`;
  });

  const extra = failures.length - listed.length;
  let summary = listed.join("; ");
  if (extra > 0) {
    summary += `; and ${extra} more`;
  }
  if (!/[.!?]$/.test(summary)) {
    summary += ".";
  }
  return summary;
}

export async function runGalleryUploadBatch<T>(
  files: readonly File[],
  uploadFile: (file: File) => Promise<T>,
): Promise<GalleryUploadBatchResult<T>> {
  const settled = await Promise.allSettled(files.map((file) => uploadFile(file)));
  const uploaded: T[] = [];
  const failures: GalleryUploadFailure[] = [];

  for (let index = 0; index < settled.length; index += 1) {
    const result = settled[index]!;
    if (result.status === "fulfilled") {
      uploaded.push(result.value);
    } else {
      failures.push({
        name: files[index]?.name || "image",
        reason: extractFailureReason(result.reason),
      });
    }
  }

  if (uploaded.length === 0 && failures.length > 0) {
    throw new Error(describeGalleryUploadFailures(failures));
  }

  return { uploaded, failures };
}
