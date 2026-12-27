import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MakerEvent } from "../../../../../../engine/generation/makers";
import type { Lorebook } from "../../../../../../engine/contracts/types/lorebook";
import { lorebookKeys } from "../../../query-keys";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  connections: [] as Array<{ id: string; name: string; provider: string; model?: string | null }>,
  lorebooks: [] as Lorebook[],
  createLorebookMutateAsync: vi.fn(),
  generateLorebookMaker: vi.fn(),
  storageCreate: vi.fn(),
  openLorebookDetail: vi.fn(),
  enableStreaming: true,
}));

vi.mock("../../../../connections", () => ({
  useConnections: () => ({ data: mocks.connections }),
}));

vi.mock("../../../hooks/use-lorebooks", async () => {
  const { lorebookKeys: keys } = await import("../../../query-keys");
  return {
    lorebookKeys: keys,
    useLorebooks: () => ({ data: mocks.lorebooks }),
    useCreateLorebook: () => ({ mutateAsync: mocks.createLorebookMutateAsync }),
  };
});

vi.mock("../../../../../../engine/generation/makers", () => ({
  generateLorebookMaker: mocks.generateLorebookMaker,
}));

vi.mock("../../../../../../shared/api/storage-api", () => ({
  storageApi: {
    create: mocks.storageCreate,
  },
}));

vi.mock("../../../../../../shared/api/llm-api", () => ({
  llmApi: {},
}));

vi.mock("../../../../../../shared/stores/ui.store", () => ({
  useUIStore: (
    selector: (state: { openLorebookDetail: typeof mocks.openLorebookDetail; enableStreaming: boolean }) => unknown,
  ) =>
    selector({
      openLorebookDetail: mocks.openLorebookDetail,
      enableStreaming: mocks.enableStreaming,
    }),
}));

import { LorebookMakerModal } from "./LorebookMakerModal";

let root: Root | null = null;
let queryClient: QueryClient;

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
  queryClient = new QueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <QueryClientProvider client={queryClient}>
        <LorebookMakerModal open onClose={onClose} />
      </QueryClientProvider>,
    );
  });
  return { onClose, queryClient };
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

