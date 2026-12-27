import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CharacterGroup } from "../../../../../engine/contracts/types/character";
import type { Lorebook } from "../../../../../engine/contracts/types/lorebook";
import type { MakerEvent } from "../../../../../engine/generation/makers";
import type { ConnectionRow } from "../../lib/character-maker-model";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  connections: [] as ConnectionRow[],
  groups: [] as CharacterGroup[],
  lorebooks: [] as Lorebook[],
  createCharacterMutateAsync: vi.fn(),
  updateGroupMutateAsync: vi.fn(),
  createLorebookEntryMutateAsync: vi.fn(),
  generateCharacterMaker: vi.fn(),
  openCharacterDetail: vi.fn(),
  enableStreaming: true,
  toastWarning: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    warning: mocks.toastWarning,
  },
}));

vi.mock("../../../connections", () => ({
  useConnections: () => ({ data: mocks.connections }),
}));

vi.mock("../../hooks/use-characters", () => ({
  useCharacterGroups: () => ({ data: mocks.groups }),
  useCreateCharacter: () => ({ mutateAsync: mocks.createCharacterMutateAsync }),
  useUpdateGroup: () => ({ mutateAsync: mocks.updateGroupMutateAsync }),
}));

vi.mock("../../../lorebooks", () => ({
  useLorebooks: () => ({ data: mocks.lorebooks }),
  useCreateLorebookEntry: () => ({ mutateAsync: mocks.createLorebookEntryMutateAsync }),
}));

vi.mock("../../../../../engine/generation/makers", () => ({
  generateCharacterMaker: mocks.generateCharacterMaker,
}));

vi.mock("../../../../../shared/api/llm-api", () => ({
  llmApi: {},
}));

vi.mock("../../../../../shared/stores/ui.store", () => ({
  useUIStore: (
    selector: (state: { openCharacterDetail: typeof mocks.openCharacterDetail; enableStreaming: boolean }) => unknown,
  ) =>
    selector({
      openCharacterDetail: mocks.openCharacterDetail,
      enableStreaming: mocks.enableStreaming,
    }),
}));

import { CharacterMakerModal } from "./CharacterMakerModal";

let root: Root | null = null;

function setInputValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function renderModal(onClose = vi.fn()) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(<CharacterMakerModal open onClose={onClose} />);
  });
  return { onClose };
}

function getByLabel<T extends HTMLElement>(labelText: string): T {
  const label = [...document.body.querySelectorAll("label")].find((el) => el.textContent?.trim() === labelText);
  if (!label) throw new Error(`No label "${labelText}"`);
  const htmlFor = label.getAttribute("for");
  const target = htmlFor ? document.getElementById(htmlFor) : label.querySelector("input, textarea, select");
  if (!target) throw new Error(`No control for label "${labelText}"`);
  return target as T;
}

function getButton(text: string): HTMLButtonElement {
  const match = [...document.body.querySelectorAll("button")].find((el) => el.textContent?.trim().includes(text));
  if (!match) throw new Error(`No button containing "${text}"`);
  return match as HTMLButtonElement;
}

async function* streamFrom(events: MakerEvent[]): AsyncGenerator<MakerEvent> {
  for (const event of events) {
    yield event;
  }
}

