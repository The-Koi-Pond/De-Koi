import { describe, expect, it } from "vitest";
import {
  canonicalizeKeywordEscapes,
  cssTargetsTypingIndicator,
  filterCssByMode,
  parseTopLevelCssRules,
  sanitizeCssUrlFunctions,
  scopeChatCss,
  splitCssDeclarations,
  stripCssAtRuleStatements,
  stripCssComments,
  stripCssImportant,
  stripDangerousCss,
} from "./chat-css";
import { extractCreatorNotesCss } from "./creator-notes-css";
import {
  buildMessageMacroContext,
  createInputMacroResolverForChat,
  getChatCharacterIds,
  isPromptPreviewMacro,
} from "./chat-macros";
import { applyInlineMarkdownHTML, stabilizeStreamingMarkdown } from "./markdown";
import { buildSlashHelpText, getSlashCompletions, listSlashCommandHelp, matchSlashCommand } from "./slash-commands";
import { clearTTSAudioCache, getOrCreateCachedTTSAudioBlob } from "./tts-audio-cache";
import {
  clientSidePlaybackRate,
  hashTTSCacheKey,
  normalizeTTSCharacterName,
  resolveTTSNarratorVoice,
  splitTTSChunks,
  withTTSVoiceRequestCacheKeys,
} from "./tts-dialogue";
import { ttsConfigSchema, type TTSConfig } from "../../engine/contracts/types/tts";

