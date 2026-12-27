import { useId, type KeyboardEvent } from "react";
import { AlertCircle, ArrowLeft, Folder, FolderOpen, Info, Loader2, Search } from "lucide-react";

interface STBulkInputStepProps {
  folderPath: string;
  phase: "input" | "scanning";
  picking: boolean;
  error: string;
  showFolderBrowser: boolean;
  browserPath: string;
  browserFolders: string[];
  browserLoading: boolean;
  onFolderPathChange: (nextPath: string) => void;
  onScan: () => void | Promise<void>;
  onBrowse: () => void | Promise<void>;
  onLoadDirectory: (dirPath?: string) => void | Promise<void>;
  onSelectBrowserFolder: () => void;
}

function getParentDirectory(dirPath: string): string {
  if (!dirPath || dirPath === "/") return "/";
  const usesBackslash = dirPath.includes("\\");
  const trimmed = dirPath.replace(/[\\/]+$/, "");
  if (!trimmed) return "/";
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;

  const lastSlash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (lastSlash < 0) return "/";

  const parent = trimmed.slice(0, lastSlash);
  if (!parent) return "/";
  if (usesBackslash && /^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return parent;
}

function joinDirectoryPath(basePath: string, folderName: string): string {
  if (!basePath || basePath === "/") return `/${folderName}`;
  const separator = basePath.includes("\\") ? "\\" : "/";
  if (basePath.endsWith("/") || basePath.endsWith("\\")) {
    return `${basePath}${folderName}`;
  }
  return `${basePath}${separator}${folderName}`;
}

export function STBulkInputStep({
  folderPath,
  phase,
  picking,
  error,
  showFolderBrowser,
  browserPath,
  browserFolders,
  browserLoading,
  onFolderPathChange,
  onScan,
  onBrowse,
  onLoadDirectory,
  onSelectBrowserFolder,
}: STBulkInputStepProps) {
  const inputId = useId();
  const isScanning = phase === "scanning";

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !isScanning && folderPath.trim()) {
      void onScan();
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--muted-foreground)]">
        Select or enter your SillyTavern installation folder to scan for characters, chats, presets, lorebooks,
        backgrounds, and personas. You can review and choose exactly what to import before anything is added.
      </p>

      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-xs font-medium text-[var(--foreground)]">
          SillyTavern Folder Path
        </label>
        <div className="flex gap-2">
          <input
            id={inputId}
            type="text"
            value={folderPath}
            onChange={(event) => onFolderPathChange(event.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isScanning}
            placeholder="/path/to/SillyTavern"
            className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:border-[var(--primary)] focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            disabled={isScanning || picking}
            onClick={() => void onBrowse()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3 py-2 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {picking ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
            )}
            Browse
          </button>
        </div>
      </div>

      {showFolderBrowser && (
        <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--background)]">
          <div className="flex items-center gap-2 border-b border-[var(--border)]/60 bg-[var(--secondary)]/50 px-3 py-2">
            <button
              type="button"
              aria-label="Up one folder"
              disabled={browserLoading || browserPath === "/"}
              onClick={() => void onLoadDirectory(getParentDirectory(browserPath))}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-[var(--muted-foreground)]">
              {browserPath || "/"}
            </span>
            <button
              type="button"
              onClick={onSelectBrowserFolder}
              className="shrink-0 rounded-md bg-[var(--primary)] px-2.5 py-1 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90"
            >
              Select This Folder
            </button>
          </div>

          <div className="max-h-48 overflow-y-auto p-1.5">
            {browserLoading ? (
              <div className="flex items-center justify-center py-6 text-xs text-[var(--muted-foreground)]">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              </div>
            ) : browserFolders.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--muted-foreground)]">No subfolders</p>
            ) : (
              <div className="space-y-0.5">
                {browserFolders.map((folder) => (
                  <button
                    key={folder}
                    type="button"
                    onClick={() => void onLoadDirectory(joinDirectoryPath(browserPath, folder))}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
                  >
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
                    <span className="truncate">{folder}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2.5 text-xs text-[var(--destructive)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-[var(--border)]/60 bg-[var(--secondary)]/40 px-3 py-2.5 text-xs text-[var(--muted-foreground)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
        <span>
          Tip: Point to your SillyTavern root folder (the directory that contains{" "}
          <code className="font-mono text-[var(--foreground)]">data/</code> or{" "}
          <code className="font-mono text-[var(--foreground)]">public/</code>).
        </span>
      </div>

      <div className="flex justify-end pt-1">
        <button
          type="button"
          disabled={!folderPath.trim() || isScanning}
          onClick={() => void onScan()}
          className="inline-flex items-center gap-2 rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isScanning ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Scanning...
            </>
          ) : (
            <>
              <Search className="h-4 w-4" aria-hidden="true" />
              Scan Folder
            </>
          )}
        </button>
      </div>
    </div>
  );
}
