import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Compass, Loader2, Pencil, RefreshCw, X } from "lucide-react";
import type { Message } from "../../../../engine/contracts/types/chat";
import { cn } from "../../../../shared/lib/utils";
import { useAgentStore } from "../../../../shared/stores/agent.store";
import { useChatStore } from "../../../../shared/stores/chat.store";
import { useUIStore } from "../../../../shared/stores/ui.store";
import { useUpdateMessageExtra } from "../../../catalog/chats/index";
import { useGenerate } from "../../../runtime/generation/index";

interface CyoaChoice {
  label: string;
  text: string;
}

function parseMessageExtra(extra: unknown): Record<string, unknown> | null {
  if (!extra) return null;
  if (typeof extra === "string") {
    try {
      const parsed: unknown = JSON.parse(extra);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : null;
}

function normalizeCyoaChoices(raw: unknown): CyoaChoice[] {
  if (!Array.isArray(raw)) return [];
  const normalized: CyoaChoice[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text.trim() : "";
    if (!text) continue;
    const label =
      typeof record.label === "string" && record.label.trim() ? record.label.trim() : `Choice ${normalized.length + 1}`;
    normalized.push({ label, text });
  }
  return normalized;
}

export function CyoaChoices({ messages }: { messages?: Message[] }) {
  const cyoaChoices = useAgentStore((state) => state.cyoaChoices);
  const cyoaChoicesChatId = useAgentStore((state) => state.cyoaChoicesChatId);
  const setCyoaChoices = useAgentStore((state) => state.setCyoaChoices);
  const clearCyoaChoices = useAgentStore((state) => state.clearCyoaChoices);

  const activeChatId = useChatStore((state) => state.activeChatId);
  const isStreaming = useChatStore((state) => state.isStreaming);
  const impersonateCyoaChoices = useUIStore((state) => state.impersonateCyoaChoices);

  const { generate, retryAgents } = useGenerate();
  const updateMessageExtra = useUpdateMessageExtra(activeChatId);

  const [rerolling, setRerolling] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [drafts, setDrafts] = useState<CyoaChoice[]>([]);

  const lastChatIdRef = useRef<string | null>(null);
  const hydratedChatIdRef = useRef<string | null>(null);

  const persistedChoiceState = useMemo(() => {
    if (!messages) return null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role !== "assistant") continue;
      const extra = parseMessageExtra(message.extra);
      return {
        messageId: message.id,
        choices: normalizeCyoaChoices(extra?.cyoaChoices),
      };
    }
    return null;
  }, [messages]);

  useEffect(() => {
    if (!activeChatId) {
      lastChatIdRef.current = null;
      hydratedChatIdRef.current = null;
      setEditing(false);
      setDrafts([]);
      return;
    }

    const chatChanged = lastChatIdRef.current !== activeChatId;
    if (chatChanged) {
      lastChatIdRef.current = activeChatId;
      hydratedChatIdRef.current = null;
      setEditing(false);
      setDrafts([]);
      if (cyoaChoicesChatId && cyoaChoicesChatId !== activeChatId) {
        clearCyoaChoices();
      }
    }

    if (messages === undefined) {
      return;
    }

    if (isStreaming) {
      return;
    }

    if (persistedChoiceState && persistedChoiceState.choices.length > 0) {
      if (
        hydratedChatIdRef.current !== activeChatId ||
        cyoaChoicesChatId !== activeChatId ||
        cyoaChoices.length === 0
      ) {
        setCyoaChoices(persistedChoiceState.choices, activeChatId);
        hydratedChatIdRef.current = activeChatId;
      }
      return;
    }

    // Preserve live choices already generated for this active chat.
    if (cyoaChoicesChatId === activeChatId && cyoaChoices.length > 0) {
      hydratedChatIdRef.current = activeChatId;
      return;
    }

    if (hydratedChatIdRef.current !== activeChatId) {
      if (cyoaChoices.length > 0) {
        clearCyoaChoices();
      }
      hydratedChatIdRef.current = activeChatId;
    }
  }, [
    activeChatId,
    clearCyoaChoices,
    cyoaChoices.length,
    cyoaChoicesChatId,
    isStreaming,
    messages,
    persistedChoiceState,
    setCyoaChoices,
  ]);

  const choices = useMemo(() => {
    if (!activeChatId) return [];
    if (cyoaChoicesChatId && cyoaChoicesChatId !== activeChatId) return [];
    return cyoaChoices;
  }, [activeChatId, cyoaChoices, cyoaChoicesChatId]);

  if (choices.length === 0) return null;

  const handleSelectChoice = (text: string) => {
    if (!activeChatId || isStreaming || rerolling || saving) return;
    clearCyoaChoices();

    if (impersonateCyoaChoices) {
      const ui = useUIStore.getState();
      const trimmedTemplate = ui.impersonatePromptTemplate.trim();
      void generate({
        chatId: activeChatId,
        connectionId: null,
        userMessage: text,
        impersonate: true,
        ...(ui.impersonatePresetId ? { impersonatePresetId: ui.impersonatePresetId } : {}),
        ...(ui.impersonateConnectionId ? { impersonateConnectionId: ui.impersonateConnectionId } : {}),
        impersonateBlockAgents: ui.impersonateBlockAgents,
        ...(trimmedTemplate ? { impersonatePromptTemplate: trimmedTemplate } : {}),
      });
      return;
    }

    void generate({
      chatId: activeChatId,
      connectionId: null,
      userMessage: text,
    });
  };

  const handleReroll = async () => {
    if (!activeChatId || isStreaming || rerolling) return;
    setRerolling(true);
    try {
      await retryAgents(activeChatId, ["cyoa"]);
    } finally {
      setRerolling(false);
    }
  };

  const handleStartEdit = () => {
    setDrafts(choices.map((choice) => ({ ...choice })));
    setEditing(true);
  };

  const handleSaveEdit = async () => {
    if (!activeChatId || saving) return;
    const normalized: CyoaChoice[] = [];
    for (const draft of drafts) {
      const text = draft.text.trim();
      if (!text) continue;
      const label = draft.label.trim() || `Choice ${normalized.length + 1}`;
      normalized.push({ label, text });
    }

    if (normalized.length > 0) {
      setCyoaChoices(normalized, activeChatId);
    } else {
      clearCyoaChoices();
    }

    setSaving(true);
    try {
      if (persistedChoiceState?.messageId) {
        await updateMessageExtra.mutateAsync({
          messageId: persistedChoiceState.messageId,
          extra: { cyoaChoices: normalized },
        });
      }
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto my-3 w-full max-w-4xl px-4">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)]/85 p-3 shadow-lg backdrop-blur-md">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
            <Compass size="0.875rem" className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
            <span>What do you do next?</span>
          </div>
          <div className="flex items-center gap-1.5">
            {!editing && (
              <>
                <button
                  type="button"
                  onClick={handleStartEdit}
                  disabled={isStreaming || rerolling}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-50"
                >
                  <Pencil size="0.6875rem" aria-hidden="true" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleReroll()}
                  disabled={isStreaming || rerolling}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2 py-1 text-[0.6875rem] font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-50"
                >
                  {rerolling ? (
                    <Loader2 size="0.6875rem" className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw size="0.6875rem" aria-hidden="true" />
                  )}
                  <span>{rerolling ? "Rolling" : "Re-roll"}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {editing ? (
          <div className="space-y-2.5">
            {drafts.map((draft, idx) => (
              <div
                key={idx}
                className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/30 p-2.5"
              >
                <input
                  type="text"
                  value={draft.label}
                  placeholder={`Choice ${idx + 1}`}
                  aria-label={`Choice ${idx + 1} label`}
                  onChange={(event) =>
                    setDrafts((prev) =>
                      prev.map((item, itemIdx) => (itemIdx === idx ? { ...item, label: event.target.value } : item)),
                    )
                  }
                  className="w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs font-semibold text-[var(--foreground)] outline-none focus:border-[var(--primary)]/60"
                />
                <textarea
                  rows={2}
                  value={draft.text}
                  placeholder="Action text..."
                  aria-label={`Choice ${idx + 1} text`}
                  onChange={(event) =>
                    setDrafts((prev) =>
                      prev.map((item, itemIdx) => (itemIdx === idx ? { ...item, text: event.target.value } : item)),
                    )
                  }
                  className="w-full resize-y rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] outline-none focus:border-[var(--primary)]/60"
                />
              </div>
            ))}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditing(false)}
                disabled={saving}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)] disabled:opacity-50"
              >
                <X size="0.75rem" aria-hidden="true" />
                <span>Cancel</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEdit()}
                disabled={saving}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 size="0.75rem" className="animate-spin" aria-hidden="true" />
                ) : (
                  <Check size="0.75rem" aria-hidden="true" />
                )}
                <span>Save Choices</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {choices.map((choice, idx) => (
              <button
                key={`${choice.label}-${idx}`}
                type="button"
                onClick={() => handleSelectChoice(choice.text)}
                disabled={isStreaming || rerolling}
                className={cn(
                  "flex flex-col gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/35 px-3 py-2 text-left transition-colors hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/10 disabled:opacity-50",
                )}
              >
                <span className="text-xs font-semibold text-[var(--foreground)]">{choice.label}</span>
                <span className="text-[0.6875rem] leading-snug text-[var(--muted-foreground)]">{choice.text}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
