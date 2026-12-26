import { Terminal } from "lucide-react";
import { GoogleAiPlanAuthCard } from "../GoogleAiPlanAuthCard";

interface LocalAuthHelpCardsProps {
  isClaudeSubscriptionProvider: boolean;
  usesLocalChatGptAuth: boolean;
  isGoogleAiPlanProvider: boolean;
  usesCodexSubscriptionImagegen: boolean;
}

export function LocalAuthHelpCards({
  isClaudeSubscriptionProvider,
  usesLocalChatGptAuth,
  isGoogleAiPlanProvider,
  usesCodexSubscriptionImagegen,
}: LocalAuthHelpCardsProps) {
  if (isGoogleAiPlanProvider) {
    return <GoogleAiPlanAuthCard />;
  }

  if (isClaudeSubscriptionProvider) {
    return (
      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3 text-xs">
        <div className="flex items-center gap-2 font-medium text-[var(--foreground)]">
          <Terminal size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />
          <span>Claude Code prerequisites</span>
        </div>
        <p className="leading-relaxed text-[var(--muted-foreground)]">
          Install Claude Code and sign in on the machine running De-Koi so this connection can use your Claude
          subscription without an API key:
        </p>
        <pre className="overflow-x-auto rounded-lg bg-[var(--background)] px-2.5 py-2 font-mono text-[0.6875rem] text-[var(--foreground)]">
          {"npm i -g @anthropic-ai/claude-code\nclaude login"}
        </pre>
      </div>
    );
  }

  if (usesLocalChatGptAuth) {
    return (
      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3 text-xs">
        <div className="flex items-center gap-2 font-medium text-[var(--foreground)]">
          <Terminal size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />
          <span>Codex CLI prerequisites</span>
        </div>
        <p className="leading-relaxed text-[var(--muted-foreground)]">
          Install the Codex CLI and sign in with your ChatGPT account on the machine running De-Koi. De-Koi reads your
          local Codex <code className="font-mono text-[0.6875rem]">auth.json</code> credential file automatically.
        </p>
        <pre className="overflow-x-auto rounded-lg bg-[var(--background)] px-2.5 py-2 font-mono text-[0.6875rem] text-[var(--foreground)]">
          {"npm i -g @openai/codex\ncodex login"}
        </pre>
      </div>
    );
  }

  if (usesCodexSubscriptionImagegen) {
    return (
      <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3 text-xs">
        <div className="flex items-center gap-2 font-medium text-[var(--foreground)]">
          <Terminal size="0.875rem" className="text-[var(--primary)]" aria-hidden="true" />
          <span>Codex CLI server prerequisites</span>
        </div>
        <p className="leading-relaxed text-[var(--muted-foreground)]">
          Run <code className="font-mono text-[0.6875rem]">codex login</code> on the De-Koi server so image generation
          can use your Codex subscription. For Pi or Docker deployments, persist credentials with{" "}
          <code className="font-mono text-[0.6875rem]">CODEX_HOME=/root/.codex</code>.
        </p>
      </div>
    );
  }

  return null;
}
