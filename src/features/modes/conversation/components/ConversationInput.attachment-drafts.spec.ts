import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("ConversationInput attachment draft ownership", () => {
  it("uses the shared cross-chat attachment owner and its app-close guard", () => {
    const inputDir = resolve(process.cwd(), "src/features/modes/conversation/components/conversation-input");
    const moduleSource = readdirSync(inputDir)
      .filter((entry) => entry.endsWith(".ts") || entry.endsWith(".tsx"))
      .map((entry) => readFileSync(resolve(inputDir, entry), "utf8"))
      .join("\n");
    const shellSource = readFileSync(resolve(process.cwd(), "src/app/shell/AppShell.tsx"), "utf8");

    expect(moduleSource).toContain('ephemeralAttachmentDrafts.read("conversation"');
    expect(moduleSource).not.toContain("pendingAttachmentDraftsRef");
    expect(shellSource).toContain('registerEphemeralAttachmentDraftAppCloseGuard("conversation")');
  });
});
