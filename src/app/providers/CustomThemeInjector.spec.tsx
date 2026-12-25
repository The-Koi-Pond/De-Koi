import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomThemeInjector } from "./CustomThemeInjector";
import { extensionConsentFingerprint, extensionDeviceConsentStore } from "../../shared/lib/extension-device-consent";
import { currentRuntimeConsentScope } from "../../shared/api/customization-api";
import { executeCustomExtensionJavaScript } from "./extension-runtime";

const settingsData = vi.hoisted(() => ({
  themes: [] as Array<Record<string, unknown>> | undefined,
  extensions: [] as Array<Record<string, unknown>> | undefined,
}));

vi.mock("../../features/shell/settings/customization", () => ({
  useThemes: () => ({ data: settingsData.themes }),
  useExtensions: () => ({ data: settingsData.extensions }),
}));

vi.mock("./extension-runtime", () => ({
  executeCustomExtensionJavaScript: vi.fn(() => ({ cleanup: vi.fn() })),
}));

describe("CustomThemeInjector", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    settingsData.themes = [];
    settingsData.extensions = [];
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => root.unmount());
    document.getElementById("marinara-custom-theme")?.remove();
    container.remove();
    document.querySelectorAll('style[id^="marinara-ext-"]').forEach((element) => element.remove());
  });

  it("does not inject oversized stored theme CSS", () => {
    settingsData.themes = [
      {
        id: "oversized",
        name: "Oversized",
        css: "x".repeat(256 * 1024 + 1),
        isActive: true,
      },
    ];

    act(() => root.render(<CustomThemeInjector />));

    expect(document.getElementById("marinara-custom-theme")).toBeNull();
  });

  it("settles when customization storage has no query data", async () => {
    settingsData.themes = undefined;
    settingsData.extensions = undefined;

    await act(async () => {
      root.render(<CustomThemeInjector />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.getElementById("marinara-custom-theme")).toBeNull();
  });

  it.each([null, undefined, "", { nested: "css" }])("does not inject malformed stored theme CSS: %s", (css) => {
    settingsData.themes = [{ id: "malformed", name: "Malformed", css, isActive: true }];

    act(() => root.render(<CustomThemeInjector />));

    expect(document.getElementById("marinara-custom-theme")).toBeNull();
  });

  it("requires matching device-local consent before injecting extension CSS", async () => {
    const extension = {
      id: "local-consent",
      name: "Local consent",
      description: "",
      css: ".local-consent { color: teal; }",
      enabled: true,
      installedAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    settingsData.extensions = [extension];

    await act(async () => {
      root.render(<CustomThemeInjector />);
      await Promise.resolve();
    });
    expect(document.getElementById("marinara-ext-local-consent")).toBeNull();

    extensionDeviceConsentStore.grant(
      currentRuntimeConsentScope(),
      extension.id,
      await extensionConsentFingerprint(extension as never),
      { css: true, javascript: false },
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(document.getElementById("marinara-ext-local-consent")?.textContent).toContain("color: teal");
    });
  });

  // Label each case: a %s name would print the 256 KiB string into every log line for this
  // test, and GitHub's runner spends minutes ingesting each one.
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["object", { nested: "css" }],
    ["oversized string", "x".repeat(256 * 1024 + 1)],
  ])("does not inject malformed or oversized extension CSS: %s", async (_label, css) => {
    const extension = {
      id: "invalid-css",
      name: "Invalid CSS",
      description: "",
      css,
      enabled: true,
      installedAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    settingsData.extensions = [extension];
    extensionDeviceConsentStore.grant(
      currentRuntimeConsentScope(),
      extension.id,
      await extensionConsentFingerprint(extension as never),
      { css: true, javascript: false },
    );

    await act(async () => {
      root.render(<CustomThemeInjector />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.getElementById("marinara-ext-invalid-css")).toBeNull();
  });

  it("stops executing JavaScript when an activated extension becomes incompatible", async () => {
    const extension = {
      id: "compatibility-change",
      name: "Compatibility change",
      description: "",
      js: "console.log('compatible')",
      enabled: true,
      compatibility: { deKoi: "*" },
      installedAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    settingsData.extensions = [extension];
    extensionDeviceConsentStore.grant(
      currentRuntimeConsentScope(),
      extension.id,
      await extensionConsentFingerprint(extension as never),
      { css: false, javascript: true },
    );

    await act(async () => {
      root.render(<CustomThemeInjector />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(executeCustomExtensionJavaScript).toHaveBeenCalledTimes(1));

    settingsData.extensions = [{ ...extension, compatibility: { deKoi: ">=2.0.0" } }];
    await act(async () => {
      root.render(<CustomThemeInjector />);
      await Promise.resolve();
    });

    expect(executeCustomExtensionJavaScript).toHaveBeenCalledTimes(1);
  });

  it("does not execute unconsented updated extension JS or CSS before async fingerprint verification completes", async () => {
    const extension = {
      id: "mutated-ext",
      name: "Mutated extension",
      description: "",
      css: ".v1 { color: teal; }",
      js: "console.log('v1')",
      enabled: true,
      installedAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    settingsData.extensions = [extension];
    extensionDeviceConsentStore.grant(
      currentRuntimeConsentScope(),
      extension.id,
      await extensionConsentFingerprint(extension as never),
      { css: true, javascript: true },
    );

    await act(async () => {
      root.render(<CustomThemeInjector />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(executeCustomExtensionJavaScript).toHaveBeenCalledTimes(1));
    expect(document.getElementById("marinara-ext-mutated-ext")?.textContent).toContain("color: teal");

    const updatedExtension = {
      ...extension,
      css: ".v2 { color: red; }",
      js: "console.log('unconsented-v2')",
    };
    settingsData.extensions = [updatedExtension];

    await act(async () => {
      root.render(<CustomThemeInjector />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(executeCustomExtensionJavaScript).toHaveBeenCalledTimes(1);
    expect(document.getElementById("marinara-ext-mutated-ext")).toBeNull();
  });
});
