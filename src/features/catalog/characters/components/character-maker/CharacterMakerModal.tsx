import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Loader2, Sparkles, Wand2 } from "lucide-react";
import { toast } from "sonner";
import type { CharacterGroup } from "../../../../../engine/contracts/types/character";
import type { Lorebook } from "../../../../../engine/contracts/types/lorebook";
import { generateCharacterMaker } from "../../../../../engine/generation/makers";
import { llmApi } from "../../../../../shared/api/llm-api";
import { DekiWorkingWindow } from "../../../../../shared/components/ui/DekiWorkingWindow";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { filterLanguageGenerationConnections } from "../../../../../shared/lib/connection-filters";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useConnections } from "../../../connections";
import { useCreateLorebookEntry, useLorebooks } from "../../../lorebooks";
import { useCharacterGroups, useCreateCharacter, useUpdateGroup } from "../../hooks/use-characters";
import {
  mergeTags,
  parseTagsInput,
  type ConnectionRow,
  type GeneratedCharacterData,
} from "../../lib/character-maker-model";
import { CharacterMakerGeneratedPreview } from "../CharacterMakerGeneratedPreview";
import { CharacterMakerFormFields } from "./CharacterMakerFormFields";
import { buildCharacterMakerLorebookEntryPayload, buildCharacterMakerPayload } from "./character-maker-payload";

const EMPTY_GROUPS: CharacterGroup[] = [];
const EMPTY_LOREBOOKS: Lorebook[] = [];

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error || (typeof error === "object" && error !== null)) &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

type CharacterMakerModalProps = {
  open: boolean;
  onClose: () => void;
};

