import { useEffect, useState } from "react";
import { isInjectableExtensionCss, isInjectableThemeCss } from "../../engine/contracts/customization-content";
import { extensionCompatibilityAllowsActivation } from "../../engine/contracts/extension-compatibility";
import type { InstalledExtension } from "../../engine/contracts/types/extension";
import type { Theme } from "../../engine/contracts/types/theme";
import { useExtensions, useThemes } from "../../features/shell/settings/customization";
import { currentRuntimeConsentScope } from "../../shared/api/customization-api";
import { stripDangerousCss } from "../../shared/lib/chat-css";
import {
  EXTENSION_CONSENT_CHANGED_EVENT,
  extensionConsentEventAffects,
  extensionConsentFingerprint,
  extensionDeviceConsentStore,
} from "../../shared/lib/extension-device-consent";
import { extensionHasRunnableJavaScript } from "../../shared/lib/extension-import";
import { executeCustomExtensionJavaScript } from "./extension-runtime";

const EMPTY_EXTENSIONS: InstalledExtension[] = [];
const EMPTY_THEMES: Theme[] = [];
const CUSTOM_THEME_STYLE_ID = "marinara-custom-theme";
const EXTENSION_CSS_PREFIX = "marinara-ext-";
const EXTENSION_JS_PREFIX = "marinara-ext-js-";

interface ExtensionActivationFlags {
  css: boolean;
  javascript: boolean;
}

interface VerifiedActivationSnapshot {
  extensions: InstalledExtension[];
  runtimeScope: string;
  activation: Record<string, ExtensionActivationFlags>;
}

function extensionCanRun(extension: InstalledExtension): boolean {
  try {
    return extensionCompatibilityAllowsActivation(extension);
  } catch {
    return false;
  }
}

function removeExtensionStyleNodes(): void {
  document.querySelectorAll(`style[id^="${EXTENSION_CSS_PREFIX}"]`).forEach((node) => node.remove());
}

function removeExtensionJsNodes(): void {
  document.querySelectorAll(`[id^="${EXTENSION_JS_PREFIX}"]`).forEach((node) => node.remove());
}

export function CustomThemeInjector() {
  const { data: themesData } = useThemes();
  const { data: extensionsData } = useExtensions();
  const customThemes = themesData ?? EMPTY_THEMES;
  const installedExtensions = extensionsData ?? EMPTY_EXTENSIONS;

  const activeTheme =
    customThemes.find((theme): theme is Theme => Boolean(theme && typeof theme === "object" && theme.isActive)) ?? null;

  const [consentRevision, setConsentRevision] = useState(0);
  const [verifiedActivation, setVerifiedActivation] = useState<VerifiedActivationSnapshot | null>(null);

  useEffect(() => {
    const extensionIds = installedExtensions
      .filter((ext): ext is InstalledExtension => Boolean(ext && typeof ext === "object" && typeof ext.id === "string"))
      .map((ext) => ext.id);

    const handleConsentChanged = (event: Event) => {
      if (extensionConsentEventAffects(event, currentRuntimeConsentScope(), extensionIds)) {
        setConsentRevision((revision) => revision + 1);
      }
    };

    globalThis.addEventListener?.(EXTENSION_CONSENT_CHANGED_EVENT, handleConsentChanged);
    return () => {
      globalThis.removeEventListener?.(EXTENSION_CONSENT_CHANGED_EVENT, handleConsentChanged);
    };
  }, [installedExtensions]);

  useEffect(() => {
    let cancelled = false;
    const runtimeScope = currentRuntimeConsentScope();

    const verifyDeviceConsent = async () => {
      try {
        const activation: Record<string, ExtensionActivationFlags> = {};
        for (const ext of installedExtensions) {
          if (!ext || typeof ext !== "object" || !ext.enabled || !extensionCanRun(ext)) continue;
          const fingerprint = await extensionConsentFingerprint(ext);
          if (cancelled) return;
          const consent = extensionDeviceConsentStore.read(runtimeScope, ext.id, fingerprint);
          if (consent) {
            activation[ext.id] = {
              css: Boolean(consent.css),
              javascript: Boolean(consent.javascript),
            };
          }
        }
        if (!cancelled) {
          setVerifiedActivation({
            extensions: installedExtensions,
            runtimeScope,
            activation,
          });
        }
      } catch (error) {
        if (!cancelled) {
          console.error("[Extensions] Device activation could not be verified:", error);
        }
      }
    };

    void verifyDeviceConsent();
    return () => {
      cancelled = true;
    };
  }, [installedExtensions, consentRevision]);

  useEffect(() => {
    if (!activeTheme || !isInjectableThemeCss(activeTheme.css)) {
      document.getElementById(CUSTOM_THEME_STYLE_ID)?.remove();
      return;
    }

    let styleEl = document.getElementById(CUSTOM_THEME_STYLE_ID);
    if (!(styleEl instanceof HTMLStyleElement)) {
      styleEl?.remove();
      styleEl = document.createElement("style");
      styleEl.id = CUSTOM_THEME_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = stripDangerousCss(activeTheme.css);

    return () => {
      document.getElementById(CUSTOM_THEME_STYLE_ID)?.remove();
    };
  }, [activeTheme]);

  useEffect(() => {
    removeExtensionStyleNodes();

    const runtimeScope = currentRuntimeConsentScope();
    if (
      !verifiedActivation ||
      verifiedActivation.extensions !== installedExtensions ||
      verifiedActivation.runtimeScope !== runtimeScope
    ) {
      return;
    }

    for (const ext of installedExtensions) {
      if (!ext || typeof ext !== "object" || !ext.enabled || !extensionCanRun(ext)) continue;
      if (!verifiedActivation.activation[ext.id]?.css) continue;
      if (!isInjectableExtensionCss(ext.css)) continue;

      const styleEl = document.createElement("style");
      styleEl.id = `${EXTENSION_CSS_PREFIX}${ext.id}`;
      styleEl.textContent = stripDangerousCss(ext.css);
      document.head.appendChild(styleEl);
    }

    return () => {
      removeExtensionStyleNodes();
    };
  }, [installedExtensions, verifiedActivation]);

  useEffect(() => {
    removeExtensionJsNodes();

    const runtimeScope = currentRuntimeConsentScope();
    if (
      !verifiedActivation ||
      verifiedActivation.extensions !== installedExtensions ||
      verifiedActivation.runtimeScope !== runtimeScope
    ) {
      return;
    }

    const cleanups: Array<() => void> = [];
    for (const ext of installedExtensions) {
      if (!ext || typeof ext !== "object" || !ext.enabled || !extensionCanRun(ext)) continue;
      if (!verifiedActivation.activation[ext.id]?.javascript) continue;
      if (!extensionHasRunnableJavaScript(ext)) continue;

      try {
        const running = executeCustomExtensionJavaScript(ext);
        cleanups.push(running.cleanup);
      } catch (error) {
        console.error(`[Extension:${ext.name}] Failed to execute:`, error);
      }
    }

    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  }, [installedExtensions, verifiedActivation]);

  return null;
}
