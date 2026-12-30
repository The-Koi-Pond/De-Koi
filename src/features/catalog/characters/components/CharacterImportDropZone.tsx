import type { DragEvent, KeyboardEvent } from "react";
import { Download, FileArchive, FileJson, Image as ImageIcon } from "lucide-react";

interface CharacterImportDropZoneProps {
  dragOver: boolean;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnter: (event: DragEvent<HTMLDivElement>) => void;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  onClick: () => void;
}

const FORMAT_BADGES = [
  { label: ".json", icon: FileJson },
  { label: ".png", icon: ImageIcon },
  { label: ".charx", icon: FileArchive },
  { label: ".marinara", icon: FileArchive },
] as const;

export function CharacterImportDropZone({
  dragOver,
  onDrop,
  onDragEnter,
  onDragOver,
  onDragLeave,
  onClick,
}: CharacterImportDropZoneProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClick();
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onDrop={onDrop}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      className={`flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed p-6 text-center outline-none transition-all focus-visible:ring-2 focus-visible:ring-[var(--ring)] ${
        dragOver
          ? "border-[var(--primary)] bg-[var(--primary)]/10"
          : "border-[var(--border)] hover:border-[var(--muted-foreground)] hover:bg-[var(--secondary)]/50"
      }`}
    >
      <Download
        size="1.75rem"
        className={dragOver ? "text-[var(--primary)]" : "text-[var(--muted-foreground)]"}
        aria-hidden="true"
      />
      <div>
        <p className="text-sm font-medium text-[var(--foreground)]">Drop character files here or click to browse</p>
        <p className="mt-0.5 text-xs text-[var(--muted-foreground)]">
          Supports SillyTavern V2/V3 cards and De-Koi exports
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {FORMAT_BADGES.map(({ label, icon: Icon }) => (
          <span
            key={label}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--secondary)] px-2.5 py-1 text-[0.6875rem] text-[var(--muted-foreground)]"
          >
            <Icon size="0.75rem" aria-hidden="true" />
            <span>{label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
