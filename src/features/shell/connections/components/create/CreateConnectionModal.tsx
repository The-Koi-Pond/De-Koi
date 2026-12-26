import { useState, type KeyboardEvent } from "react";
import { Link } from "lucide-react";
import { toast } from "sonner";
import { MODEL_LISTS } from "../../../../../engine/contracts/constants/model-lists";
import { PROVIDERS, isTauriRuntimeProvider } from "../../../../../engine/contracts/constants/providers";
import type { APIProvider } from "../../../../../engine/contracts/types/connection";
import { Modal } from "../../../../../shared/components/ui/Modal";
import { toUserMessage } from "../../../../../shared/lib/error-message";
import { cn } from "../../../../../shared/lib/utils";
import { useUIStore } from "../../../../../shared/stores/ui.store";
import { useCreateConnection } from "../../../../catalog/connections";
import { PROVIDER_HINTS, defaultConnectionName, nextScreenNote } from "../../lib/provider-hints";

const AVAILABLE_PROVIDERS = (Object.entries(PROVIDERS) as [APIProvider, (typeof PROVIDERS)[APIProvider]][]).filter(
  ([key]) => isTauriRuntimeProvider(key),
);

interface CreateConnectionModalProps {
  open: boolean;
  onClose: () => void;
}

export function CreateConnectionModal({ open, onClose }: CreateConnectionModalProps) {
  const [name, setName] = useState("");
  const [provider, setProvider] = useState<APIProvider | null>(null);
  const createConnection = useCreateConnection();
  const openConnectionDetail = useUIStore((state) => state.openConnectionDetail);

  const resetAndClose = () => {
    setName("");
    setProvider(null);
    onClose();
  };

  const handleCreate = async () => {
    if (!provider || createConnection.isPending) return;
    const providerDef = PROVIDERS[provider];
    const connectionName = defaultConnectionName(providerDef?.name ?? provider, name);
    const defaultModel = provider === "custom" ? undefined : MODEL_LISTS[provider]?.[0];

    try {
      const result = await createConnection.mutateAsync({
        name: connectionName,
        provider,
        baseUrl: providerDef?.defaultBaseUrl ?? "",
        apiKey: "",
        model: defaultModel?.id ?? "",
        maxContext: defaultModel?.context || 128000,
      });
      resetAndClose();
      const createdId = (result as { id?: string } | null)?.id;
      if (createdId) {
        openConnectionDetail(createdId);
      }
    } catch (error) {
      toast.error(toUserMessage(error, { fallback: "Couldn't create connection. Try again." }));
    }
  };

  const handleNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && provider) {
      event.preventDefault();
      void handleCreate();
    }
  };

  const selectedHint = provider
    ? [
        PROVIDER_HINTS[provider],
        provider === "xai"
          ? "Creates an xAI connection prefilled with Grok 4.3 and https://api.x.ai/v1."
          : nextScreenNote(provider),
      ]
        .filter(Boolean)
        .join(" ")
    : "Pick one. Got a link and a key from someone? Pick Custom.";

  return (
    <Modal open={open} onClose={resetAndClose} title="Create Connection" width="max-w-lg">
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/50 px-3.5 py-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)]/15 text-[var(--primary)]">
            <Link size="1rem" aria-hidden="true" />
          </div>
          <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">
            A connection links De-Koi to an AI service so your characters can reply.
          </p>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[var(--foreground)]">Name (optional)</span>
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={handleNameKeyDown}
            placeholder={(provider && PROVIDERS[provider]?.name) || "My connection"}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-2 focus:ring-[var(--ring)]"
          />
        </label>

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-[var(--foreground)]">Where does your AI come from?</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {AVAILABLE_PROVIDERS.map(([key, info]) => {
              const selected = provider === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setProvider(key)}
                  className={cn(
                    "flex flex-col items-start justify-center rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors",
                    selected
                      ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--foreground)] ring-1 ring-[var(--primary)]"
                      : "border-[var(--border)] bg-[var(--secondary)]/40 text-[var(--foreground)] hover:bg-[var(--accent)]",
                  )}
                >
                  <span>{info.name}</span>
                  {key === "custom" && (
                    <span className="mt-0.5 text-[0.6875rem] font-normal text-[var(--muted-foreground)]">
                      A server address someone gave you
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-xs leading-relaxed text-[var(--muted-foreground)]">{selectedHint}</p>
        </div>

        <div className="sticky bottom-0 -mx-5 -mb-4 flex items-center justify-end gap-2 border-t border-[var(--border)]/40 bg-[var(--card)] px-5 py-3">
          <button
            type="button"
            onClick={resetAndClose}
            className="rounded-lg px-3.5 py-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={createConnection.isPending || !provider}
            onClick={() => void handleCreate()}
            className="rounded-lg bg-[var(--primary)] px-4 py-2 text-xs font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Create
          </button>
        </div>
      </div>
    </Modal>
  );
}
