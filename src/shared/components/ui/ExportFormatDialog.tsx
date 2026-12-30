import { cn } from "../../lib/utils";
import { Modal } from "./Modal";

export type ExportFormatChoice = "native" | "compatible" | "zip" | "compatible-png" | "v3" | "charx";

interface ExportFormatOption {
  checked: boolean;
  label: string;
  description?: string;
  onCheckedChange: (checked: boolean) => void;
}

interface ExportFormatDialogProps {
  open: boolean;
  title: string;
  description?: string;
  nativeDescription?: string;
  compatibleDescription?: string;
  zipDescription?: string;
  pngDescription?: string;
  showZipOption?: boolean;
  showPngOption?: boolean;
  showCardV3Options?: boolean;
  onClose: () => void;
  onSelect: (format: ExportFormatChoice) => void;
  option?: ExportFormatOption;
}

interface FormatCardItem {
  format: ExportFormatChoice;
  label: string;
  description: string;
}

export function ExportFormatDialog({
  open,
  title,
  description,
  nativeDescription,
  compatibleDescription,
  zipDescription,
  pngDescription,
  showZipOption = false,
  showPngOption = false,
  showCardV3Options = false,
  onClose,
  onSelect,
  option,
}: ExportFormatDialogProps) {
  const choices: FormatCardItem[] = [
    {
      format: "native",
      label: "De-Koi Native",
      description: nativeDescription ?? "Preserves all De-Koi metadata and extensions.",
    },
    {
      format: "compatible",
      label: "Compatible JSON",
      description: compatibleDescription ?? "Exports standard JSON compatible with other roleplay apps.",
    },
  ];

  if (showZipOption) {
    choices.push({
      format: "zip",
      label: "Profile ZIP",
      description: zipDescription ?? "Creates a portable ZIP package with records and managed assets.",
    });
  }

  if (showPngOption) {
    choices.push({
      format: "compatible-png",
      label: "Compatible PNG Card",
      description: pngDescription ?? "Exports a PNG character card with embedded metadata.",
    });
  }

  if (showCardV3Options) {
    choices.push(
      {
        format: "v3",
        label: "Character Card V3",
        description: "Exports standard Character Card V3 JSON.",
      },
      {
        format: "charx",
        label: "CHARX Package",
        description: "Exports a Character Card V3 CHARX archive with bundled assets.",
      },
    );
  }

  return (
    <Modal open={open} onClose={onClose} title={title} width="max-w-lg">
      <div className="space-y-4">
        {description && <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">{description}</p>}

        {option && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 p-3">
            <input
              type="checkbox"
              checked={option.checked}
              onChange={(event) => option.onCheckedChange(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
            />
            <span className="min-w-0 space-y-0.5">
              <span className="block text-xs font-medium text-[var(--foreground)]">{option.label}</span>
              {option.description && (
                <span className="block text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
                  {option.description}
                </span>
              )}
            </span>
          </label>
        )}

        <div className={cn("grid grid-cols-1 gap-2.5", choices.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
          {choices.map((choice) => (
            <button
              key={choice.format}
              type="button"
              onClick={() => onSelect(choice.format)}
              className="flex flex-col items-start gap-1 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/45 p-3 text-left transition-colors hover:border-[var(--primary)] hover:bg-[var(--accent)]"
            >
              <span className="text-xs font-semibold text-[var(--foreground)]">{choice.label}</span>
              <span className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
                {choice.description}
              </span>
            </button>
          ))}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
          >
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
