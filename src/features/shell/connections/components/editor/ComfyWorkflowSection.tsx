import { useMemo, useRef, type ChangeEvent } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Upload } from "lucide-react";
import { toast } from "sonner";
import { COMFY_OPTIONAL_PLACEHOLDERS, validateComfyWorkflowJson } from "./connection-editor-helpers";

interface ComfyWorkflowSectionProps {
  workflow: string;
  onChange: (next: string) => void;
}

export function ComfyWorkflowSection({ workflow, onChange }: ComfyWorkflowSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const validation = useMemo(() => validateComfyWorkflowJson(workflow), [workflow]);

  const handleImportFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      try {
        JSON.parse(content);
        onChange(content);
        toast.success(`Imported workflow from ${file.name}.`);
      } catch {
        toast.error("The selected file is not valid JSON.");
      }
    };
    reader.onerror = () => {
      toast.error("Couldn't read the selected workflow file.");
    };
    reader.readAsText(file);
  };

  const jumpToError = () => {
    const textarea = textareaRef.current;
    if (!textarea || validation?.charPos === undefined) return;
    textarea.focus();
    textarea.setSelectionRange(validation.charPos, validation.charPos);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--foreground)]">ComfyUI Workflow (API JSON)</span>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--secondary)]/60 px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
        >
          <Upload size="0.75rem" aria-hidden="true" />
          Import JSON
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportFile}
        />
      </div>

      <textarea
        ref={textareaRef}
        rows={8}
        value={workflow}
        onChange={(event) => onChange(event.target.value)}
        placeholder='Paste ComfyUI API-format workflow JSON containing "%prompt%"…'
        spellCheck={false}
        className="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 font-mono text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--ring)]"
      />

      {validation && !validation.valid && (
        <button
          type="button"
          onClick={jumpToError}
          className="flex items-start gap-2 rounded-lg border border-[var(--destructive)]/40 bg-[var(--destructive)]/10 px-3 py-2 text-left text-xs text-[var(--destructive)] hover:bg-[var(--destructive)]/15"
        >
          <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Invalid JSON{validation.line ? ` (line ${validation.line})` : ""}: {validation.errorMessage}
            {validation.charPos !== undefined ? " — click to jump to error" : ""}
          </span>
        </button>
      )}

      {validation && validation.valid && !validation.hasPromptPlaceholder && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          <AlertTriangle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Missing required <code className="font-mono">%prompt%</code> placeholder. Add{" "}
            <code className="font-mono">%prompt%</code> where your positive prompt text should be injected.
          </span>
        </div>
      )}

      {validation && validation.valid && validation.hasPromptPlaceholder && (
        <div className="flex flex-col gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          <div className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 size="0.875rem" className="shrink-0" aria-hidden="true" />
            <span>Valid workflow JSON with %prompt% placeholder.</span>
          </div>
          {validation.presentOptionalPlaceholders.length > 0 && (
            <p className="text-[0.6875rem] text-emerald-200/80">
              Detected optional placeholders: {validation.presentOptionalPlaceholders.join(", ")}
            </p>
          )}
        </div>
      )}

      <p className="text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
        Optional placeholders: {COMFY_OPTIONAL_PLACEHOLDERS.join(", ")}.
      </p>
    </div>
  );
}