describe("TB-1a golden black-box contracts", () => {
  describe("creator-notes-css", () => {
    it("extracts multiple style blocks and returns trimmed remaining text", () => {
      const input = "Hello <style>.a { color: red; }</style> world <STYLE type='text/css'>.b{}</STYLE>  ";
      expect(extractCreatorNotesCss(input)).toEqual({
        css: ".a { color: red; }\n.b{}",
        text: "Hello  world",
      });
    });
  });

  describe("chat-css golden helpers", () => {
    it("filters @chat-mode blocks and drops legacy game blocks", () => {
      const css = [
        ".shared { opacity: 1; }",
        "@chat-mode roleplay { .rp { color: red; } }",
        "@chat-mode conversation { .conv { color: blue; } }",
        "@chat-mode game { .legacy { color: green; } }",
      ].join("\n");
      const rp = filterCssByMode(css, "roleplay");
      expect(rp).toContain(".shared");
      expect(rp).toContain(".rp");
      expect(rp).not.toContain(".conv");
      expect(rp).not.toContain(".legacy");
    });

    it("detects typing indicator selectors while ignoring comments and strings", () => {
      expect(cssTargetsTypingIndicator("/* .mari-typing */ .a { content: 'data-typing-name'; }")).toBe(false);
      expect(cssTargetsTypingIndicator(".mari-typing-dot { opacity: 0.5; }")).toBe(true);
      expect(cssTargetsTypingIndicator('[data-typing-name="Alice"] { color: pink; }')).toBe(true);
    });

    it("strips comments, statements, !important, and canonicalizes keyword escapes", () => {
      expect(stripCssComments('a { content: "/* keep */"; /* drop */ color: red; }')).toBe(
        'a { content: "/* keep */";  color: red; }',
      );
      expect(canonicalizeKeywordEscapes("po\\73ition: fixed; .\\32 xl { color: red; }")).toBe(
        "position: fixed; .\\32 xl { color: red; }",
      );
      expect(stripCssAtRuleStatements('@import"https://evil.test/a.css"; .ok { color: red; }', ["import"])).toBe(
        " .ok { color: red; }",
      );
      expect(stripCssImportant("color: red !!important important;")).toBe("color: red ;");
      expect(splitCssDeclarations('a: 1; b: "x;y"; c: url(a;b); d: 2')).toEqual([
        "a: 1",
        ' b: "x;y"',
        " c: url(a;b)",
        " d: 2",
      ]);
      expect(parseTopLevelCssRules("@layer base; .a { color: red; } } .b { width: 1px; }")).toEqual([
        { selector: ".a", body: " color: red; " },
        { selector: ".b", body: " width: 1px; " },
      ]);
    });

    it("sanitizes URL functions, dangerous constructs, and scopes @font-face + @media", () => {
      const sanitizedUrl = sanitizeCssUrlFunctions(
        'background: url("https://evil.test/x.png"); icon: url("data:image/png;base64,AA==")',
        (uri) => uri.startsWith("data:image/"),
        "url(about:invalid)",
      );
      expect(sanitizedUrl).toContain("url(about:invalid)");
      expect(sanitizedUrl).toContain('url("data:image/png;base64,AA==")');

      expect(stripDangerousCss("a:visited { background: url(https://evil.test); }")).toContain("a:link");
      expect(stripDangerousCss("a:visited { background: url(https://evil.test); }")).toContain("url(about:invalid)");

      const fontCss = [
        '@font-face { font-family: "Inter"; src: url(data:font/woff2;base64,AAAA); }',
        "@media (min-width: 600px) { :root .msg { font-family: 'Inter', sans-serif; } }",
      ].join("\n");
      const scoped = scopeChatCss(fontCss, "[data-card-css='c1']");
      expect(scoped).toMatch(/@font-face \{[^}]*font-family:\s*"mc-font-Inter-[a-z0-9]+"/);
      expect(scoped).toContain("@media (min-width: 600px)");
      expect(scoped).toContain("[data-card-css='c1'] .msg");
    });
  });

  describe("markdown HTML & streaming golden helpers", () => {
    it("formats HTML inline markdown while respecting backslash escapes", () => {
      expect(applyInlineMarkdownHTML("\\*literal\\* and **bold** and `code`")).toBe(
        '&#42;literal&#42; and <strong>bold</strong> and <code class="mari-md-inline-code">code</code>',
      );
      expect(applyInlineMarkdownHTML("==mark== ~~gone~~ ***both***")).toBe(
        '<mark class="mari-md-highlight">mark</mark> <del class="mari-md-strikethrough">gone</del> <strong><em>both</em></strong>',
      );
    });

    it("stabilizes unclosed streaming markers without mangling bullet lists or code fences", () => {
      expect(stabilizeStreamingMarkdown("**streaming")).toBe("**streaming**");
      expect(stabilizeStreamingMarkdown("* item text")).toBe("* item text");
      expect(stabilizeStreamingMarkdown("```ts\n**inside")).toBe("```ts\n**inside");
    });
  });

  describe("slash-commands golden metadata", () => {
    it("matches commands & aliases, lists completions, and builds help text", () => {
      expect(matchSlashCommand("/r 2d6+1")?.command.name).toBe("roll");
      expect(matchSlashCommand("/r 2d6+1")?.args).toBe("2d6+1");
      expect(matchSlashCommand("not a command")).toBeNull();
      expect(getSlashCompletions("/").length).toBeGreaterThanOrEqual(15);
      expect(getSlashCompletions("/imp").map((c) => c.name)).toContain("impersonate");
      expect(listSlashCommandHelp().some((item) => item.usage === "/help")).toBe(true);
      expect(buildSlashHelpText()).toContain("Available Commands:");
    });
  });

  describe("tts-dialogue & tts-audio-cache golden helpers", () => {
    const baseConfig: TTSConfig = ttsConfigSchema.parse({
      enabled: true,
      source: "openai",
      baseUrl: "http://localhost:8880/v1",
      apiKey: "k",
      model: "kokoro",
      voice: "af_heart",
      speed: 1.25,
      dialogueOnly: false,
      dialogueScope: "all",
      dialogueCharacterName: "",
      audioFormat: "mp3",
      voiceMode: "single",
      voiceAssignments: [],
      narratorVoiceEnabled: true,
      narratorVoice: "bm_george",
      elevenLabsStability: 0.5,
      elevenLabsLanguageCode: "",
      npcDefaultVoicesEnabled: false,
      npcDefaultMaleVoices: [],
      npcDefaultFemaleVoices: [],
    });

    it("computes playback rate, narrator voice, normalized names, chunks, and cache keys", () => {
      expect(clientSidePlaybackRate(baseConfig)).toBe(1.25);
      expect(clientSidePlaybackRate({ ...baseConfig, baseUrl: "https://api.openai.com/v1" })).toBe(1);
      expect(resolveTTSNarratorVoice(baseConfig)).toBe("bm_george");
      expect(normalizeTTSCharacterName("  Lady_of-Ash  ")).toBe("lady of ash");
      expect(hashTTSCacheKey("hello")).toBe(hashTTSCacheKey("hello"));
      expect(splitTTSChunks("Hello {shake:world} [sfx:boom] <i>now</i>\n\nSecond line.")).toEqual([
        "Hello world now",
        "Second line.",
      ]);

      const keyed = withTTSVoiceRequestCacheKeys([{ text: "Hi", voice: "af_heart" }], baseConfig, "msg-1");
      expect(keyed[0]?.cacheKey).toMatch(/^chat-voice-line-v1:msg-1:0:[a-z0-9]+$/);
      expect(keyed[0]?.cacheAliases?.[0]).toMatch(/^chat-voice-line-text-v1:[a-z0-9]+$/);
    });

    it("caches and deduplicates audio blobs and clears cleanly", async () => {
      await clearTTSAudioCache();
      let calls = 0;
      const blob = new Blob(["audio"], { type: "audio/mpeg" });
      const first = await getOrCreateCachedTTSAudioBlob("k1", async () => {
        calls += 1;
        return blob;
      });
      const second = await getOrCreateCachedTTSAudioBlob("k1", async () => {
        calls += 1;
        return new Blob(["other"]);
      });
      expect(calls).toBe(1);
      expect(first.size).toBe(second.size);
      await clearTTSAudioCache();
    });
  });

  describe("chat-macros golden helpers", () => {
    it("parses characterIds, detects prompt preview macro, and resolves chat input macros", () => {
      expect(getChatCharacterIds({ characterIds: '["c1","c2"]' })).toEqual(["c1", "c2"]);
      expect(getChatCharacterIds({ characterIds: ["c1", ""] })).toEqual(["c1"]);
      expect(isPromptPreviewMacro(" {{ prompt_preview }} ")).toBe(true);
      expect(isPromptPreviewMacro("{{char}}")).toBe(false);

      const ctx = buildMessageMacroContext({
        persona: { name: "Chai", description: "Traveller" },
        primaryCharacter: { name: "Lyra", description: "Bard" },
      });
      expect(ctx.user).toBe("Chai");
      expect(ctx.char).toBe("Lyra");

      const resolver = createInputMacroResolverForChat(
        { characterIds: ["c1"], personaId: "p1" },
        [{ id: "c1", data: { name: "Lyra", description: "Bard" } }],
        [
          {
            id: "p1",
            name: "Chai",
            description: "Main desc",
            altDescriptions: [{ active: true, content: "Extra lore" }],
          },
        ],
      );
      expect(resolver("{{user}} meets {{char}}")).toBe("Chai meets Lyra");
    });
  });
});
