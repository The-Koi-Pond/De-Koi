import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("settings information architecture", () => {
  it("keeps automatic Roleplay correction and the Conversation habit check visible and default-on in per-chat settings", () => {
    const safetySections = read(
      "src/features/modes/shared/chat-ui/components/chat-settings/ChatSafetyAndLimitsSections.tsx",
    );
    const toggleRow = read("src/features/modes/shared/chat-ui/components/chat-settings/ToggleRow.tsx");

    expect(safetySections).toContain('label={isConversation ? "Texting Quality" : "Roleplay Quality"}');
    expect(safetySections).toContain("metadata.automaticRoleplayQualityCorrection !== false");
    expect(safetySections).toContain("automaticRoleplayQualityCorrection: !automaticRoleplayQualityCorrection");
    expect(toggleRow).toContain('role="switch"');
    expect(toggleRow).toContain("aria-checked={checked}");
    // The habit scan is one background call per reply; the copy says so.
    expect(safetySections).not.toContain("use no extra model call");
    expect(safetySections).toContain("one small background model call");
    expect(safetySections).toContain("high-confidence prose and strict-agency problems");
    expect(safetySections).toContain(
      "strong local evidence and keeps the original whenever a correction is uncertain or fails",
    );
  });

  it("keeps per-chat context, research, and reasoning in separate sections", () => {
    const drawer = read("src/features/modes/shared/chat-ui/components/chat-settings/ChatSettingsDrawer.tsx");
    const safetySections = read(
      "src/features/modes/shared/chat-ui/components/chat-settings/ChatSafetyAndLimitsSections.tsx",
    );

    expect(safetySections).toContain('label="Context Limit"');
    expect(safetySections).toContain('label="Character Web Research"');
    expect(safetySections).toContain('label="Reasoning"');
    expect(safetySections).not.toContain('label="Impersonate"');
    expect(drawer).not.toContain('label="Impersonate"');

    const contextMount = drawer.indexOf("<ContextLimitSection");
    const researchMount = drawer.indexOf("<CharacterWebResearchSection");
    const reasoningMount = drawer.indexOf("<ReasoningSection");
    expect(contextMount).toBeGreaterThan(-1);
    expect(researchMount).toBeGreaterThan(contextMount);
    expect(reasoningMount).toBeGreaterThan(researchMount);

    const contextStart = safetySections.indexOf('label="Context Limit"');
    const researchStart = safetySections.indexOf('label="Character Web Research"');
    const reasoningStart = safetySections.indexOf('label="Reasoning"');
    expect(contextStart).toBeGreaterThan(-1);
    expect(researchStart).toBeGreaterThan(contextStart);
    expect(reasoningStart).toBeGreaterThan(researchStart);

    const contextSection = safetySections.slice(contextStart, researchStart);
    expect(contextSection).not.toContain("Character Web Research");
    expect(contextSection).not.toContain("Show Model Reasoning");
    expect(contextSection).not.toContain("Exclude Past Reasoning");
    expect(contextSection).toContain("contextMessageLimit:");

    const researchSection = safetySections.slice(researchStart, reasoningStart);
    expect(researchSection).toContain("characterWebAccessEnabled:");
    expect(researchSection).toContain("characterWebResearchGrant: null");
    expect(researchSection).toContain("Keep web research in the background");
    expect(researchSection).toContain("characterWebResearchPresentation:");
    expect(researchSection).toContain("checked={quietCharacterWebResearch}");
    expect(researchSection).toContain("Show only the final answer. Permission prompts still appear when required.");
    expect(researchSection).toContain("Let characters narrate web research while it happens.");

    const reasoningSection = safetySections.slice(reasoningStart);
    expect(reasoningSection).toContain("showInlineReasoning:");
    expect(reasoningSection).toContain("excludePastReasoning:");
  });

  it("keeps global chat behavior in General and presentation in Appearance", () => {
    const behavior = read("src/features/shell/settings/components/settings/ChatBehaviorSettings.tsx");
    const presentation = read("src/features/shell/settings/components/settings/ChatPresentationSettings.tsx");

    expect(behavior).toContain('id="settings-destination-chat-behavior"');
    expect(behavior).toContain("Quick replies");
    expect(behavior).toContain("Guide swipes/regens with chat input");
    expect(behavior).toContain("Schedule generation preferences");
    expect(behavior).toContain("Impersonate");
    expect(behavior).toContain("const setShowQuickRepliesMenu = useUIStore((s) => s.setShowQuickRepliesMenu)");
    expect(behavior).toContain(
      "const setScheduleGenerationPreferences = useUIStore((s) => s.setScheduleGenerationPreferences)",
    );

    expect(presentation).toContain('id="settings-destination-chat-presentation"');
    expect(presentation).toContain("Group consecutive messages");
    expect(presentation).toContain("Show model name on messages");
    expect(presentation).toContain("Show token usage on messages");
    expect(presentation).not.toContain("Show recalled-memory indicators");
    expect(presentation).toContain("const setMessageGrouping = useUIStore((s) => s.setMessageGrouping)");
    expect(presentation).toContain("const setShowTokenUsage = useUIStore((s) => s.setShowTokenUsage)");
  });

  it("leaves Advanced with one expert owner and no duplicate data erasure", () => {
    const advanced = read("src/features/shell/settings/components/settings/SettingsSurfaces.tsx").slice(
      read("src/features/shell/settings/components/settings/SettingsSurfaces.tsx").indexOf(
        "export function AdvancedSettings",
      ),
    );

    expect(advanced).not.toContain("Quick replies");
    expect(advanced).not.toContain("Group consecutive messages");
    expect(advanced).not.toContain("Clear Selected Data");
    expect(advanced).not.toContain("Create Managed Backup");
    expect(advanced).not.toContain("Export Profile");

    const privacy = read("src/features/shell/settings/components/settings/PrivacyDataSettings.tsx");
    const backups = read("src/features/shell/settings/components/settings/BackupExportSettings.tsx");
    expect(privacy).toContain("<BackupExportSettings />");
    expect(backups).toContain('id="settings-destination-backups"');
    expect(backups).toContain("Create Managed Backup");
    expect(backups).toContain("Export Profile");
  });

  it("routes backup and export discovery to Privacy and Data", () => {
    const destinations = read("src/features/shell/settings/lib/settings-destinations.ts");
    expect(destinations).toContain(
      '{ id: "backups", tab: "privacy", title: "Backups and profile export", keywords: ["backup", "export", "restore"] }',
    );

    const discovery = JSON.parse(read("src/features/shell/discovery/discovery-entries.json")) as Array<{
      id?: string;
      where?: string;
      keywords?: string[];
      actions?: Array<{ type?: string; tab?: string; destination?: string }>;
    }>;
    const privacyEntry = discovery.find((entry) => entry.id === "privacy-data-controls");
    expect(privacyEntry?.where).toBe("Settings > Privacy & Data.");
    expect(privacyEntry?.keywords).toEqual(expect.arrayContaining(["backup", "export"]));
    expect(privacyEntry?.actions).toContainEqual(
      expect.objectContaining({
        type: "open-settings",
        tab: "privacy",
        destination: "privacy-data",
      }),
    );
  });
});
