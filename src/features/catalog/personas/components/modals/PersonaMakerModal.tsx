import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Loader2, Sparkles, Wand2 } from "lucide-react";
import { generatePersonaMaker } from "../../../../../engine/generation/makers";
import { llmApi } from "../../../../../shared/api/llm-api";
import { DekiWorkingWindow } from "../../../../../shared/components/ui/DekiWorkingWindow";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { filterLanguageGenerationConnections } from "../../../../../shared/lib/connection-filters";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useConnections } from "../../../connections/index";
import { useCreatePersona } from "../../hooks/use-personas";

interface PersonaMakerModalProps {
  open: boolean;
  onClose: () => void;
}

interface ConnectionOption {
  id: string;
  name?: string | null;
  provider?: string | null;
  model?: string | null;
}

interface GeneratedPersonaData {
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  backstory?: string;
  appearance?: string;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error || (typeof error === "object" && error !== null)) &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function PersonaMakerModal({ open, onClose }: PersonaMakerModalProps) {
  const openPersonaDetail = useUIStore((state) => state.openPersonaDetail);
  const enableStreaming = useUIStore((state) => state.enableStreaming);
  const { data: connectionsData } = useConnections();
  const createPersona = useCreatePersona();

  const connections = useMemo(
    () => filterLanguageGenerationConnections(connectionsData as ConnectionOption[] | undefined),
    [connectionsData],
  );

  const [prompt, setPrompt] = useState("");
  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [generated, setGenerated] = useState<GeneratedPersonaData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const effectiveConnectionId =
    selectedConnectionId && connections.some((connection) => connection.id === selectedConnectionId)
      ? selectedConnectionId
      : (connections[0]?.id ?? "");

  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  const resetState = () => {
    setPrompt("");
    setSelectedConnectionId("");
    setStreamText("");
    setGenerated(null);
    setError(null);
  };

  const handleClose = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setStreaming(false);
    resetState();
    onClose();
  };

  const handleGenerate = async () => {
    if (!prompt.trim() || !effectiveConnectionId || streaming) return;

    setStreaming(true);
    setStreamText("");
    setGenerated(null);
    setError(null);

    const abort = new AbortController();
    abortRef.current = abort;

    let fullText = "";
    let parsed: GeneratedPersonaData | null = null;

    try {
      const stream = generatePersonaMaker(
        { llm: llmApi },
        {
          prompt: prompt.trim(),
          connectionId: effectiveConnectionId,
          streaming: enableStreaming,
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
              parsed = candidate as GeneratedPersonaData;
            }
          } catch {
            parsed = null;
          }
        }
      }

      if (abort.signal.aborted) return;

      if (parsed && (readString(parsed.name).trim() || readString(parsed.description).trim())) {
        setGenerated(parsed);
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
    if (!generated || saving) return;

    setSaving(true);
    setError(null);

    try {
      const created = (await createPersona.mutateAsync({
        name: readString(generated.name).trim() || "Generated Persona",
        description: readString(generated.description),
        personality: readString(generated.personality),
        scenario: readString(generated.scenario),
        backstory: readString(generated.backstory),
        appearance: readString(generated.appearance),
      })) as { id?: unknown } | null | undefined;
      const personaId = typeof created?.id === "string" && created.id.trim() ? created.id : null;

      handleClose();
      if (personaId) {
        openPersonaDetail(personaId);
      }
    } catch (err) {
      setError(toUserMessage(err, { fallback: "Couldn't save persona. Try again." }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="AI Persona Maker" width="max-w-lg">
      <DekiWorkingWindow visible={streaming || saving} />

      <div className="flex flex-col gap-3.5">
        <div>
          <label
            htmlFor="persona-maker-connection"
            className="mb-1 block text-xs font-medium text-[var(--muted-foreground)]"
          >
            Connection
          </label>
          <select
            id="persona-maker-connection"
            value={effectiveConnectionId}
            onChange={(event) => setSelectedConnectionId(event.target.value)}
            disabled={streaming || connections.length === 0}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)] disabled:opacity-50"
          >
            {connections.length === 0 ? (
              <option value="">No language connections available</option>
            ) : (
              connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.name || connection.id}
                  {connection.model ? ` (${connection.model})` : ""}
                </option>
              ))
            )}
          </select>
        </div>

        <div>
          <label
            htmlFor="persona-maker-prompt"
            className="mb-1 block text-xs font-medium text-[var(--muted-foreground)]"
          >
            Persona Concept
          </label>
          <textarea
            id="persona-maker-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            disabled={streaming}
            rows={4}
            placeholder="Describe the persona you want to play as — role, vibe, background, appearance..."
            className="w-full resize-y rounded-lg bg-[var(--secondary)] px-3 py-2 text-sm leading-relaxed outline-none ring-1 ring-transparent transition-shadow placeholder:text-[var(--muted-foreground)]/50 focus:ring-[var(--primary)] disabled:opacity-50"
          />
        </div>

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
              <span>Generate Persona</span>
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
          <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-sm font-semibold text-[var(--foreground)]">
                {readString(generated.name).trim() || "Generated Persona"}
              </h3>
              <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[0.6875rem] font-medium text-emerald-400">
                Preview
              </span>
            </div>

            {readString(generated.description).trim() && (
              <div>
                <p className="text-[0.6875rem] font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                  Description
                </p>
                <p className="mt-0.5 line-clamp-4 whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]">
                  {generated.description}
                </p>
              </div>
            )}

            {readString(generated.personality).trim() && (
              <div>
                <p className="text-[0.6875rem] font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                  Personality
                </p>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]">
                  {generated.personality}
                </p>
              </div>
            )}

            {readString(generated.appearance).trim() && (
              <div>
                <p className="text-[0.6875rem] font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                  Appearance
                </p>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]">
                  {generated.appearance}
                </p>
              </div>
            )}

            {readString(generated.backstory).trim() && (
              <div>
                <p className="text-[0.6875rem] font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                  Backstory
                </p>
                <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]">
                  {generated.backstory}
                </p>
              </div>
            )}

            {readString(generated.scenario).trim() && (
              <div>
                <p className="text-[0.6875rem] font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
                  Scenario
                </p>
                <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--foreground)]">
                  {generated.scenario}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 size="0.875rem" className="animate-spin" aria-hidden="true" />
              ) : (
                <Check size="0.875rem" aria-hidden="true" />
              )}
              <span>{saving ? "Saving…" : "Save & Edit Persona"}</span>
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
