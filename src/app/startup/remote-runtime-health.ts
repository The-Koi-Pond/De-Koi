import { useEffect } from "react";
import { toast } from "sonner";

import { checkRemoteRuntimeHealth, sameOriginRemoteRuntimeUrl } from "../../shared/api/remote-runtime";
import { recordClientDiagnostic } from "../../shared/lib/client-diagnostics";
import { toUserMessage } from "../../shared/lib/error-message";
import { useUIStore } from "../../shared/stores/ui.store";

export function useRemoteRuntimeStartupHealthCheck() {
  useEffect(() => {
    const controller = new AbortController();

    const timerId = window.setTimeout(() => {
      void (async () => {
        const configured = useUIStore.getState().remoteRuntimeUrl.trim();
        const sameOriginCandidate = configured ? "" : sameOriginRemoteRuntimeUrl();
        const url = configured || sameOriginCandidate;
        if (!url) return;

        try {
          const result = await checkRemoteRuntimeHealth(url, { signal: controller.signal });
          if (controller.signal.aborted) return;

          if (result.status === "ok") {
            if (sameOriginCandidate) {
              useUIStore.getState().setRemoteRuntimeUrl(sameOriginCandidate);
            }
            return;
          }

          if (result.status === "unconfigured" || Boolean(sameOriginCandidate)) {
            return;
          }

          recordClientDiagnostic({
            level: "warning",
            source: "remote-runtime-health",
            message: result.message,
            details: { status: result.status, url },
          });
          toast.warning(result.message);
        } catch (error) {
          if (controller.signal.aborted || Boolean(sameOriginCandidate)) return;
          const message = toUserMessage(error, {
            fallback: "Could not reach the configured De-Koi server.",
          });
          recordClientDiagnostic({
            level: "warning",
            source: "remote-runtime-health",
            message,
            details: { url },
          });
          toast.warning(message);
        }
      })();
    }, 0);

    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, []);
}
