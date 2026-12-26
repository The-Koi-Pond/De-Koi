import type { ReactNode } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  PlugZap,
} from "lucide-react";
import type { ClaudeSubscriptionDiagnosis, ConnectionTestResult } from "../../../../catalog/connections";
import { cn } from "../../../../../shared/lib/utils";

export interface MessageTestState {
  success: boolean;
  response?: string;
  latencyMs?: number;
  error?: string;
}

export interface ImageTestState {
  success: boolean;
  base64?: string | null;
  mimeType?: string | null;
  latencyMs?: number;
  prompt?: string;
  error?: string;
}

interface ConnectionTestsSectionProps {
  isImageProvider: boolean;
  isClaudeSubscriptionProvider: boolean;
  showsConnectionTest: boolean;
  hasModel: boolean;
  testConnectionPending: boolean;
  testMessagePending: boolean;
  testImagePending: boolean;
  diagnosePending: boolean;
  testConnectionResult: ConnectionTestResult | null;
  testMessageResult: MessageTestState | null;
  testImageResult: ImageTestState | null;
  diagnoseResult: (ClaudeSubscriptionDiagnosis & { error?: string }) | null;
  onTestConnection: () => void;
  onTestMessage: () => void;
  onTestImage: () => void;
  onDiagnoseRouting: () => void;
}

function TestResultCard({
  tone,
  title,
  latencyMs,
  children,
}: {
  tone: "success" | "warning" | "error";
  title: string;
  latencyMs?: number;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2.5 text-xs",
        tone === "success" && "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
        tone === "warning" && "border-amber-500/40 bg-amber-500/10 text-amber-200",
        tone === "error" && "border-[var(--destructive)]/40 bg-[var(--destructive)]/10 text-[var(--destructive)]",
      )}
    >
      <div className="flex items-center justify-between gap-2 font-medium">
        <span className="flex items-center gap-1.5">
          {tone === "success" && (
            <CheckCircle2 size="0.875rem" className="shrink-0 text-emerald-400" aria-hidden="true" />
          )}
          {tone === "warning" && (
            <AlertTriangle size="0.875rem" className="shrink-0 text-amber-400" aria-hidden="true" />
          )}
          {tone === "error" && <AlertCircle size="0.875rem" className="shrink-0" aria-hidden="true" />}
          <span>{title}</span>
        </span>
        {typeof latencyMs === "number" && latencyMs > 0 && (
          <span className="shrink-0 font-mono text-[0.6875rem] opacity-80">{latencyMs} ms</span>
        )}
      </div>
      {children && <div className="mt-1.5 space-y-1.5 text-[0.75rem] opacity-95">{children}</div>}
    </div>
  );
}