export function CharacterMakerModal({ open, onClose }: CharacterMakerModalProps) {
  const openCharacterDetail = useUIStore((s) => s.openCharacterDetail);
  const enableStreaming = useUIStore((s) => s.enableStreaming);

  const { data: connectionsData } = useConnections();
  const connections = useMemo(
    () => filterLanguageGenerationConnections(connectionsData as ConnectionRow[] | undefined) as ConnectionRow[],
    [connectionsData],
  );
  const { data: groupsData } = useCharacterGroups();
  const groups = (groupsData as CharacterGroup[] | undefined) ?? EMPTY_GROUPS;
  const { data: lorebooksData } = useLorebooks();
  const lorebooks = lorebooksData ?? EMPTY_LOREBOOKS;

  const createCharacter = useCreateCharacter();
  const updateGroup = useUpdateGroup();
  const createLorebookEntry = useCreateLorebookEntry();

  const [prompt, setPrompt] = useState("");
  const [referenceTagsInput, setReferenceTagsInput] = useState("");
  const [nameHint, setNameHint] = useState("");
  const [preserveNameSpelling, setPreserveNameSpelling] = useState(true);
  const [declensionHint, setDeclensionHint] = useState("");
  const [targetGroupId, setTargetGroupId] = useState("");
  const [targetLorebookId, setTargetLorebookId] = useState("");
  const [selectedConnectionId, setSelectedConnectionId] = useState("");

  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [generated, setGenerated] = useState<GeneratedCharacterData | null>(null);
  const [confirmedName, setConfirmedName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const effectiveConnectionId =
    selectedConnectionId && connections.some((c) => c.id === selectedConnectionId)
      ? selectedConnectionId
      : (connections[0]?.id ?? "");

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  const resetForm = () => {
    setPrompt("");
    setReferenceTagsInput("");
    setNameHint("");
    setPreserveNameSpelling(true);
    setDeclensionHint("");
    setTargetGroupId("");
    setTargetLorebookId("");
    setSelectedConnectionId("");
    setStreamText("");
    setGenerated(null);
    setConfirmedName("");
    setError(null);
  };

  const handleClose = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    onClose();
  };

  const handleGenerate = async () => {
    if (!prompt.trim() || !effectiveConnectionId) return;

    setStreaming(true);
    setStreamText("");
    setGenerated(null);
    setError(null);

    const abort = new AbortController();
    abortRef.current = abort;

    const referenceTags = parseTagsInput(referenceTagsInput);
    let fullText = "";
    let parsed: GeneratedCharacterData | null = null;

    try {
      const stream = generateCharacterMaker(
        { llm: llmApi },
        {
          prompt,
          connectionId: effectiveConnectionId,
          streaming: enableStreaming,
          referenceTags,
          nameHint,
          preserveNameSpelling,
          declensionHint,
        },
        abort.signal,
      );

      for await (const event of stream) {
        if (event.type === "token") {
          fullText += event.data;
          setStreamText(fullText);
        } else if (event.type === "done") {
          try {
            const candidate = JSON.parse(event.data) as unknown;
            if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
              parsed = candidate as GeneratedCharacterData;
            }
          } catch {
            parsed = null;
          }
        }
      }

      if (abort.signal.aborted) return;

      if (parsed) {
        setGenerated(parsed);
        setConfirmedName((parsed.name || nameHint).trim());
      } else {
        setError("Generated text wasn't valid JSON. You can try again.");
      }
    } catch (err) {
      if (!isAbortError(err)) {
        setError(toUserMessage(err, { fallback: "Generation failed. Try again." }));
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleSave = async () => {
    const finalName = confirmedName.trim() || generated?.name?.trim() || "";
    if (!generated || !finalName) return;

    setSaving(true);
    setError(null);

    try {
      const referenceTags = parseTagsInput(referenceTagsInput);
      const savedTags = mergeTags(generated.tags, referenceTags);
      const characterData = buildCharacterMakerPayload({
        generated,
        finalName,
        referenceTags,
        savedTags,
        nameHint,
        preserveNameSpelling,
        declensionHint,
      });

      const result = (await createCharacter.mutateAsync(characterData)) as { id?: string } | null | undefined;
      const charId = result?.id;
      const followUpErrors: string[] = [];

      if (charId && targetGroupId) {
        try {
          const group = groups.find((g) => g.id === targetGroupId);
          const characterIds = Array.from(new Set([...(group?.characterIds ?? []), charId]));
          await updateGroup.mutateAsync({ id: targetGroupId, characterIds });
        } catch (err) {
          followUpErrors.push(toUserMessage(err, { fallback: "couldn't add to group" }));
        }
      }

      if (charId && targetLorebookId) {
        try {
          await createLorebookEntry.mutateAsync(
            buildCharacterMakerLorebookEntryPayload({
              lorebookId: targetLorebookId,
              charId,
              generated,
              finalName,
              savedTags,
            }),
          );
        } catch (err) {
          followUpErrors.push(toUserMessage(err, { fallback: "couldn't add lorebook entry" }));
        }
      }

      onClose();
      resetForm();

      if (charId) {
        openCharacterDetail(charId);
      }

      if (followUpErrors.length > 0) {
        toast.warning(`Character created, but ${followUpErrors.join("; ")}.`);
      }
    } catch (err) {
      setError(toUserMessage(err, { fallback: "Couldn't save character. Try again." }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="✦ AI Character Maker" width="max-w-xl">
      <DekiWorkingWindow visible={streaming || saving} />

      <div className="flex flex-col gap-3.5">
        <CharacterMakerFormFields
          connections={connections}
          effectiveConnectionId={effectiveConnectionId}
          onConnectionChange={setSelectedConnectionId}
          prompt={prompt}
          onPromptChange={setPrompt}
          referenceTagsInput={referenceTagsInput}
          onReferenceTagsChange={setReferenceTagsInput}
          nameHint={nameHint}
          onNameHintChange={setNameHint}
          preserveNameSpelling={preserveNameSpelling}
          onPreserveNameSpellingChange={setPreserveNameSpelling}
          declensionHint={declensionHint}
          onDeclensionHintChange={setDeclensionHint}
          groups={groups}
          targetGroupId={targetGroupId}
          onTargetGroupChange={setTargetGroupId}
          lorebooks={lorebooks}
          targetLorebookId={targetLorebookId}
          onTargetLorebookChange={setTargetLorebookId}
          disabled={streaming}
        />

        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={streaming || !prompt.trim() || !effectiveConnectionId}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-medium text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {streaming ? (
            <>
              <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              <span>Generating…</span>
            </>
          ) : (
            <>
              <Wand2 size="0.875rem" aria-hidden="true" />
              <span>Generate Character</span>
            </>
          )}
        </button>

        {streaming && streamText && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--primary)]">
              <Sparkles size="0.8125rem" className="animate-pulse" aria-hidden="true" />
              <span>Generating…</span>
            </div>
            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[0.6875rem] leading-relaxed text-[var(--muted-foreground)]">
              {streamText.slice(-500)}
            </pre>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-500"
          >
            <AlertCircle size="0.875rem" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {generated && (
          <CharacterMakerGeneratedPreview
            generated={generated}
            confirmedName={confirmedName}
            onConfirmedNameChange={setConfirmedName}
            saving={saving}
            onSave={() => void handleSave()}
          />
        )}
      </div>
    </Modal>
  );
}
