import { Languages } from "lucide-react";
import { HelpTooltip } from "../../../../../../shared/components/ui/HelpTooltip";
import { metadataString, metadataTranslationProvider } from "../../lib/chat-settings-metadata";
import { ChatSettingsSection as Section } from "../settings/ChatSettingsSections";
import { ToggleRow } from "./ToggleRow";

interface TranslationSectionProps {
  metadata: Record<string, unknown>;
  textConnectionsList: Array<{ id: string; name: string }>;
  onMetadataPatch: (patch: Record<string, unknown>) => void;
}

export function TranslationSection({ metadata, textConnectionsList, onMetadataPatch }: TranslationSectionProps) {
  const provider = metadataTranslationProvider(metadata.translationProvider);
  const targetLang = metadataString(metadata.translationTargetLang, "en");
  const translationConnectionId = metadataString(metadata.translationConnectionId);
  const deeplApiKey = metadataString(metadata.translationDeeplApiKey);
  const deeplxUrl = metadataString(metadata.translationDeeplxUrl);

  const autoTranslate = metadata.autoTranslate === true;
  const translateInput = metadata.translateInput === true;
  const showInputTranslateButton = metadata.showInputTranslateButton === true;

  const targetLangTooltip =
    provider === "ai"
      ? "Enter a language name such as English, Japanese, or Spanish."
      : "Enter an ISO language code such as en, ja, es, or fr.";

  return (
    <Section
      label="Translation"
      icon={<Languages size="0.875rem" />}
      help="Translate incoming replies or outgoing messages using a translation service or AI connection."
    >
      <div className="space-y-3">
        <label className="block space-y-1">
          <span className="block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Provider</span>
          <select
            value={provider}
            onChange={(event) => onMetadataPatch({ translationProvider: event.target.value })}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
          >
            <option value="google">Google Translate</option>
            <option value="deepl">DeepL API</option>
            <option value="deeplx">DeepLX (self-hosted)</option>
            <option value="ai">AI (via connection)</option>
          </select>
        </label>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="chat-settings-translation-target-lang"
              className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]"
            >
              Target Language
            </label>
            <HelpTooltip text={targetLangTooltip} side="left" />
          </div>
          <input
            id="chat-settings-translation-target-lang"
            type="text"
            value={targetLang}
            onChange={(event) => onMetadataPatch({ translationTargetLang: event.target.value })}
            placeholder={provider === "ai" ? "English" : "en"}
            className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
          />
        </div>

        {provider === "ai" && (
          <label className="block space-y-1">
            <span className="block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">Connection</span>
            <select
              value={translationConnectionId}
              onChange={(event) => onMetadataPatch({ translationConnectionId: event.target.value || undefined })}
              className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
            >
              <option value="">Use chat connection</option>
              {textConnectionsList.map((conn) => (
                <option key={conn.id} value={conn.id}>
                  {conn.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {provider === "deepl" && (
          <label className="block space-y-1">
            <span className="block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">DeepL API Key</span>
            <input
              type="password"
              value={deeplApiKey}
              onChange={(event) => onMetadataPatch({ translationDeeplApiKey: event.target.value })}
              placeholder="Enter DeepL API key"
              className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
            />
          </label>
        )}

        {provider === "deeplx" && (
          <label className="block space-y-1">
            <span className="block text-[0.6875rem] font-medium text-[var(--muted-foreground)]">DeepLX URL</span>
            <input
              type="text"
              value={deeplxUrl}
              onChange={(event) => onMetadataPatch({ translationDeeplxUrl: event.target.value })}
              placeholder="http://localhost:1188/translate"
              className="w-full rounded-lg bg-[var(--secondary)] px-3 py-2 text-xs outline-none ring-1 ring-transparent transition-shadow focus:ring-[var(--primary)]/40"
            />
          </label>
        )}

        <div className="space-y-2">
          <ToggleRow
            label="Auto-Translate Responses"
            checked={autoTranslate}
            onToggle={() => onMetadataPatch({ autoTranslate: !autoTranslate })}
          />
          <ToggleRow
            label="Translate My Messages"
            checked={translateInput}
            onToggle={() => onMetadataPatch({ translateInput: !translateInput })}
          />
          <ToggleRow
            label="Show Draft Translate Button"
            checked={showInputTranslateButton}
            onToggle={() => onMetadataPatch({ showInputTranslateButton: !showInputTranslateButton })}
          />
        </div>
      </div>
    </Section>
  );
}