export function ConnectionTestsSection({
  isImageProvider,
  isClaudeSubscriptionProvider,
  showsConnectionTest,
  hasModel,
  testConnectionPending,
  testMessagePending,
  testImagePending,
  diagnosePending,
  testConnectionResult,
  testMessageResult,
  testImageResult,
  diagnoseResult,
  onTestConnection,
  onTestMessage,
  onTestImage,
  onDiagnoseRouting,
}: ConnectionTestsSectionProps) {
  return (
    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--card)]/70 p-4">
      <div className="space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
          Connection Tests
        </h3>
        <p className="text-xs text-[var(--muted-foreground)]">
          Unsaved changes are saved automatically before running a test.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {showsConnectionTest && (
          <button
            type="button"
            disabled={testConnectionPending}
            onClick={onTestConnection}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
          >
            {testConnectionPending ? (
              <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <PlugZap size="0.8125rem" aria-hidden="true" />
            )}
            Test Connection
          </button>
        )}

        {!isImageProvider && (
          <button
            type="button"
            disabled={testMessagePending || !hasModel}
            onClick={onTestMessage}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
          >
            {testMessagePending ? (
              <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <MessageSquare size="0.8125rem" aria-hidden="true" />
            )}
            Send Test Message
          </button>
        )}

        {isImageProvider && (
          <button
            type="button"
            disabled={testImagePending}
            onClick={onTestImage}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
          >
            {testImagePending ? (
              <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <ImageIcon size="0.8125rem" aria-hidden="true" />
            )}
            Test Image
          </button>
        )}

        {isClaudeSubscriptionProvider && (
          <button
            type="button"
            disabled={diagnosePending || !hasModel}
            onClick={onDiagnoseRouting}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--secondary)]/60 px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--accent)] disabled:opacity-50"
          >
            {diagnosePending ? (
              <Loader2 size="0.8125rem" className="animate-spin" aria-hidden="true" />
            ) : (
              <Activity size="0.8125rem" aria-hidden="true" />
            )}
            Diagnose Routing
          </button>
        )}
      </div>

      {testConnectionResult && (
        <TestResultCard
          tone={!testConnectionResult.success ? "error" : testConnectionResult.warning ? "warning" : "success"}
          title={
            testConnectionResult.success
              ? testConnectionResult.warning
                ? "Connected with warning"
                : "Connection succeeded"
              : "Connection failed"
          }
          latencyMs={testConnectionResult.latencyMs}
        >
          <p>{testConnectionResult.message || testConnectionResult.error}</p>
        </TestResultCard>
      )}

      {testMessageResult && (
        <TestResultCard
          tone={testMessageResult.success ? "success" : "error"}
          title={testMessageResult.success ? "Test message succeeded" : "Test message failed"}
          latencyMs={testMessageResult.latencyMs}
        >
          <p className="whitespace-pre-wrap break-words">
            {testMessageResult.success ? testMessageResult.response : testMessageResult.error}
          </p>
        </TestResultCard>
      )}

      {testImageResult && (
        <TestResultCard
          tone={testImageResult.success ? "success" : "error"}
          title={testImageResult.success ? "Test image generated" : "Test image failed"}
          latencyMs={testImageResult.latencyMs}
        >
          {testImageResult.error && <p>{testImageResult.error}</p>}
          {testImageResult.base64 && (
            <img
              src={`data:${testImageResult.mimeType || "image/png"};base64,${testImageResult.base64}`}
              alt={testImageResult.prompt || "Generated test preview"}
              className="mt-1 max-h-64 rounded-lg border border-[var(--border)] object-contain"
            />
          )}
        </TestResultCard>
      )}

      {diagnoseResult && (
        <TestResultCard
          tone={!diagnoseResult.success ? "error" : diagnoseResult.downgraded ? "warning" : "success"}
          title={
            !diagnoseResult.success
              ? "Routing diagnosis failed"
              : diagnoseResult.downgraded
                ? "Model routing was downgraded"
                : "Claude routing diagnosis"
          }
          latencyMs={diagnoseResult.latencyMs}
        >
          {diagnoseResult.error ? (
            <p>{diagnoseResult.error}</p>
          ) : (
            <div className="space-y-1">
              <p>
                Requested model: <code className="font-mono">{diagnoseResult.requestedModel}</code>
              </p>
              <p>
                Billed models:{" "}
                <code className="font-mono">
                  {diagnoseResult.modelsBilled.length > 0 ? diagnoseResult.modelsBilled.join(", ") : "None reported"}
                </code>
              </p>
              {diagnoseResult.fastModeState && (
                <p>
                  Fast mode state: <code className="font-mono">{diagnoseResult.fastModeState}</code>
                </p>
              )}
              {diagnoseResult.downgraded && (
                <p className="font-medium text-amber-300">
                  Warning: Claude Code billed a different model than requested.
                </p>
              )}
              {diagnoseResult.response && (
                <p className="whitespace-pre-wrap break-words rounded bg-black/20 p-2 font-mono text-[0.6875rem]">
                  {diagnoseResult.response}
                </p>
              )}
            </div>
          )}
        </TestResultCard>
      )}
    </div>
  );
}
