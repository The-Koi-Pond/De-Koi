import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

import type { Message } from "../../../../../engine/contracts/types/chat";
import { stripGenerationGuideInstruction } from "../../../../../engine/shared/text/generation-guide";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { copyToClipboard } from "../../../../../shared/lib/utils";
import { useConnections } from "../../../../catalog/connections/index";
import { usePresetSummaries } from "../../../../catalog/presets/index";

type GenerationReplay = NonNullable<Message["extra"]["generationReplay"]>;

const STRIPPABLE_GUIDE_SOURCES = new Set(["narrator", "guide", "amend"]);

export function hasGenerationReplayDetails(value: unknown): value is GenerationReplay {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.impersonate === true) return true;
  return typeof record.generationGuide === "string" && record.generationGuide.trim().length > 0;
}

function guideSourceLabel(source: GenerationReplay["generationGuideSource"]): string {
  switch (source) {
    case "narrator":
      return "/guided";
    case "guide":
      return "Guided regenerate";
    case "amend":
      return "/amend";
    case "fanfic_chapter":
      return "Fanfic chapter";
    case "fanfic_revise":
      return "Fanfic rewrite";
    default:
      return "Stored guidance";
  }
}

function extractReadableGuidance(replay: GenerationReplay): string {
  const rawGuide = replay.generationGuide?.trim() ?? "";
  if (!rawGuide) return "";
  if (replay.generationGuideSource && STRIPPABLE_GUIDE_SOURCES.has(replay.generationGuideSource)) {
    return stripGenerationGuideInstruction(rawGuide).trim();
  }
  return rawGuide;
}

function CopyableCommandBlock({ label, command }: { label: string; command: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(command);
    if (ok) {
      setCopied(true);
      toast.success("Copied to clipboard");
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      toast.error("Couldn't copy to clipboard");
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
          {label}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--secondary)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)]"
        >
          {copied ? (
            <>
              <Check size="0.75rem" className="text-emerald-400" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy size="0.75rem" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--foreground)]">
        {command}
      </pre>
    </div>
  );
}

interface GenerationReplayDetailsModalProps {
  open: boolean;
  replay: GenerationReplay;
  onClose: () => void;
}

function GenerationReplayDetailsContent({ replay }: { replay: GenerationReplay }) {
  const { data: presets } = usePresetSummaries();
  const { data: connections } = useConnections(Boolean(replay.impersonateConnectionId));

  const isImpersonate = replay.impersonate === true;
  const guidanceText = extractReadableGuidance(replay);
  const source = replay.generationGuideSource;
  const sourceLabel = guideSourceLabel(source);

  const impersonateGuidance = replay.userMessage?.trim() || guidanceText;
  const commandPrefix = source === "amend" ? "/amend" : source === "narrator" || source === "guide" ? "/guided" : null;
  const copyableGuideCommand = commandPrefix && guidanceText ? `${commandPrefix} ${guidanceText}` : null;

  const presetLabel = replay.impersonatePresetId
    ? (presets ?? []).find((p) => p.id === replay.impersonatePresetId)?.name?.trim() || replay.impersonatePresetId
    : null;
  const connectionLabel = replay.impersonateConnectionId
    ? (connections ?? []).find((c) => c.id === replay.impersonateConnectionId)?.name?.trim() ||
      replay.impersonateConnectionId
    : null;

  return (
    <div className="space-y-4">
      {isImpersonate ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-[var(--primary)]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[var(--primary)]">
              /impersonate
            </span>
            <span className="text-xs text-[var(--muted-foreground)]">Impersonate replay settings</span>
          </div>

          {impersonateGuidance ? (
            <CopyableCommandBlock label="Current guidance" command={`/impersonate ${impersonateGuidance}`} />
          ) : (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--secondary)]/40 px-3 py-2 text-xs text-[var(--muted-foreground)]">
              No custom direction was stored with this impersonation.
            </div>
          )}

          {replay.impersonatePromptTemplate?.trim() && (
            <div className="space-y-1">
              <div className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                Prompt template
              </div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border)] bg-[var(--secondary)]/50 px-3 py-2 font-mono text-xs leading-relaxed text-[var(--foreground)]">
                {replay.impersonatePromptTemplate.trim()}
              </pre>
            </div>
          )}

          {(presetLabel || connectionLabel || replay.impersonateBlockAgents) && (
            <dl className="divide-y divide-[var(--border)]/60 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/30 text-xs">
              {presetLabel && (
                <div className="flex items-center justify-between gap-3 px-3 py-2">
                  <dt className="text-[var(--muted-foreground)]">Preset</dt>
                  <dd className="truncate font-medium text-[var(--foreground)]">{presetLabel}</dd>
                </div>
              )}
              {connectionLabel && (
                <div className="flex items-center justify-between gap-3 px-3 py-2">
                  <dt className="text-[var(--muted-foreground)]">Connection</dt>
                  <dd className="truncate font-medium text-[var(--foreground)]">{connectionLabel}</dd>
                </div>
              )}
              {replay.impersonateBlockAgents && (
                <div className="flex items-center justify-between gap-3 px-3 py-2">
                  <dt className="text-[var(--muted-foreground)]">Agents</dt>
                  <dd className="font-medium text-[var(--foreground)]">Blocked during impersonation</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-[var(--primary)]/15 px-2 py-0.5 text-xs font-semibold text-[var(--primary)]">
              {sourceLabel}
            </span>
          </div>

          {copyableGuideCommand ? (
            <CopyableCommandBlock label="Command" command={copyableGuideCommand} />
          ) : guidanceText ? (
            <CopyableCommandBlock label="Guidance" command={guidanceText} />
          ) : (
            <p className="text-xs text-[var(--muted-foreground)]">No guidance text stored.</p>
          )}
        </div>
      )}
    </div>
  );
}

export function GenerationReplayDetailsModal({ open, replay, onClose }: GenerationReplayDetailsModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="Stored guidance" width="max-w-xl">
      {open ? <GenerationReplayDetailsContent replay={replay} /> : null}
    </Modal>
  );
}
