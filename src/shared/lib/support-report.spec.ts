// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const { openExternalUrlMock } = vi.hoisted(() => ({
  openExternalUrlMock: vi.fn(),
}));

vi.mock("../api/external-link-api", () => ({
  openExternalUrl: openExternalUrlMock,
}));

import { redactSensitiveValue } from "./sensitive-data-redaction";
import { buildBugReportUrl, buildSupportReportText, openBugReport } from "./support-report";

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value,
  });
}

describe("support report helpers", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    openExternalUrlMock.mockReset();
    setClipboard(undefined);
  });

  it("builds a short bug-report URL skeleton without embedding the full report payload", () => {
    const url = buildBugReportUrl({
      source: "health-diagnostics",
      appVersion: "1.6.1",
      platform: {
        os: "Windows",
        userAgent: "Mozilla/5.0 Windows",
        language: "en-US",
      },
      reportText: "x".repeat(2000),
    });

    expect(url).toContain("https://github.com/The-Koi-Pond/De-Koi/issues/new?");
    const parsed = new URL(url);
    expect(parsed.searchParams.get("title")).toBe("[Bug]: ");
    const body = parsed.searchParams.get("body") ?? "";
    expect(body).toContain("Paste the copied report below");
    expect(body).toContain("App version: 1.6.1");
    expect(body).toContain("Source: health-diagnostics");
    expect(body).toContain("OS: Windows");
    expect(url).not.toContain("x".repeat(100));
    expect(url.length).toBeLessThan(1200);
  });

  it("adds app version and platform details to copied crash reports", () => {
    const report = buildSupportReportText({
      source: "crash-screen",
      appVersion: "1.6.1",
      platform: {
        os: "macOS",
        userAgent: "Mozilla/5.0 Mac",
        language: "en-US",
      },
      reportText: "Error: render failed",
    });

    expect(report).toContain("De-Koi support report");
    expect(report).toContain("Source: crash-screen");
    expect(report).toContain("App version: 1.6.1");
    expect(report).toContain("OS: macOS");
    expect(report).toContain("Error: render failed");
  });

  it("falls back to a manual copy prompt when clipboard is unavailable", async () => {
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("");

    const url = await openBugReport({
      source: "query-error",
      appVersion: "1.6.1",
      platform: {
        os: "Windows",
        userAgent: "Mozilla/5.0 Windows",
        language: "en-US",
      },
      reportText: "Fetch failed",
    });

    expect(promptSpy).toHaveBeenCalledWith(
      "Clipboard is unavailable. Copy this De-Koi support report before submitting:",
      expect.stringContaining("Fetch failed"),
    );
    expect(openExternalUrlMock).toHaveBeenCalledWith(url);
    expect(url).toContain("https://github.com/The-Koi-Pond/De-Koi/issues/new?");
  });
  it("embeds the report in the issue body when no manual copy surface exists", async () => {
    Object.defineProperty(window, "prompt", {
      configurable: true,
      value: undefined,
    });

    const url = await openBugReport({
      source: "query-error",
      appVersion: "1.6.1",
      platform: {
        os: "Windows",
        userAgent: "Mozilla/5.0 Windows",
        language: "en-US",
      },
      reportText: "Fetch failed",
    });

    const body = new URL(url).searchParams.get("body") ?? "";
    expect(body).toContain("could not be copied automatically");
    expect(body).toContain("Fetch failed");
    expect(openExternalUrlMock).toHaveBeenCalledWith(url);
  });

  it("redacts bearer tokens, webhook URLs, provider keys, and JWTs from support reports", () => {
    const fakeJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.c2lnbmF0dXJlMTIzNDU2";
    const rawReport = [
      "Authorization: Bearer supersecretbearertoken12345",
      "standalone Bearer anothersecretvalue12345",
      "https://discord.com/api/webhooks/123456789/supersecrettoken",
      "sk-test1234567890abcdef1234",
      "AIzaSyTestKey1234567890abcdef",
      fakeJwt,
    ].join("\n");

    const report = buildSupportReportText({
      source: "health-diagnostics",
      appVersion: "1.15.0",
      platform: {
        os: "Windows",
        userAgent: "Mozilla/5.0 Windows",
        language: "en-US",
      },
      reportText: rawReport,
    });

    for (const leaked of [
      "supersecretbearertoken12345",
      "anothersecretvalue12345",
      "123456789/supersecrettoken",
      "sk-test1234567890abcdef1234",
      "AIzaSyTestKey1234567890abcdef",
      fakeJwt,
    ]) {
      expect(report).not.toContain(leaked);
    }

    const redacted = redactSensitiveValue({
      webhookUrl: "https://discord.com/api/webhooks/12345/secret",
      nested: "Authorization: Basic dXNlcjpwYXNzMTIzNDU2",
    }) as Record<string, string>;
    expect(redacted.webhookUrl).toBe("[redacted]");
    expect(redacted.nested).not.toContain("dXNlcjpwYXNzMTIzNDU2");
  });
});
