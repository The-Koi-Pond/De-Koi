import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../shared/api/api-errors";
import { localSidecarApi } from "../../../../shared/api/local-sidecar-api";
import { toast } from "sonner";
import { LocalSidecarCard } from "./LocalSidecarCard";

vi.mock("../../../../shared/api/local-sidecar-api", () => ({
  localSidecarApi: {
    status: vi.fn(),
    updateConfig: vi.fn(),
    downloadCurated: vi.fn(),
    start: vi.fn(),
  },
}));

vi.mock("../../../../shared/api/storage-api", () => ({
  storageApi: {
    list: vi.fn(),
  },
}));

vi.mock("../../../catalog/agents", () => ({
  agentKeys: { all: ["agents"] },
  useAgentConfigs: () => ({ data: [] }),
  useCreateAgent: () => ({ mutateAsync: vi.fn() }),
  useUpdateAgent: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("./LocalSidecarSetupModal", () => ({
  LocalSidecarSetupModal: () => null,
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

async function flushAsyncWork() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("LocalSidecarCard", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let queryClient: QueryClient | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root?.unmount());
    queryClient?.clear();
    root = null;
    queryClient = null;
    container?.remove();
    container = null;
    vi.clearAllMocks();
  });

  it("does not toast remote admin errors from the passive status load", async () => {
    vi.mocked(localSidecarApi.status).mockRejectedValue(
      new ApiError("Admin Access secret did not match.", 500, { code: "admin_access_invalid" }),
    );

    await act(async () => {
      root = createRoot(container!);
      root.render(
        <QueryClientProvider client={queryClient!}>
          <LocalSidecarCard />
        </QueryClientProvider>,
      );
    });
    await flushAsyncWork();

    expect(localSidecarApi.status).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("disables tracker assignment and labels embeddings-only presets clearly", async () => {
    vi.mocked(localSidecarApi.status).mockResolvedValue({
      id: "sidecar:local",
      status: "ready",
      configured: true,
      enabled: true,
      ready: true,
      baseUrl: "http://127.0.0.1:8080/v1",
      logPath: null,
      startupError: null,
      modelDownloaded: true,
      modelDisplayName: "BGE Small Embeddings (Q8_0)",
      modelSize: 36_000_000,
      platform: "win32",
      arch: "x64",
      curatedModels: [],
      download: null,
      runtime: {
        installed: true,
        build: "b5000",
        variant: "vulkan",
        backend: "llama_cpp",
        source: "bundled",
        systemPath: null,
        serverPath: "/tmp/llama-server",
      },
      config: {
        enabled: true,
        executablePath: null,
        modelPath: "/models/bge-small-en-v1.5-q8_0.gguf",
        model: "local-sidecar",
        contextSize: 8192,
        maxTokens: 4096,
        temperature: 0.3,
        topP: 0.95,
        topK: 64,
        gpuLayers: -1,
        quantization: "embed_bge_small_q8",
        customModelRepo: null,
        runtimePreference: "auto",
      },
    });

    await act(async () => {
      root = createRoot(container!);
      root.render(
        <QueryClientProvider client={queryClient!}>
          <LocalSidecarCard />
        </QueryClientProvider>,
      );
    });
    await flushAsyncWork();

    expect(container!.textContent).toContain("Embeddings GGUF");
    const expandButton = container!.querySelector<HTMLButtonElement>('button[title="Expand"]')!;
    act(() => expandButton.click());

    const assignButton = Array.from(container!.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Assign local model to tracker agents"),
    );
    expect(assignButton?.disabled).toBe(true);
    expect(container!.textContent).toContain("embeddings-only");
  });
});
