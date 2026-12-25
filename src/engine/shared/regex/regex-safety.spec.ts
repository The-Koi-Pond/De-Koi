import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { registerHostRegexRunner, vmRegexExecutor } from "../../generation-core/lorebooks/regex-timeout";
import { isPatternSafe } from "./regex-safety";

describe("isPatternSafe", () => {
  it("allows common safe lorebook and script regex patterns", () => {
    expect(isPatternSafe("ancient\\s+gate")).toBe(true);
    expect(isPatternSafe("\\b(?:king|queen)s?\\b")).toBe(true);
    expect(isPatternSafe("dragon(?:s|kin)?")).toBe(true);
    expect(isPatternSafe("<think>[\\s\\S]*?<\\/think>")).toBe(true);
    expect(isPatternSafe("\\w+\\s+\\w+")).toBe(true);
  });

  it("rejects nested quantifiers, repeated alternating groups, backreferences, and adjacent wildcards", () => {
    expect(isPatternSafe("(a+)+")).toBe(false);
    expect(isPatternSafe("(a|a)+")).toBe(false);
    expect(isPatternSafe("(a|aa)*")).toBe(false);
    expect(isPatternSafe("((a|ab))+")).toBe(false);
    expect(isPatternSafe("(\\w|\\d){2,10}")).toBe(false);
    expect(isPatternSafe("(.+)\\1")).toBe(false);
    expect(isPatternSafe("(?<x>a+)\\k<x>")).toBe(false);
    expect(isPatternSafe(".*.*")).toBe(false);
    expect(isPatternSafe("\\w+\\w+")).toBe(false);
    expect(isPatternSafe("a+.*")).toBe(false);
    expect(isPatternSafe("((?=a)a)+")).toBe(false);
  });
});

describe("vmRegexExecutor host timeout runner", () => {
  afterEach(() => {
    registerHostRegexRunner(null);
  });

  it("uses the registered host VM runner when Web Workers are unavailable", async () => {
    registerHostRegexRunner((source, flags, text, timeoutMs) =>
      Boolean(
        vm.runInNewContext("new RegExp(source, flags).test(text)", { source, flags, text }, { timeout: timeoutMs }),
      ),
    );
    await expect(vmRegexExecutor(/ancient\s+gate/i, "The ancient gate opens.")).resolves.toBe(true);
    await expect(vmRegexExecutor(/(a|a)+$/, "a".repeat(40) + "!")).resolves.toBe(false);
  });
});
