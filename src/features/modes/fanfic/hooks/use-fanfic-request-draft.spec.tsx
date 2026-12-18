import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultFanficRequest } from "../../../../engine/modes/fanfic/request";
import { storageApi } from "../../../../shared/api/storage-api";
import { useFanficRequestDraft } from "./use-fanfic-request-draft";

describe("useFanficRequestDraft", () => {
  let container: HTMLDivElement;
  let root: Root;
  let draft: ReturnType<typeof useFanficRequestDraft> | null;
  let patch: ReturnType<typeof vi.spyOn>;
  const typedRequest = {
    ...defaultFanficRequest(),
    fandom: "Moonlit Pond",
    prompt: "Two rivals stuck in a lighthouse.",
  };

  function Harness() {
    draft = useFanficRequestDraft("fic-1");
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    patch = vi.spyOn(storageApi, "patchChatMetadata").mockResolvedValue({} as never);
    const queryClient = new QueryClient();
    act(() =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      ),
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    patch.mockRestore();
    vi.useRealTimers();
  });

  it("saves the typed request as the draft about a second after typing stops", () => {
    act(() => draft!.change(typedRequest));
    expect(draft!.typed).toBe(true);
    expect(patch).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1000));
    expect(patch).toHaveBeenCalledExactlyOnceWith("fic-1", { fanficDraftRequest: typedRequest });
  });

  it("saves a waiting draft at once when the fic is left", () => {
    act(() => draft!.change(typedRequest));
    act(() => root.unmount());
    expect(patch).toHaveBeenCalledExactlyOnceWith("fic-1", { fanficDraftRequest: typedRequest });
    root = createRoot(container);
  });

  it("keeps no draft for a blank form, so an empty new fic is still discarded", () => {
    act(() => draft!.change(typedRequest));
    act(() => draft!.change({ ...defaultFanficRequest(), prompt: "   " }));
    expect(draft!.typed).toBe(false);
    act(() => vi.advanceTimersByTime(1000));
    expect(patch).toHaveBeenCalledExactlyOnceWith("fic-1", { fanficDraftRequest: null });
  });

  it("drops a waiting save once the real request is submitted", () => {
    act(() => draft!.change(typedRequest));
    act(() => draft!.cancel());
    act(() => vi.advanceTimersByTime(1000));
    act(() => root.unmount());
    expect(patch).not.toHaveBeenCalled();
    root = createRoot(container);
  });
});
