import { describe, expect, it } from "vitest";
import { stabilizeStreamingMarkdown } from "./markdown";

describe("stabilizeStreamingMarkdown", () => {
  it("closes trailing unclosed italic, bold, bold-italic, strike, highlight, and inline code", () => {
    expect(stabilizeStreamingMarkdown("He *smiles softly")).toBe("He *smiles softly*");
    expect(stabilizeStreamingMarkdown("This is **really important")).toBe("This is **really important**");
    expect(stabilizeStreamingMarkdown("Wait ***what is happening")).toBe("Wait ***what is happening***");
    expect(stabilizeStreamingMarkdown("Old ~~crossed out")).toBe("Old ~~crossed out~~");
    expect(stabilizeStreamingMarkdown("Note ==highlighted")).toBe("Note ==highlighted==");
    expect(stabilizeStreamingMarkdown("Run `pnpm test")).toBe("Run `pnpm test`");
  });

  it("closes nested markers in LIFO order", () => {
    expect(stabilizeStreamingMarkdown("He *whispers **quietly")).toBe("He *whispers **quietly***");
  });

  it("leaves already-closed markdown untouched", () => {
    expect(stabilizeStreamingMarkdown("He *smiles* and **nods**.")).toBe("He *smiles* and **nods**.");
  });

  it("does not close bare opening markers with no content yet", () => {
    expect(stabilizeStreamingMarkdown("He **")).toBe("He **");
    expect(stabilizeStreamingMarkdown("Run `")).toBe("Run `");
  });

  it("ignores unordered bullet lists and spaced multiplication asterisks", () => {
    expect(stabilizeStreamingMarkdown("* First bullet item")).toBe("* First bullet item");
    expect(stabilizeStreamingMarkdown("  * Indented bullet")).toBe("  * Indented bullet");
    expect(stabilizeStreamingMarkdown("Compute 2 * 3")).toBe("Compute 2 * 3");
  });

  it("respects backslash escapes", () => {
    expect(stabilizeStreamingMarkdown("Literal \\*asterisk")).toBe("Literal \\*asterisk");
  });

  it("does not touch text inside an unclosed fenced code block", () => {
    const code = "```ts\nconst x = a * b;\nconst s = **unclosed";
    expect(stabilizeStreamingMarkdown(code)).toBe(code);
  });

  it("resumes stabilizing after a closed fenced code block", () => {
    const text = "```ts\nconst x = 1;\n```\nNow *streaming prose";
    expect(stabilizeStreamingMarkdown(text)).toBe("```ts\nconst x = 1;\n```\nNow *streaming prose*");
  });
});
