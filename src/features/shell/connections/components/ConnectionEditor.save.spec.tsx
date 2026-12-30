import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  listAvailable: vi.fn(),
  models: vi.fn(),
  test: vi.fn(),
  saveDefaultParameters: vi.fn(),
}));

vi.mock("../../../../shared/api/storage-api", () => ({
  storageApi: {
    get: mocks.get,
    update: mocks.update,
  },
}));

vi.mock("../../../../shared/api/connection-catalog-api", () => ({
  connectionCatalogApi: {
    listAvailable: mocks.listAvailable,
  },
}));

vi.mock("../../../../shared/api/connection-command-api", () => ({
  connectionCommandApi: {
    models: mocks.models,
    test: mocks.test,
    saveDefaultParameters: mocks.saveDefaultParameters,
  },
}));

vi.mock("../../../catalog/presets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../catalog/presets")>();
  return { ...actual, usePresets: () => ({ data: [] }) };
});

import { useUIStore } from "../../../../shared/stores/ui.store";
import { ConnectionEditor } from "./editor/ConnectionEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let queryClient: QueryClient | null = null;

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function flushPromises(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderEditor(connection: Record<string, unknown>): Promise<HTMLDivElement> {
  let stored = { ...connection };
  mocks.get.mockImplementation(async () => ({ ...stored }));
  mocks.update.mockImplementation(async (_entity: string, _id: string, patch: Record<string, unknown>) => {
    stored = { ...stored, ...patch, hasApiKey: Boolean(stored.hasApiKey || patch.apiKey) };
    return { ...stored };
  });
  mocks.listAvailable.mockResolvedValue([stored]);
  mocks.saveDefaultParameters.mockResolvedValue(stored);
  mocks.models.mockResolvedValue({
    models: [{ id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", context: 1_048_576, maxOutput: 65_536 }],
    fromProvider: true,
    fallback: false,
  });
  mocks.test.mockResolvedValue({ success: true, message: "Connection successful. 1 model available.", latencyMs: 42 });

  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => useUIStore.getState().openConnectionDetail(String(connection.id)));
  act(() => {
    root!.render(
      <QueryClientProvider client={queryClient!}>
        <ConnectionEditor />
      </QueryClientProvider>,
    );
  });
  await flushPromises();
  return host;
}

function findButton(container: HTMLElement, text: string): HTMLButtonElement {
  const match = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim() === text,
  );
  expect(match, `button "${text}"`).toBeDefined();
  return match!;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  queryClient?.clear();
  root = null;
  host = null;
  queryClient = null;
  useUIStore.getState().closeConnectionDetail();
});

describe("ConnectionEditor save contract", () => {
  it("saves a Google connection with blank embedding fields through the real updateConnectionSchema", async () => {
    const container = await renderEditor({
      id: "conn-google",
      name: "Google Gemini",
      provider: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1",
      model: "",
      hasApiKey: false,
    });

    const apiKeyInput = container.querySelector<HTMLInputElement>('input[type="password"]');
    expect(apiKeyInput, "API key input").not.toBeNull();
    act(() => setInputValue(apiKeyInput!, "AIza-test-key"));

    const saveButton = findButton(container, "Save");
    await act(async () => {
      saveButton.click();
    });
    await flushPromises();

    expect(container.textContent).not.toContain("Couldn't save connection changes.");
    expect(mocks.update).toHaveBeenCalledWith(
      "connections",
      "conn-google",
      expect.objectContaining({
        name: "Google Gemini",
        provider: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1",
        apiKey: "AIza-test-key",
        model: "",
        embeddingModel: null,
        embeddingBaseUrl: null,
      }),
    );
    expect(mocks.saveDefaultParameters).toHaveBeenCalledWith("conn-google", null);
  });

  it("saves dirty edits before fetching models or testing a Google/LinkAPI connection", async () => {
    const container = await renderEditor({
      id: "conn-linkapi",
      name: "LinkAPI",
      provider: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1",
      model: "",
      hasApiKey: false,
    });

    const apiKeyInput = container.querySelector<HTMLInputElement>('input[type="password"]');
    expect(apiKeyInput, "API key input").not.toBeNull();
    act(() => setInputValue(apiKeyInput!, "sk-linkapi-key"));

    const fetchButton = findButton(container, "Fetch Models from API");
    await act(async () => {
      fetchButton.click();
    });
    await flushPromises();

    expect(container.textContent).not.toContain("Couldn't save connection changes.");
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.models).toHaveBeenCalledWith("conn-linkapi");

    const baseUrlInput = [...container.querySelectorAll<HTMLInputElement>('input[type="text"]')].find(
      (input) => input.value === "https://generativelanguage.googleapis.com/v1",
    );
    expect(baseUrlInput, "Base URL input").not.toBeNull();
    act(() => setInputValue(baseUrlInput!, "https://api.linkapi.ai/v1"));

    const testButton = findButton(container, "Test Connection");
    await act(async () => {
      testButton.click();
    });
    await flushPromises();

    expect(container.textContent).not.toContain("Couldn't save connection changes.");
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(mocks.update).toHaveBeenLastCalledWith(
      "connections",
      "conn-linkapi",
      expect.objectContaining({
        provider: "google",
        baseUrl: "https://api.linkapi.ai/v1",
        embeddingModel: null,
        embeddingBaseUrl: null,
      }),
    );
    expect(mocks.test).toHaveBeenCalledWith("conn-linkapi");
  });

  it("saves a local-auth connection with cleared key and embedding fields", async () => {
    const container = await renderEditor({
      id: "conn-codex",
      name: "ChatGPT",
      provider: "openai_chatgpt",
      baseUrl: "",
      model: "gpt-5",
      hasApiKey: false,
    });

    const saveButton = findButton(container, "Save");
    await act(async () => {
      saveButton.click();
    });
    await flushPromises();

    expect(container.textContent).not.toContain("Couldn't save connection changes.");
    expect(mocks.update).toHaveBeenCalledWith(
      "connections",
      "conn-codex",
      expect.objectContaining({
        provider: "openai_chatgpt",
        baseUrl: "",
        apiKey: "",
        embeddingModel: null,
        embeddingBaseUrl: null,
      }),
    );
  });
});
