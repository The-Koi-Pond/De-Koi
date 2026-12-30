import { isPatternSafe } from "../../shared/regex/regex-safety";

export type InterruptibleRegexRunner = (
  source: string,
  flags: string,
  text: string,
  timeoutMs: number,
) => boolean | Promise<boolean>;

const MAX_REGEX_TEXT_LENGTH = 100_000;
const DEFAULT_REGEX_TIMEOUT_MS = 50;
const WORKER_STARTUP_TIMEOUT_MS = 250;
const UNTIMED_FALLBACK_MAX_TEXT_LENGTH = 4_000;

const WORKER_SCRIPT = [
  "self.onmessage = function (event) {",
  "  try {",
  "    var data = event.data;",
  "    var regex = new RegExp(data.source, data.flags);",
  "    self.postMessage({ ok: true, matched: regex.test(data.text) });",
  "  } catch (_err) {",
  "    self.postMessage({ ok: false, matched: false });",
  "  }",
  "};",
  "self.postMessage({ ready: true });",
].join("\n");

let hostRegexRunner: InterruptibleRegexRunner | null = null;

export function registerHostRegexRunner(runner: InterruptibleRegexRunner | null): void {
  hostRegexRunner = runner;
}

function canUseWebWorker(): boolean {
  return (
    typeof Worker === "function" &&
    typeof Blob === "function" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof URL.revokeObjectURL === "function"
  );
}

function runRegexInWorker(source: string, flags: string, text: string, timeoutMs: number): Promise<boolean | null> {
  return new Promise<boolean | null>((resolve) => {
    let url: string | null = null;
    let worker: Worker | null = null;
    let startupTimer: ReturnType<typeof setTimeout> | null = null;
    let executionTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const finish = (value: boolean | null) => {
      if (settled) return;
      settled = true;
      if (startupTimer !== null) clearTimeout(startupTimer);
      if (executionTimer !== null) clearTimeout(executionTimer);
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore worker teardown errors.
        }
      }
      if (url) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore blob URL cleanup errors.
        }
      }
      resolve(value);
    };

    try {
      const blob = new Blob([WORKER_SCRIPT], { type: "text/javascript" });
      url = URL.createObjectURL(blob);
      worker = new Worker(url);
    } catch {
      finish(null);
      return;
    }

    startupTimer = setTimeout(() => {
      finish(false);
    }, WORKER_STARTUP_TIMEOUT_MS);

    worker.onmessage = (event: MessageEvent<{ ready?: boolean; ok?: boolean; matched?: boolean }>) => {
      const data = event.data;
      if (data?.ready) {
        if (startupTimer !== null) {
          clearTimeout(startupTimer);
          startupTimer = null;
        }
        executionTimer = setTimeout(() => {
          finish(false);
        }, timeoutMs);
        try {
          worker?.postMessage({ source, flags, text });
        } catch {
          finish(false);
        }
        return;
      }
      finish(Boolean(data?.ok && data?.matched));
    };

    worker.onerror = () => {
      finish(false);
    };
  });
}

export async function vmRegexExecutor(
  regex: RegExp,
  text: string,
  timeoutMs = DEFAULT_REGEX_TIMEOUT_MS,
): Promise<boolean> {
  if (typeof text !== "string" || text.length > MAX_REGEX_TEXT_LENGTH) {
    return false;
  }
  if (!isPatternSafe(regex.source)) {
    return false;
  }

  const safeFlags = regex.flags.replace(/[gy]/g, "");
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_REGEX_TIMEOUT_MS;

  if (canUseWebWorker()) {
    const workerResult = await runRegexInWorker(regex.source, safeFlags, text, effectiveTimeout);
    if (workerResult !== null) {
      return workerResult;
    }
  }

  if (hostRegexRunner) {
    try {
      return Boolean(await hostRegexRunner(regex.source, safeFlags, text, effectiveTimeout));
    } catch {
      return false;
    }
  }

  if (text.length > UNTIMED_FALLBACK_MAX_TEXT_LENGTH) {
    return false;
  }

  try {
    return new RegExp(regex.source, safeFlags).test(text);
  } catch {
    return false;
  }
}