describe("LorebookMakerModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connections = [
      { id: "conn-1", name: "Primary", provider: "openai", model: "gpt-4o" },
      { id: "conn-2", name: "Backup", provider: "anthropic", model: "claude-3-7" },
    ];
    mocks.lorebooks = [
      {
        id: "lb-existing",
        name: "Existing Atlas",
        description: "Old world",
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

  it("auto-selects the first connection and passes it with clamped entry count to generateLorebookMaker", async () => {
    mocks.generateLorebookMaker.mockImplementationOnce(() =>
      streamFrom([
        {
          type: "done",
          data: JSON.stringify({
            lorebook_name: "Sky Isles",
            lorebook_description: "Floating archipelagos.",
            category: "world",
            entries: [{ name: "Cloud Spire", content: "High tower.", keys: ["spire", "cloud"], tag: "location" }],
          }),
        },
      ]),
    );

    renderModal();

    const connectionSelect = getByLabel<HTMLSelectElement>("API Connection");
    expect(connectionSelect.value).toBe("conn-1");
    expect(getButton("Generate Lorebook").disabled).toBe(true);

    act(() => {
      setInputValue(getByLabel<HTMLInputElement>("Entries"), "500");
      setInputValue(getByLabel<HTMLTextAreaElement>("World / Topic"), "Floating sky islands");
    });

    expect(getByLabel<HTMLInputElement>("Entries").value).toBe("200");
    expect(getButton("Generate Lorebook").disabled).toBe(false);

    await act(async () => {
      getButton("Generate Lorebook").click();
    });

    expect(mocks.generateLorebookMaker).toHaveBeenCalledWith(
      expect.objectContaining({ llm: expect.any(Object), storage: expect.any(Object) }),
      {
        prompt: "Floating sky islands",
        connectionId: "conn-1",
        entryCount: 200,
        streaming: true,
      },
      expect.any(AbortSignal),
    );
    expect(document.body.textContent).toContain("Sky Isles");
    expect(document.body.textContent).toContain("1 entries generated");
  });

  it("streams tokens and batch progress and falls back to fenced JSON when done payload is not valid JSON", async () => {
    let releaseBatch2!: () => void;
    const waitForBatch2 = new Promise<void>((resolve) => {
      releaseBatch2 = resolve;
    });

    mocks.generateLorebookMaker.mockImplementationOnce(async function* () {
      yield {
        type: "batch_start",
        data: { batch: 1, totalBatches: 2, batchSize: 15, entriesSoFar: 0, totalEntries: 20 },
      };
      yield { type: "token", data: "Batch 1 stream output" };
      yield {
        type: "batch_done",
        data: { batch: 1, totalBatches: 2, batchEntryCount: 15, totalEntriesSoFar: 15 },
      };
      yield {
        type: "batch_start",
        data: { batch: 2, totalBatches: 2, batchSize: 5, entriesSoFar: 15, totalEntries: 20 },
      };
      await waitForBatch2;
      yield {
        type: "token",
        data:
          "```json\n" +
          JSON.stringify({
            lorebook_name: "Fenced World",
            category: "world",
            entries: [{ name: "Citadel", keys: ["citadel", "fortress", "keep", "extra"], tag: "location" }],
          }) +
          "\n```",
      };
      yield { type: "done", data: "not-valid-json" };
    });

    renderModal();

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("World / Topic"), "A fenced world");
    });

    await act(async () => {
      getButton("Generate Lorebook").click();
      await Promise.resolve();
    });

    expect(document.body.textContent).toContain("Batch 2/2 · 15 entries so far");
    expect(document.body.textContent).toContain("── Batch 2/2 ──");

    await act(async () => {
      releaseBatch2();
      await Promise.resolve();
    });

    expect(document.body.textContent).toContain("Fenced World");
    expect(document.body.textContent).toContain("Citadel");
    expect(document.body.textContent).toContain("citadel, fortress, keep");
    expect(document.body.textContent).not.toContain("extra");
  });

  it("shows an error when generated output is not valid JSON", async () => {
    mocks.generateLorebookMaker.mockImplementationOnce(() =>
      streamFrom([
        { type: "token", data: "Just some prose with no JSON." },
        { type: "done", data: "not json" },
      ]),
    );

    renderModal();

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("World / Topic"), "Broken output");
    });

    await act(async () => {
      getButton("Generate Lorebook").click();
    });

    expect(document.body.textContent).toContain("Generated text wasn't valid JSON. You can try again.");
  });

  it("saves a new lorebook, creates validated entries, invalidates entries query, closes modal, and opens detail", async () => {
    mocks.generateLorebookMaker.mockImplementationOnce(() =>
      streamFrom([
        {
          type: "done",
          data: JSON.stringify({
            lorebook_name: "Arcane Codex",
            lorebook_description: "Spells and wards.",
            category: "not-a-valid-category",
            entries: [
              {
                name: "Rune Circle",
                content: "Channels aether.",
                keys: ["rune", "circle"],
                secondary_keys: ["ward"],
                tag: "magic",
                constant: true,
                order: 200,
              },
            ],
          }),
        },
      ]),
    );
    mocks.createLorebookMutateAsync.mockResolvedValueOnce({ id: "lb-new-1" });
    mocks.storageCreate.mockResolvedValueOnce({ id: "entry-1" });

    const { onClose, queryClient: qc } = renderModal();
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

    act(() => {
      setInputValue(getByLabel<HTMLTextAreaElement>("World / Topic"), "Arcane magic");
    });

    await act(async () => {
      getButton("Generate Lorebook").click();
    });

    await act(async () => {
      getButton("Create Lorebook & Save Entries").click();
    });

    expect(mocks.createLorebookMutateAsync).toHaveBeenCalledWith({
      name: "Arcane Codex",
      description: "Spells and wards.",
      category: "world",
      generatedBy: "lorebook-maker",
    });
    expect(mocks.storageCreate).toHaveBeenCalledWith(
      "lorebook-entries",
      expect.objectContaining({
        lorebookId: "lb-new-1",
        name: "Rune Circle",
        content: "Channels aether.",
        keys: ["rune", "circle"],
        secondaryKeys: ["ward"],
        tag: "magic",
        constant: true,
        order: 200,
      }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: lorebookKeys.entries("lb-new-1") });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.openLorebookDetail).toHaveBeenCalledWith("lb-new-1");
  });

  it("shows auto-saved state and invalidates lorebook queries when targeting an existing lorebook", async () => {
    mocks.generateLorebookMaker.mockImplementationOnce(() =>
      streamFrom([
        { type: "saved", data: { count: 1, lorebookId: "lb-existing" } },
        {
          type: "done",
          data: JSON.stringify({
            lorebook_name: "Existing Atlas",
            entries: [{ name: "Harbor Gate", content: "Guarded entrance.", keys: ["harbor"] }],
          }),
        },
      ]),
    );

    const { queryClient: qc } = renderModal();
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

    act(() => {
      setInputValue(getByLabel<HTMLSelectElement>("Target Lorebook"), "lb-existing");
      setInputValue(getByLabel<HTMLTextAreaElement>("World / Topic"), "Harbor district");
    });

    await act(async () => {
      getButton("Generate Lorebook").click();
    });

    expect(mocks.generateLorebookMaker).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lorebookId: "lb-existing" }),
      expect.any(AbortSignal),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: lorebookKeys.all });
    expect(document.body.textContent).toContain("Entries saved successfully!");
    expect(document.body.textContent).not.toContain("Create Lorebook & Save Entries");
  });

  it("aborts an in-flight generation when the modal closes", async () => {
    let capturedSignal: AbortSignal | undefined;

    mocks.generateLorebookMaker.mockImplementationOnce(async function* (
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
      setInputValue(getByLabel<HTMLTextAreaElement>("World / Topic"), "Abort test");
    });

    await act(async () => {
      getButton("Generate Lorebook").click();
      await Promise.resolve();
    });

    expect(capturedSignal?.aborted).toBe(false);

    const closeButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Close ✦ AI Lorebook Maker"]',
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
