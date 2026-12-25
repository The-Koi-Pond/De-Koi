// ──────────────────────────────────────────────
// CustomThemeInjector: Injects active custom theme
// CSS and enabled extension CSS/JS into the DOM
// ──────────────────────────────────────────────
import { useEffect, useState } from "react";
import { useExtensions, useThemes } from "../../features/shell/settings/customization";
import { stripDangerousCss } from "../../shared/lib/chat-css";
import { extensionHasRunnableJavaScript } from "../../shared/lib/extension-import";
import { executeCustomExtensionJavaScript } from "./extension-runtime";
import { isInjectableExtensionCss, isInjectableThemeCss } from "../../engine/contracts/customization-content";
import {
  EXTENSION_CONSENT_CHANGED_EVENT,
  extensionConsentEventAffects,
  extensionConsentFingerprint,
  extensionDeviceConsentStore,
} from "../../shared/lib/extension-device-consent";
import { currentRuntimeConsentScope } from "../../shared/api/customization-api";
import { extensionCompatibilityAllowsActivation } from "../../engine/contracts/extension-compatibility";
import type { InstalledExtension } from "../../engine/contracts/types/extension";
import type { Theme } from "../../engine/contracts/types/theme";

const EMPTY_EXTENSIONS: InstalledExtension[] = [];
const EMPTY_THEMES: Theme[] = [];

function extensionCanRun(extension: InstalledExtension) {
  try {
    return extensionCompatibilityAllowsActivation(extension);
  } catch {
    return false;
  }
}

export function CustomThemeInjector() {
  const { data: installedExtensionRows } = useExtensions();
  const { data: customThemeRows } = useThemes();
  const installedExtensions = installedExtensionRows ?? EMPTY_EXTENSIONS;
  const customThemes = customThemeRows ?? EMPTY_THEMES;
  const activeTheme = customThemes.find((theme) => theme && typeof theme === "object" && theme.isActive) ?? null;
  const [consentRevision, setConsentRevision] = useState(0);
  const [verifiedActivation, setVerifiedActivation] = useState<{
    extensions: InstalledExtension[];
    runtimeScope: string;
    activation: Record<string, { css: boolean; javascript: boolean }>;
  }>({
    extensions: EMPTY_EXTENSIONS,
    runtimeScope: "",
    activation: {},
  });

  useEffect(() => {
    const refresh = (event: Event) => {
      const runtimeScope = currentRuntimeConsentScope();
      const extensionIds = installedExtensions.map((extension) => extension.id);
      if (extensionConsentEventAffects(event, runtimeScope, extensionIds)) {
        setConsentRevision((revision) => revision + 1);
      }
    };
    globalThis.addEventListener(EXTENSION_CONSENT_CHANGED_EVENT, refresh);
    return () => globalThis.removeEventListener(EXTENSION_CONSENT_CHANGED_EVENT, refresh);
  }, [installedExtensions]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, { css: boolean; javascript: boolean }> = {};
      const runtimeScope = currentRuntimeConsentScope();
      try {
        for (const extension of installedExtensions) {
          if (!extension?.enabled) continue;
          if (!extensionCanRun(extension)) continue;
          const fingerprint = await extensionConsentFingerprint(extension);
          const consent = extensionDeviceConsentStore.read(runtimeScope, extension.id, fingerprint);
          if (consent) next[extension.id] = { css: consent.css, javascript: consent.javascript };
        }
      } catch (error) {
        console.error("[Extensions] Device activation could not be verified:", error);
      }
      if (!cancelled) {
        setVerifiedActivation({
          extensions: installedExtensions,
          runtimeScope,
          activation: next,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [installedExtensions, consentRevision]);

  // Inject active custom theme CSS
  useEffect(() => {
    const id = "marinara-custom-theme";
    let style = document.getElementById(id) as HTMLStyleElement | null;

    if (!activeTheme || !isInjectableThemeCss(activeTheme.css)) {
      style?.remove();
      return;
    }

    if (!style) {
      style = document.createElement("style");
      style.id = id;
      document.head.appendChild(style);
    }
    // Theme CSS is injected raw into document.head, so it bypasses the card-CSS
    // sanitizer. Strip the network-exfil and script-injection vectors while leaving
    // a theme's legitimate token/!important/position overrides intact.
    style.textContent = stripDangerousCss(activeTheme.css);

    return () => {
      style?.remove();
    };
  }, [activeTheme]);

  // Inject enabled extension CSS
  useEffect(() => {
    const prefix = "marinara-ext-";

    // Remove old extension styles
    document.querySelectorAll(`style[id^="${prefix}"]`).forEach((el) => el.remove());

    const runtimeScope = currentRuntimeConsentScope();
    if (verifiedActivation.extensions !== installedExtensions || verifiedActivation.runtimeScope !== runtimeScope) {
      return;
    }

    // Inject enabled ones
    for (const ext of installedExtensions) {
      if (!ext) continue;
      if (
        !ext.enabled ||
        !extensionCanRun(ext) ||
        !verifiedActivation.activation[ext.id]?.css ||
        !isInjectableExtensionCss(ext.css)
      )
        continue;
      const style = document.createElement("style");
      style.id = `${prefix}${ext.id}`;
      style.textContent = stripDangerousCss(ext.css);
      document.head.appendChild(style);
    }

    return () => {
      document.querySelectorAll(`style[id^="${prefix}"]`).forEach((el) => el.remove());
    };
  }, [installedExtensions, verifiedActivation]);

  // Execute enabled extension JS
  useEffect(() => {
    const cleanupFns: Array<() => void> = [];
    const prefix = "marinara-ext-js-";

    // Remove old extension scripts
    document.querySelectorAll(`[id^="${prefix}"]`).forEach((el) => el.remove());

    const runtimeScope = currentRuntimeConsentScope();
    if (verifiedActivation.extensions !== installedExtensions || verifiedActivation.runtimeScope !== runtimeScope) {
      return;
    }

    for (const ext of installedExtensions) {
      if (!ext) continue;
      if (
        !ext.enabled ||
        !extensionCanRun(ext) ||
        !verifiedActivation.activation[ext.id]?.javascript ||
        !extensionHasRunnableJavaScript(ext)
      )
        continue;

      try {
        const runningExtension = executeCustomExtensionJavaScript(ext);
        cleanupFns.push(runningExtension.cleanup);
      } catch (e) {
        console.error(`[Extension:${ext.name}] Failed to execute:`, e);
      }
    }

    return () => {
      cleanupFns.forEach((fn) => fn());
    };
  }, [installedExtensions, verifiedActivation]);

  return null;
}
