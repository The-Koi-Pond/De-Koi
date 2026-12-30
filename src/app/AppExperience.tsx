import { useEffect } from "react";
import { Toaster } from "sonner";
import { CoreModuleRuntimeProvider } from "../features/shell/plugins/shell";
import { resolveFontFileUrl } from "../shared/api/local-file-api";
import { fontsApi } from "../shared/api/settings-assets-api";
import { AppDialogRenderer } from "../shared/components/ui/AppDialogRenderer";
import { useUIStore } from "../shared/stores/ui.store";
import { CustomThemeInjector } from "./providers/CustomThemeInjector";
import { AppShell } from "./shell/AppShell";
import { ModalRenderer } from "./shell/ModalRenderer";
import { useChatSwitchEffects } from "./startup/chat-switch-effects";
import { installRangeSliderSync } from "./startup/range-slider-sync";
import { useRemoteRuntimeStartupHealthCheck } from "./startup/remote-runtime-health";

interface CustomFontFace {
  filename: string;
  family: string;
  url?: string;
  absolutePath?: string;
  weight?: string;
  style?: string;
  unicodeRange?: string | null;
}

const CUSTOM_FONTS_STYLE_ID = "marinara-custom-fonts";
const FONTS_UPDATED_EVENT = "marinara-fonts-updated";

function escapeCssDoubleQuoted(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function normalizeUserFontFamily(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function detectFontFormat(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".woff2")) return "woff2";
  if (lower.endsWith(".woff")) return "woff";
  if (lower.endsWith(".otf")) return "opentype";
  return "truetype";
}

function buildFontFaceRule(font: CustomFontFace, sourceUrl: string): string {
  const format = detectFontFormat(font.filename);
  const lines = [
    "@font-face {",
    `  font-family: "${escapeCssDoubleQuoted(font.family)}";`,
    `  src: url("${escapeCssDoubleQuoted(sourceUrl)}") format("${format}");`,
    `  font-weight: ${font.weight ?? "400"};`,
    `  font-style: ${font.style ?? "normal"};`,
    "  font-display: swap;",
  ];
  if (font.unicodeRange) {
    lines.push(`  unicode-range: ${font.unicodeRange};`);
  }
  lines.push("}");
  return lines.join("\n");
}

function upsertCustomFontsStyle(cssText: string): void {
  let styleElement = document.getElementById(CUSTOM_FONTS_STYLE_ID);
  if (!(styleElement instanceof HTMLStyleElement)) {
    styleElement?.remove();
    styleElement = document.createElement("style");
    styleElement.id = CUSTOM_FONTS_STYLE_ID;
    document.head.appendChild(styleElement);
  }
  styleElement.textContent = cssText;
}

export function AppExperience() {
  const theme = useUIStore((s) => s.theme);
  const followSystemTheme = useUIStore((s) => s.followSystemTheme);
  const setTheme = useUIStore((s) => s.setTheme);
  const fontSize = useUIStore((s) => s.fontSize);
  const language = useUIStore((s) => s.language);
  const visualTheme = useUIStore((s) => s.visualTheme);
  const fontFamily = useUIStore((s) => s.fontFamily);

  useChatSwitchEffects();
  useRemoteRuntimeStartupHealthCheck();

  useEffect(() => installRangeSliderSync(), []);

  useEffect(() => {
    if (!followSystemTheme || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
    const applyMatches = (matches: boolean) => {
      setTheme(matches ? "light" : "dark");
    };
    applyMatches(mediaQuery.matches);
    const handleChange = (event: MediaQueryListEvent) => applyMatches(event.matches);
    mediaQuery.addEventListener("change", handleChange);
    return () => {
      mediaQuery.removeEventListener("change", handleChange);
    };
  }, [followSystemTheme, setTheme]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;

    if (visualTheme && visualTheme !== "default") {
      root.dataset.visualTheme = visualTheme;
    } else {
      delete root.dataset.visualTheme;
    }

    root.style.fontSize = `${fontSize}px`;
    root.lang = language;

    const normalizedFamily = normalizeUserFontFamily(fontFamily);
    if (normalizedFamily) {
      root.style.setProperty("--font-user", `"${escapeCssDoubleQuoted(normalizedFamily)}"`);
    } else {
      root.style.removeProperty("--font-user");
    }
  }, [theme, visualTheme, fontSize, language, fontFamily]);

  useEffect(() => {
    let cancelled = false;
    let loadSequence = 0;

    const loadCustomFonts = async () => {
      const sequence = ++loadSequence;
      try {
        const fonts = await fontsApi.list<CustomFontFace[]>();
        if (cancelled || sequence !== loadSequence) return;

        const entries = Array.isArray(fonts) ? fonts : [];
        const rules = await Promise.all(
          entries.map(async (font) => {
            if (!font?.family || !font?.filename) return null;
            const resolvedUrl =
              (await resolveFontFileUrl(font.filename, font.absolutePath).catch(() => "")) || font.url;
            if (!resolvedUrl) return null;
            return buildFontFaceRule(font, resolvedUrl);
          }),
        );
        if (cancelled || sequence !== loadSequence) return;

        upsertCustomFontsStyle(rules.filter((rule): rule is string => rule !== null).join("\n\n"));
      } catch {
        // Ignore font-list fetch failures so shell startup stays resilient.
      }
    };

    const handleFontsUpdated = () => {
      void loadCustomFonts();
    };

    void loadCustomFonts();
    window.addEventListener(FONTS_UPDATED_EVENT, handleFontsUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(FONTS_UPDATED_EVENT, handleFontsUpdated);
    };
  }, []);

  return (
    <>
      <CoreModuleRuntimeProvider />
      <CustomThemeInjector />
      <AppShell />
      <ModalRenderer />
      <AppDialogRenderer />
      <Toaster
        position="top-center"
        theme={theme}
        closeButton
        mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 3.75rem)" }}
        toastOptions={{
          style: {
            background: "var(--card)",
            border: "1px solid var(--border)",
            color: "var(--foreground)",
            userSelect: "text",
            WebkitUserSelect: "text",
          },
        }}
      />
    </>
  );
}
