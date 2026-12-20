import { useEffect, useState } from "react";
import {
  connectionCommandApi,
  type GoogleAiPlanAuthStatus,
  type GoogleAiPlanLoginStart,
} from "../../../../shared/api/connection-command-api";
import { openExternalUrl } from "../../../../shared/api/external-link-api";
import { getErrorMessage } from "../../../../shared/lib/error-message";

export function GoogleAiPlanAuthCard() {
  const [status, setStatus] = useState<GoogleAiPlanAuthStatus | null>(null);
  const [login, setLogin] = useState<GoogleAiPlanLoginStart | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(getErrorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => setStatus(await connectionCommandApi.googleAiPlanAuthStatus());

  useEffect(() => {
    void refresh().catch((err) => setError(getErrorMessage(err, "Could not check Google sign-in.")));
  }, []);

  useEffect(() => {
    if (login?.mode !== "callback") return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const res = await connectionCommandApi.googleAiPlanLoginStatus(login.loginId);
        if (!active || res.status === "waiting") return;
        setLogin(null);
        if (res.status === "done") await refresh();
        else setError(res.error);
      } catch (err) {
        if (!active) return;
        setLogin(null);
        setError(getErrorMessage(err, "Google sign-in timed out."));
      }
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [login]);

  return (
    <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--secondary)]/60 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium text-[var(--foreground)]">
            {status?.connected
              ? `Signed in${status.email ? ` as ${status.email}` : ""}`
              : "Not signed in to Google AI Ultra"}
          </p>
          <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
            Shared across all Google AI Ultra connections on this server.
          </p>
        </div>
        {status?.connected ? (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await connectionCommandApi.googleAiPlanDisconnect();
                setLogin(null);
                await refresh();
              }, "Could not disconnect Google.")
            }
            className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 font-medium hover:bg-[var(--accent)] disabled:opacity-50"
          >
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const started = await connectionCommandApi.googleAiPlanLoginStart();
                setLogin(started);
                setCode("");
                await openExternalUrl(started.authUrl);
              }, "Could not start Google sign-in.")
            }
            className="rounded-lg bg-[var(--primary)] px-3 py-1.5 font-medium text-[var(--primary-foreground)] hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Starting…" : "Sign in with Google"}
          </button>
        )}
      </div>
      {login && (
        <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--background)]/70 p-2">
          <p className="text-[0.6875rem] text-[var(--muted-foreground)]">
            {login.mode === "code"
              ? "After approving, paste the redirected address bar URL below."
              : "Finish signing in on the Google tab."}{" "}
            <button type="button" onClick={() => void openExternalUrl(login.authUrl)} className="underline">
              Open link
            </button>
          </p>
          {login.mode === "code" && (
            <div className="flex gap-2">
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="http://127.0.0.1:1455/oauth2callback?code=..."
                className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs"
              />
              <button
                type="button"
                disabled={busy || !code.trim()}
                onClick={() =>
                  void run(async () => {
                    await connectionCommandApi.googleAiPlanLoginFinish(login.loginId, code.trim());
                    setLogin(null);
                    setCode("");
                    await refresh();
                  }, "Could not finish Google sign-in.")
                }
                className="rounded-lg bg-[var(--primary)] px-3 py-1 font-medium text-[var(--primary-foreground)] disabled:opacity-50"
              >
                Complete
              </button>
            </div>
          )}
        </div>
      )}
      {error && <p className="text-[0.6875rem] text-red-400">{error}</p>}
      {status?.notice && <p className="text-[0.625rem] text-[var(--muted-foreground)]">{status.notice}</p>}
    </div>
  );
}