describe("CharacterMakerModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connections = [
      { id: "conn-1", name: "Primary", provider: "openai", model: "gpt-4o" },
      { id: "conn-2", name: "Backup", provider: "anthropic", model: "claude-3-7" },
    ];
    mocks.groups = [
      {
        id: "grp-1",
        name: "Skyfarers",
        description: "Airship crew",
        avatarPath: null,
        characterIds: ["char-existing"],
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];
    mocks.lorebooks = [
      {
        id: "lb-1",
        name: "Aether Atlas",
        description: "World lore",
        category: "world",
        imagePath: null,
        scanDepth: 2,
        tokenBudget: 2048,
        recursiveScanning: false,
        maxRecursionDepth: 3,
        characterId: null,
        characterIds: [],
        personaId: null,
        personaIds: [],
        chatId: null,
        scope: { mode: "all", chatIds: [] },
        isGlobal: false,
        enabled: true,
        excludeFromVectorization: false,
        tags: [],
        folderId: null,
        generatedBy: "user",
        sourceAgentId: null,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];
    mocks.enableStreaming = true;
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
  });

  it("auto-selects the first connection and passes form options to generateCharacterMaker", async () => {
    mocks.generateCharacterMaker.mockImplementationOnce(() =>
      streamFrom([
        {
          type: "done",
          data: JSON.stringify({
            name: "Lyra Vane",
            description: "Airship navigator with a sharp tongue.",
            personality: "Witty and guarded.",
            tags: ["navigator", "sky"],
          }),
        },
      ]),
    );

    renderModal();

    const connectionSelect = getByLabel<HTMLSelectElement>("API Connection");
    expect(connectionSelect.value).toBe("conn-1");
    expect(getButton("Generate Character").disabled).toBe(true);

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("Character Concept"), "Cynical airship navigator");
      setInputValue(getByLabel<HTMLInputElement>("Reference Tags"), "steampunk, sky, steampunk");
      setInputValue(getByLabel<HTMLInputElement>("Preferred Name"), "Lyra Vane");
      setInputValue(getByLabel<HTMLInputElement>("Declension Note"), "Keep surname invariant");
    });

    expect(getButton("Generate Character").disabled).toBe(false);

    await act(async () => {
      getButton("Generate Character").click();
    });

    expect(mocks.generateCharacterMaker).toHaveBeenCalledWith(
      expect.objectContaining({ llm: expect.any(Object) }),
      {
        prompt: "Cynical airship navigator",
        connectionId: "conn-1",
        streaming: true,
        referenceTags: ["steampunk", "sky"],
        nameHint: "Lyra Vane",
        preserveNameSpelling: true,
        declensionHint: "Keep surname invariant",
      },
      expect.any(AbortSignal),
    );
    expect(getByLabel<HTMLInputElement>("Confirm character name").value).toBe("Lyra Vane");
  });

  it("streams tokens into the preview and shows an error when done payload is invalid JSON", async () => {
    let releaseStream!: () => void;
    const waitForRelease = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });

    mocks.generateCharacterMaker.mockImplementationOnce(async function* () {
      yield { type: "token", data: "Drafting character profile..." };
      await waitForRelease;
      yield { type: "done", data: "not-valid-json" };
    });

    renderModal();

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("Character Concept"), "Broken output test");
    });

    await act(async () => {
      getButton("Generate Character").click();
      await Promise.resolve();
    });

    expect(document.body.textContent).toContain("Drafting character profile...");
    expect(getButton("Generating…").disabled).toBe(true);

    await act(async () => {
      releaseStream();
      await Promise.resolve();
    });

    const alert = document.body.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Generated text wasn't valid JSON. You can try again.");
  });

  it("saves the V2 character payload with optional group and lorebook follow-ups, resets form, and opens detail", async () => {
    mocks.generateCharacterMaker.mockImplementationOnce(() =>
      streamFrom([
        {
          type: "done",
          data: JSON.stringify({
            name: "Kaelen Voss",
            description: "Retired clockmaker.\n\nLives above the foundry.",
            personality: "Patient and dryly humorous.",
            scenario: "Evening rain outside the workshop.",
            first_mes: "*He adjusts his spectacles.*",
            mes_example: "<START>\n{{user}}: Hello\n{{char}}: Mind the gears.",
            creator_notes: "Workshop mentor.",
            system_prompt: "Stay grounded.",
            post_history_instructions: "",
            tags: ["clockmaker", "mentor"],
            backstory: "Built the city's grand tower clock.",
            appearance: "Tall with ink-stained fingers.",
            publicProfile: { handle: "@voss_gears" },
          }),
        },
      ]),
    );
    mocks.createCharacterMutateAsync.mockResolvedValueOnce({ id: "char-new-1" });
    mocks.updateGroupMutateAsync.mockResolvedValueOnce({});
    mocks.createLorebookEntryMutateAsync.mockResolvedValueOnce({});

    const { onClose } = renderModal();

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("Character Concept"), "Retired clockmaker");
      setInputValue(getByLabel<HTMLInputElement>("Reference Tags"), "mentor, steampunk");
      setInputValue(getByLabel<HTMLInputElement>("Preferred Name"), "Kaelen");
      getByLabel<HTMLInputElement>("Preserve exact name spelling").click();
      setInputValue(getByLabel<HTMLInputElement>("Declension Note"), "Masculine forms");
      setInputValue(getByLabel<HTMLSelectElement>("Save to Group"), "grp-1");
      setInputValue(getByLabel<HTMLSelectElement>("Add to Lorebook"), "lb-1");
    });

    await act(async () => {
      getButton("Generate Character").click();
    });

    act(() => {
      setInputValue(getByLabel<HTMLInputElement>("Confirm character name"), "Kaelen Voss Sr.");
    });

    await act(async () => {
      getButton("Save & Edit Character").click();
    });

    expect(mocks.createCharacterMutateAsync).toHaveBeenCalledWith({
      data: {
        name: "Kaelen Voss Sr.",
        description: "Retired clockmaker.\n\nLives above the foundry.",
        personality: "Patient and dryly humorous.",
        scenario: "Evening rain outside the workshop.",
        first_mes: "*He adjusts his spectacles.*",
        mes_example: "<START>\n{{user}}: Hello\n{{char}}: Mind the gears.",
        creator_notes: "Workshop mentor.",
        system_prompt: "Stay grounded.",
        post_history_instructions: "",
        tags: ["clockmaker", "mentor", "steampunk"],
        creator: "AI Character Maker",
        character_version: "1.0",
        alternate_greetings: [],
        character_book: null,
        extensions: {
          talkativeness: 0.5,
          fav: false,
          world: "",
          depth_prompt: { prompt: "", depth: 4, role: "system" },
          backstory: "Built the city's grand tower clock.",
          appearance: "Tall with ink-stained fingers.",
          publicProfile: {
            displayName: "Kaelen Voss Sr.",
            handle: "@voss_gears",
            bio: "Retired clockmaker.",
          },
          marinara: {
            aiCharacterMaker: {
              referenceTags: ["mentor", "steampunk"],
              nameHint: "Kaelen",
              preserveNameSpelling: false,
              declensionHint: "Masculine forms",
            },
          },
        },
      },
    });

    expect(mocks.updateGroupMutateAsync).toHaveBeenCalledWith({
      id: "grp-1",
      characterIds: ["char-existing", "char-new-1"],
    });

    expect(mocks.createLorebookEntryMutateAsync).toHaveBeenCalledWith({
      lorebookId: "lb-1",
      name: "Kaelen Voss Sr.",
      content: expect.stringContaining("Name: Kaelen Voss Sr."),
      description: "Retired clockmaker.\n\nLives above the foundry.",
      keys: ["Kaelen Voss Sr.", "Kaelen", "Voss", "Sr."],
      secondaryKeys: ["clockmaker", "mentor", "steampunk"],
      enabled: true,
      tag: "character",
      characterFilterMode: "include",
      characterFilterIds: ["char-new-1"],
      additionalMatchingSources: ["character_name", "character_description", "character_tags"],
      order: 100,
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.openCharacterDetail).toHaveBeenCalledWith("char-new-1");
    expect(mocks.toastWarning).not.toHaveBeenCalled();

    // Form fields reset to initial values
    expect(getByLabel<HTMLTextAreaElement>("Character Concept").value).toBe("");
    expect(getByLabel<HTMLInputElement>("Preserve exact name spelling").checked).toBe(true);
    expect(getByLabel<HTMLSelectElement>("Save to Group").value).toBe("");
    expect(getByLabel<HTMLSelectElement>("Add to Lorebook").value).toBe("");
  });

  it("emits a warning toast when optional group or lorebook follow-ups fail after character creation", async () => {
    mocks.generateCharacterMaker.mockImplementationOnce(() =>
      streamFrom([
        {
          type: "done",
          data: JSON.stringify({
            name: "Mira Sol",
            description: "Desert courier.",
          }),
        },
      ]),
    );
    mocks.createCharacterMutateAsync.mockResolvedValueOnce({ id: "char-2" });
    mocks.updateGroupMutateAsync.mockRejectedValueOnce(new Error("boom"));
    mocks.createLorebookEntryMutateAsync.mockRejectedValueOnce(new Error("boom"));

    const { onClose } = renderModal();

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("Character Concept"), "Desert courier");
      setInputValue(getByLabel<HTMLSelectElement>("Save to Group"), "grp-1");
      setInputValue(getByLabel<HTMLSelectElement>("Add to Lorebook"), "lb-1");
    });

    await act(async () => {
      getButton("Generate Character").click();
    });

    await act(async () => {
      getButton("Save & Edit Character").click();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.openCharacterDetail).toHaveBeenCalledWith("char-2");
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      "Character created, but couldn't add to group; couldn't add lorebook entry.",
    );
  });

  it("aborts an in-flight generation when the modal closes", async () => {
    let capturedSignal: AbortSignal | undefined;

    mocks.generateCharacterMaker.mockImplementationOnce(async function* (
      _caps: unknown,
      _input: unknown,
      signal?: AbortSignal,
    ) {
      capturedSignal = signal;
      yield { type: "token", data: "partial" };
      await new Promise<void>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    });

    const { onClose } = renderModal();

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("Character Concept"), "Abort test");
    });

    await act(async () => {
      getButton("Generate Character").click();
      await Promise.resolve();
    });

    expect(capturedSignal?.aborted).toBe(false);

    const closeButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Close ✦ AI Character Maker"]',
    );
    expect(closeButton).not.toBeNull();

    await act(async () => {
      closeButton!.click();
      await Promise.resolve();
    });

    expect(capturedSignal?.aborted).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });
});
