import { describe, expect, it, vi } from "vitest";
import {
  compactDekiHistory,
  createDekiSession,
  dekiContextMessages,
  dekiSessionMessageCount,
  EMPTY_DEKI_COMPACTION,
  getActiveDekiSession,
  isDekiResetCommand,
} from "../engine/deki/deki-history";
import {
  bindDeferredRunnerCallerContext,
  RUNNER_CALLER_ADMIN_HEADER,
  runWithRunnerCallerContext,
} from "./caller-context";
import { isAllowedPushEndpointUrl } from "./web-push";

describe("TB-3b golden regressions", () => {
  it("manages Deki sessions, reset commands, context slicing, and compaction", async () => {
    expect(isDekiResetCommand(" /ReSeT ")).toBe(true);
    expect(isDekiResetCommand("/reset now")).toBe(false);

    const summaryOnly = {
      ...createDekiSession({ id: "s1", title: "   ", now: "2026-04-01T00:00:00.000Z" }),
      messageCount: 12,
    };
    expect(summaryOnly.title).toBe("New Deki Chat");
    expect(dekiSessionMessageCount(summaryOnly)).toBe(12);

    const messages = Array.from({ length: 24 }, (_, index) => ({
      id: `m-${index}`,
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${index}: ${"x".repeat(600)}`,
      createdAt: `2026-04-01T00:${String(index).padStart(2, "0")}:00.000Z`,
    }));

    const session = createDekiSession({ id: "s2", title: "Work", messages });
    expect(dekiSessionMessageCount(session)).toBe(24);
    expect(getActiveDekiSession({ activeSessionId: "missing", sessions: [summaryOnly, session] }).id).toBe("s1");

    const llm = {
      complete: vi.fn().mockResolvedValue("<think>hidden</think>\n```markdown\nKey facts preserved.\n```"),
    };
    const compacted = await compactDekiHistory({
      messages,
      compaction: EMPTY_DEKI_COMPACTION,
      connection: { id: "c1", model: "test", maxContext: 4000 },
      llm: llm as never,
    });
    expect(compacted.compacted).toBe(true);
    expect(compacted.compaction.compactedSummary).toBe("Key facts preserved.");
    expect(compacted.compaction.compactedThroughMessageId).toBeTruthy();

    const remaining = dekiContextMessages(messages, compacted.compaction);
    expect(remaining.length).toBeGreaterThanOrEqual(16);
    expect(remaining.length).toBeLessThan(messages.length);
  });

  it("propagates caller admin headers and scrubs admin secrets on deferred callbacks", async () => {
    const seen: Array<{ url: string; headers: Headers }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        url: typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
        headers: new Headers(init?.headers),
      });
      return new Response("ok");
    }) as typeof fetch;

    try {
      await runWithRunnerCallerContext(
        { runtimeOrigin: "http://de-koi-server:8787", callerIsAdmin: false, adminSecret: "secret-should-drop" },
        async () => {
          await fetch("http://de-koi-server:8787/api/invoke", {
            headers: { "x-admin-secret": "forged" },
          });
          await fetch("https://example.com/other", {
            headers: { "x-admin-secret": "keep-off-origin" },
          });
        },
      );

      let deferredCallback: (() => void) | null = null;
      runWithRunnerCallerContext(
        { runtimeOrigin: "http://de-koi-server:8787", callerIsAdmin: true, adminSecret: "top-secret" },
        () => {
          deferredCallback = bindDeferredRunnerCallerContext(() => {
            void fetch("http://de-koi-server:8787/api/invoke");
          });
        },
      );
      deferredCallback!();
      await Promise.resolve();
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(seen[0]?.headers.get(RUNNER_CALLER_ADMIN_HEADER)).toBe("0");
    expect(seen[0]?.headers.get("x-admin-secret")).toBeNull();
    expect(seen[1]?.headers.get(RUNNER_CALLER_ADMIN_HEADER)).toBeNull();
    expect(seen[1]?.headers.get("x-admin-secret")).toBe("keep-off-origin");
    expect(seen[2]?.headers.get(RUNNER_CALLER_ADMIN_HEADER)).toBeNull();
    expect(seen[2]?.headers.get("x-admin-secret")).toBeNull();
  });

  it("blocks private, local, credentialed, and non-HTTPS push endpoints", () => {
    expect(isAllowedPushEndpointUrl("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpointUrl("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpointUrl("https://user:pass@fcm.googleapis.com/push")).toBe(false);
    expect(isAllowedPushEndpointUrl("https://localhost/push")).toBe(false);
    expect(isAllowedPushEndpointUrl("https://127.0.0.1/push")).toBe(false);
    expect(isAllowedPushEndpointUrl("https://[::ffff:127.0.0.1]/push")).toBe(false);
    expect(isAllowedPushEndpointUrl("https://[fc00::1]/push")).toBe(false);
  });
});
